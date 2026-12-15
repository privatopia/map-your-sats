import { addressToScriptHash } from '../../../../Core/Bitcoin';
import { indexPreviousOutputs, resolvePreviousOutput } from '../../../../Core/ChainData';
import { canonicalAddress } from '../../../../Core/Workspace/entityReferences';
import { tradeNames } from '../../../../Core/Workspace/Trades/tradeExports';
import { statementAddresses } from '../../../../Core/Workspace/Trades/statementAddresses';
import type { StatementPath } from '../../../../Core/Workspace/Trades/statementPaths';
import type { OwnWalletDecisionStatus } from '../../../../Core/Workspace/Annotations/ownWallets';
import { verifiedWalletAddresses } from '../../../../Core/Workspace/Wallets/walletRecords';
import { createWalletOutputEvidenceResolver } from '../../../../Core/Workspace/Wallets/walletOutputEvidence';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { bitcoinWalletViews } from '../../../../Core/Workspace/Wallets/walletKinds';

type ListAddress = ReturnType<typeof statementAddresses>['addresses'][number] & {
  walletIds: Set<string>;
  importedWallet: boolean;
  ownership?: OwnWalletDecisionStatus;
};
type Sources = Pick<
  Workspace,
  'network' | 'chainData' | 'annotations' | 'wallets' | 'trades' | 'counterparties'
>;

/** Addresses known from bookings, wallets, annotations and observed transaction inputs and outputs. */
export function statementAddressListData(
  workspace: Sources & { view: Pick<Workspace['view'], 'graphNodeIds' | 'hiddenNodeIds'> },
  paths: readonly StatementPath[] = [],
) {
  const bookingData = statementAddresses(workspace);
  const names = tradeNames(workspace);
  for (const account of workspace.trades?.venueAccounts ?? [])
    bookingData.accounts.set(account.id, names.account(account.id));
  const nodes = new Map<string, ListAddress>();
  const rawScripts = new Map<string, string | undefined>();
  for (const node of bookingData.addresses)
    nodes.set(node.script, { ...node, walletIds: new Set(), importedWallet: false });
  function add(raw: string | undefined, script?: string) {
    if (!raw) return;
    if (!script) {
      if (!rawScripts.has(raw)) {
        try {
          rawScripts.set(raw, addressToScriptHash(raw, workspace.network));
        } catch {
          rawScripts.set(raw, undefined);
        }
      }
      script = rawScripts.get(raw);
    }
    if (!script) return;
    let node = nodes.get(script);
    if (!node) {
      node = {
        script,
        address: canonicalAddress(raw),
        wallets: [],
        walletIds: new Set(),
        importedWallet: false,
        bookings: [],
        accounts: new Map(),
      };
      nodes.set(script, node);
    }
    return node;
  }
  const wallets = new Map<string, string>();
  for (const wallet of bitcoinWalletViews(workspace.wallets)) {
    wallets.set(wallet.id, wallet.name);
    for (const item of verifiedWalletAddresses(wallet, workspace.network)) {
      const node = add(item.address, item.scripthash)!;
      node.walletIds.add(wallet.id);
      node.importedWallet = true;
      if (!node.wallets.includes(wallet.name)) node.wallets.push(wallet.name);
    }
  }
  for (const decision of workspace.annotations.ownWallets ?? []) {
    const id = 'own:' + decision.id;
    if (decision.status === 'confirmed') wallets.set(id, decision.name ?? decision.id);
    for (const address of decision.addresses) {
      const node = add(address);
      if (!node) continue;
      node.ownership = decision.status;
      if (decision.status === 'confirmed') {
        node.walletIds.add(id);
        if (!node.wallets.length && decision.name) node.wallets.push(decision.name);
      }
    }
  }
  const { chainData } = workspace;
  for (const raw of [
    ...chainData.watchedAddresses,
    ...Object.keys(chainData.addressHistories ?? {}),
    ...Object.keys(chainData.addressBalances ?? {}),
    ...Object.keys(chainData.addressUtxos ?? {}),
  ])
    add(raw);
  for (const ref of [
    ...(workspace.view.graphNodeIds ?? []),
    ...(workspace.view.hiddenNodeIds ?? []),
    ...Object.keys(workspace.annotations.entities),
    ...(workspace.annotations.tags ?? []).flatMap((tag) => tag.nodeIds),
  ])
    if (ref.startsWith('addr:')) add(ref.slice(5));
  for (const link of workspace.counterparties?.links ?? [])
    if (link.kind === 'entity' && link.subjectId.startsWith('addr:')) add(link.subjectId.slice(5));
  for (const trade of workspace.trades?.entries ?? []) add(trade.address);
  const transactions = { ...chainData.transactions };
  for (const path of paths) for (const tx of path.transactions) transactions[tx.txid] ??= tx;
  const snapshot = { transactions, network: workspace.network };
  const prevouts = indexPreviousOutputs(snapshot);
  const outputEvidence = createWalletOutputEvidenceResolver(workspace.network);
  for (const tx of Object.values(transactions)) {
    for (const input of tx.vin) {
      const prev = resolvePreviousOutput(snapshot, input, prevouts);
      if (prev.status !== 'loaded' && prev.status !== 'attached') continue;
      const evidence = outputEvidence(prev.output);
      add(evidence.address, evidence.scripthash);
    }
    for (const output of tx.vout) {
      const evidence = outputEvidence(output);
      add(evidence.address, evidence.scripthash);
    }
  }
  return { ...bookingData, addresses: [...nodes.values()], wallets };
}
