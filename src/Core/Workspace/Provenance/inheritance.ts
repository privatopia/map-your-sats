import { isOpReturn, sats, type Network } from '../../Bitcoin';
import type { PreviousOutputIndex, Transaction } from '../../ChainData';
import { confirmedOwnWalletScripts } from '../Annotations/ownWallets';
import { verifiedWalletAddresses } from '../Wallets/walletRecords';
import type { WalletOutputEvidenceResolver } from '../Wallets/walletOutputEvidence';
import { canonicalTransactionId, validOutputIndex } from '../Wallets/walletRelationships';
import type { Workspace } from '../workspace';
import { bitcoinWalletViews } from '../Wallets/walletViews';

/** Wallet-relative shape of one transaction, treating every workspace wallet as own. */
export interface WalletTransactionShape {
  ownInputs: number;
  foreignInputs: number;
  /** Positive-value, non-OP_RETURN outputs paying a script outside every wallet. */
  payableExternalOutputs: number;
  /** Value paid to any wallet's outputs. */
  ownOutputSats: number;
  /** Value of the payable external outputs, counted only when wallet inputs fund them. */
  payableExternalSats: number;
}

/** Verified script hashes of every wallet in the workspace (provenance's "own" scripts). */
export function allWalletScripthashes(
  workspace: Pick<Workspace, 'network'> & {
    wallets: Pick<Workspace['wallets'], 'definitions' | 'multisig' | 'addressSets'>;
  },
): Set<string> {
  const result = new Set<string>();
  for (const wallet of bitcoinWalletViews(workspace.wallets))
    for (const address of verifiedWalletAddresses(wallet, workspace.network))
      result.add(address.scripthash);
  return result;
}

/**
 * Adds the scripts of confirmed own (unknown) wallets, which `computeProvenance` also treats as
 * own: a move from or to one is an internal transfer, not an inflow or outflow.
 */
export function withConfirmedOwnWalletScripts(
  scripthashes: ReadonlySet<string>,
  workspace: Pick<Workspace, 'network'> & {
    annotations: Pick<Workspace['annotations'], 'ownWallets'>;
  },
): ReadonlySet<string> {
  const confirmed = confirmedOwnWalletScripts(workspace.annotations.ownWallets, workspace.network);
  if (!confirmed.size) return scripthashes;
  return new Set([...scripthashes, ...confirmed.keys()]);
}

/**
 * Whether a bridge already explains who sent an inflow, the way `computeProvenance` derives it:
 * a confirmed link names the transaction, or one of its senders is an own-account counterparty
 * whose pool it inherits. The sender question is then answered by inheritance.
 */
export function createBridgedInflowCheck(
  workspace: Pick<Workspace, 'counterparties'> & {
    annotations: Pick<Workspace['annotations'], 'bridges'>;
  },
): (transactionId: string, senderIds: readonly string[]) => boolean {
  const linked = new Set(
    (workspace.annotations.bridges ?? []).flatMap((link) => link.inflowTransactionIds),
  );
  const ownAccounts = new Set(
    (workspace.counterparties?.definitions ?? [])
      .filter((party) => party.rampKind === 'own-account')
      .map((party) => party.id),
  );
  return (transactionId, senderIds) =>
    linked.has(transactionId) || senderIds.some((id) => ownAccounts.has(id));
}

/** Counts own and foreign inputs and payable external outputs with the same rules as
 * `computeProvenance`: unresolved previous outputs count as neither. */
export function walletTransactionShape(
  transaction: Transaction,
  context: {
    prevouts: PreviousOutputIndex;
    scripthashes: ReadonlySet<string>;
    evidence: WalletOutputEvidenceResolver;
    network: Network;
  },
): WalletTransactionShape {
  const own = (output: Parameters<WalletOutputEvidenceResolver>[0]) =>
    context.scripthashes.has(context.evidence(output).scripthash ?? '');
  let ownInputs = 0;
  let foreignInputs = 0;
  for (const input of transaction.vin) {
    if (input.coinbase !== undefined) continue;
    const parent = canonicalTransactionId(input.txid);
    if (!parent || !validOutputIndex(input.vout)) continue;
    const resolution = context.prevouts.get(`${parent}:${input.vout}`);
    if (resolution?.status !== 'loaded' && resolution?.status !== 'attached') continue;
    if (own(resolution.output)) ownInputs++;
    else foreignInputs++;
  }
  let payableExternalOutputs = 0;
  let ownOutputSats = 0;
  let payableExternalSats = 0;
  for (const output of transaction.vout) {
    if (!validOutputIndex(output.n)) continue;
    const valueSats = Number.isFinite(output.value) ? sats(output.value) : 0;
    if (own(output)) ownOutputSats += valueSats;
    else if (ownInputs && valueSats > 0 && !isOpReturn(output.scriptPubKey.hex)) {
      payableExternalOutputs++;
      payableExternalSats += valueSats;
    }
  }
  return { ownInputs, foreignInputs, payableExternalOutputs, ownOutputSats, payableExternalSats };
}

/**
 * Whether a wallet's "who sent / who received" question is answered by inheritance rather than
 * by a counterparty. A receipt funded only by wallet inputs (change, or a move from another
 * wallet) inherits that coin's senders; a spend paying only wallet outputs has no recipient.
 * Transactions co-spending outside inputs (payjoin, CoinJoin) still ask: the co-spender is a
 * real sender.
 */
export function counterpartyInherited(
  shape: WalletTransactionShape,
  direction: 'received' | 'sent',
): boolean {
  if (!shape.ownInputs || shape.foreignInputs) return false;
  return direction === 'received' || !shape.payableExternalOutputs;
}

/**
 * The BTC amount a recorded fiat value refers to: what the wallets received for a purchase
 * (no wallet inputs), or what they paid to outside outputs for a sale. Undefined when neither
 * applies, such as a move between wallets.
 */
export function fiatReferenceSats(shape: WalletTransactionShape): number | undefined {
  const value = shape.ownInputs ? shape.payableExternalSats : shape.ownOutputSats;
  return value > 0 ? value : undefined;
}
