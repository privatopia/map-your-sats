import { outputScriptHash, sats } from '../../Bitcoin';
import { counterpartyReference } from '../annotationReferences';
import type { WalletTransactionSubject } from '../Counterparties/counterpartyRecords';
import { ownAccountTransactionOutputs } from '../Counterparties/ownAccounts';
import {
  walletTransactionCounterpartySubject,
  type CounterpartySubjectContext,
} from '../Counterparties/walletCounterpartySubjects';
import { indexPreviousOutputs, type PreviousOutputIndex } from '../../ChainData';
import { outpointReference } from '../entityReferences';
import { verifiedWalletAddresses } from '../Wallets/walletRecords';
import type { Workspace } from '../workspace';
import { findDuplicateEntries } from './duplicateEntries';
import { withCurrentTaxSources } from '../Trades/currentTaxSources';
import { withFirstLedgerThreshold } from './smallPayments';
import {
  MAX_LIGHTNING_ENTRIES,
  MAX_LIGHTNING_LEDGERS,
  explanationFitsEntry,
  isTradeTransferSide,
  lightningEntryKey,
  lightningEntrySchema,
  transferSideFitsEntry,
  type LightningEntry,
  type LightningEntryKind,
  type LightningEntryRef,
  type LightningLedger,
  type LightningRecords,
  type LightningTransferSide,
} from './lightningRecords';
import {
  confirmedLightningTransfers,
  lightningTransferState,
  withoutLightningLedger,
  type TransferWorkspace,
} from './transfers';
import { bitcoinWalletViews, type BitcoinWalletView } from '../Wallets/walletViews';

/**
 * A Lightning ledger inside its black box. The ledger tells what happened inside the account;
 * the chain still tells what crossed into and out of it. Entries that name an on-chain
 * transaction become suggestions to assign that transaction to the account, and a payment hash
 * that leaves one own ledger and arrives in another suggests a transfer between own accounts.
 * Nothing here changes the workspace except the explicit edits at the end, and no suggestion
 * is applied without the user.
 */

type LightningWorkspace = Pick<Workspace, 'lightning'>;

const canonicalId = (counterpartyId: string) => counterpartyReference(counterpartyId).slice(6);

/** The ledger imported for an account, if any. */
export function lightningLedger(
  workspace: Partial<LightningWorkspace>,
  counterpartyId: string,
): LightningLedger | undefined {
  const id = canonicalId(counterpartyId);
  return workspace.lightning?.ledgers.find((ledger) => ledger.counterpartyId === id);
}

export interface LightningStep {
  entry: LightningEntry;
  /** Milliseconds since the epoch. */
  time: number;
  /** Change of the balance in whole sats, fee included. */
  sats: number;
  /** Fee in whole sats (already included in `sats`). */
  feeSats: number;
}

/** Millisatoshis to sats, half away from zero. */
const toSats = (msat: bigint) => (msat >= 0n ? (msat + 500n) / 1000n : -((-msat + 500n) / 1000n));

/**
 * Entries in time order with each one's change in whole sats. Each change is the step of the
 * rounded running balance, so the changes add up to the ledger balance and rounding never
 * accumulates over many small payments.
 */
export function lightningSteps(entries: readonly LightningEntry[]): LightningStep[] {
  const ordered = entries
    .map((entry) => ({ entry, time: Date.parse(entry.time) }))
    .sort((a, b) => a.time - b.time || a.entry.id.localeCompare(b.entry.id));
  let balance = 0n;
  let fees = 0n;
  return ordered.map(({ entry, time }) => {
    const before = toSats(balance);
    const feesBefore = toSats(fees);
    balance += BigInt(entry.msat) - BigInt(entry.feeMsat);
    fees += BigInt(entry.feeMsat);
    return {
      entry,
      time,
      sats: Number(toSats(balance) - before),
      feeSats: Number(toSats(fees) - feesBefore),
    };
  });
}

/** Which way an entry's on-chain transaction moves between the wallets and the account:
 * `sent` from a wallet into the account, `received` by a wallet from the account. */
export function lightningEntryDirection(
  entry: Pick<LightningEntry, 'kind' | 'msat'>,
): WalletTransactionSubject['direction'] | undefined {
  if (entry.kind === 'channel-open' || entry.kind === 'swap-in' || entry.kind === 'deposit')
    return 'sent';
  if (entry.kind === 'channel-close' || entry.kind === 'swap-out' || entry.kind === 'withdrawal')
    return 'received';
  return entry.msat > 0 ? 'sent' : entry.msat < 0 ? 'received' : undefined;
}

export interface LightningTransactionSuggestion {
  counterpartyId: string;
  txid: string;
  /** Pass to `assignOwnAccountTransaction` together with the account and txid. */
  direction: WalletTransactionSubject['direction'];
  /** The ledger entries that name the transaction. */
  entryIds: string[];
  kind: LightningEntryKind;
  /** Time of the first entry, in milliseconds. */
  time: number;
  /** For a deposit whose transaction also pays others: the channel funding outputs, to pass
   * to `assignOwnAccountTransaction` so only they go into the account. */
  outputIds?: string[];
  /** The transaction pays several others and the ledger does not tell which output is the
   * account's: the user chooses the outputs on the transaction itself. */
  ambiguous?: true;
  /** The deposit is already assigned for some of its channel outputs and the ledger names more
   * (a later import added another channel of the same funding transaction): `outputIds` are
   * the missing ones, `entryIds` their channel opens, and accepting adds them to the others. */
  additional?: true;
}

const CHAIN_KINDS: ReadonlySet<LightningEntryKind> = new Set([
  'channel-open',
  'channel-close',
  'swap-in',
  'swap-out',
  'deposit',
  'withdrawal',
]);

/**
 * On-chain transactions a ledger names (channel opens and closes, swaps in and out, deposits
 * and withdrawals of the node's wallet) that a wallet of this workspace took part in and that
 * are not yet assigned to the account in that direction. Accepting one is `assignOwnAccountTransaction`; until then provenance is unchanged.
 * All entries naming one transaction make one suggestion. Its direction comes from a channel,
 * swap, deposit or withdrawal entry on that transaction; only when there is none does the sign of the entries decide.
 * An amount pushed to the other side at a channel open is a payment on the funding transaction,
 * but the funding transaction still moves coins into the account.
 */
export type SuggestionWorkspace = Pick<
  Workspace,
  'lightning' | 'counterparties' | 'wallets' | 'chainData' | 'network'
>;

export function lightningTransactionSuggestions(
  workspace: SuggestionWorkspace,
): LightningTransactionSuggestion[] {
  const parties = new Set(workspace.counterparties?.definitions.map((party) => party.id));
  const suggestions: LightningTransactionSuggestion[] = [];
  // Built once per call, and only when a named transaction is loaded: a node with many
  // channels would otherwise index every loaded transaction and verify every wallet address
  // again for each of them.
  let prevouts: PreviousOutputIndex | undefined;
  const contexts = new Map<string, CounterpartySubjectContext>();
  const context = (
    wallet: Pick<BitcoinWalletView, 'id' | 'addresses'>,
  ): CounterpartySubjectContext => {
    let found = contexts.get(wallet.id);
    if (!found) {
      prevouts ??= indexPreviousOutputs({
        network: workspace.network,
        transactions: workspace.chainData.transactions,
      });
      found = {
        prevouts,
        scripthashes: new Set(
          verifiedWalletAddresses(wallet, workspace.network).map((entry) => entry.scripthash),
        ),
      };
      contexts.set(wallet.id, found);
    }
    return found;
  };
  let scripts: ReadonlySet<string> | undefined;
  const ownScripts = () =>
    (scripts ??= new Set(
      bitcoinWalletViews(workspace.wallets).flatMap((wallet) => [...context(wallet).scripthashes]),
    ));
  for (const ledger of workspace.lightning?.ledgers ?? []) {
    if (!parties.has(ledger.counterpartyId)) continue;
    const groups = new Map<string, { entries: LightningEntry[]; time: number }>();
    for (const { entry, time } of lightningSteps(ledger.entries)) {
      if (!entry.txid) continue;
      const group = groups.get(entry.txid);
      if (group) group.entries.push(entry);
      else groups.set(entry.txid, { entries: [entry], time });
    }
    for (const [txid, { entries, time }] of groups) {
      const chain = entries.find((entry) => CHAIN_KINDS.has(entry.kind));
      const direction = lightningEntryDirection(
        chain ?? {
          kind: entries[0].kind,
          msat: entries.reduce((sum, entry) => sum + entry.msat, 0),
        },
      );
      if (!direction) continue;
      const counterpartyId = ledger.counterpartyId;
      if (!workspace.chainData.transactions[txid]) continue;
      const assigned = ownAccountTransactionOutputs(workspace, counterpartyId, txid, direction);
      if (assigned) {
        // Already a deposit for some outputs: offer only channel outputs it does not have yet.
        if (assigned === 'all' || direction !== 'sent') continue;
        const funding = fundingOutputs(workspace, txid, entries, ownScripts());
        if (!funding.outputs) continue;
        const missing = [...funding.outputs].filter(([output]) => !assigned.has(output));
        if (!missing.length) continue;
        const entryIds = new Set(missing.map(([, entryId]) => entryId));
        suggestions.push({
          counterpartyId,
          txid,
          direction,
          entryIds: entries.flatMap((entry) => (entryIds.has(entry.id) ? [entry.id] : [])),
          kind: 'channel-open',
          time,
          outputIds: missing.map(([output]) => output).sort(compareOutpoints),
          additional: true,
        });
        continue;
      }
      const involved = bitcoinWalletViews(workspace.wallets).some(
        (wallet) =>
          !!walletTransactionCounterpartySubject(
            workspace,
            wallet,
            txid,
            direction,
            context(wallet),
          ),
      );
      if (involved)
        suggestions.push({
          counterpartyId,
          txid,
          direction,
          entryIds: entries.map((entry) => entry.id),
          kind: (chain ?? entries[0]).kind,
          time,
          ...(direction === 'sent' ? depositOutputs(workspace, txid, entries, ownScripts()) : {}),
        });
    }
  }
  return suggestions.sort(
    (a, b) =>
      a.time - b.time ||
      a.counterpartyId.localeCompare(b.counterpartyId) ||
      a.txid.localeCompare(b.txid),
  );
}

/**
 * Which outputs of a deposit's transaction go into the account. With one output beyond the
 * wallets' own it is that one, and the whole transaction is assigned as before. With several,
 * each channel open names its funding output: by the exact channel point LND keeps in the entry
 * ID, otherwise by capacity, matching exactly one output of that value. Otherwise the
 * transaction also pays others and the ledger cannot tell which output is the account's, so the
 * suggestion is ambiguous.
 */
function depositOutputs(
  workspace: Pick<Workspace, 'chainData' | 'network'>,
  txid: string,
  entries: readonly LightningEntry[],
  ownScripts: ReadonlySet<string>,
): Pick<LightningTransactionSuggestion, 'outputIds' | 'ambiguous'> {
  const funding = fundingOutputs(workspace, txid, entries, ownScripts);
  return funding.outputs
    ? { outputIds: [...funding.outputs.keys()].sort(compareOutpoints) }
    : funding.ambiguous
      ? { ambiguous: true }
      : {};
}

const compareOutpoints = (a: string, b: string) => Number(a.slice(69)) - Number(b.slice(69));

/** The channel point an LND open keeps in its entry ID (`lnd:channel-open:<txid>:<n>`). */
const LND_OPEN = /^lnd:channel-open:([0-9a-f]{64}):(\d{1,10})$/;

/**
 * The funding outputs of a deposit's transaction, each with the channel open it funds, or
 * `ambiguous` when the ledger cannot tell them, or neither when the transaction pays nobody
 * beyond the account and is assigned whole.
 */
function fundingOutputs(
  workspace: Pick<Workspace, 'chainData' | 'network'>,
  txid: string,
  entries: readonly LightningEntry[],
  ownScripts: ReadonlySet<string>,
): { outputs?: Map<string, string>; ambiguous?: true } {
  const transaction = workspace.chainData.transactions[txid];
  if (!transaction) return {};
  const external = transaction.vout.filter(
    (output) => !ownScripts.has(outputScriptHash(output, workspace.network) ?? ''),
  );
  if (external.length <= 1) return {};
  const opens = entries.filter((entry) => entry.kind === 'channel-open' && entry.msat > 0);
  if (!opens.length) return { ambiguous: true };
  const fits = (output: (typeof external)[number], open: LightningEntry) =>
    Number.isFinite(output.value) && sats(output.value) * 1000 === open.msat;
  const taken = new Map<number, string>();
  const byCapacity: LightningEntry[] = [];
  for (const open of opens) {
    const point = LND_OPEN.exec(open.id);
    if (!point || point[1] !== txid) {
      byCapacity.push(open);
      continue;
    }
    const n = Number(point[2]);
    const output = external.find((entry) => entry.n === n);
    if (!output || !fits(output, open) || taken.has(n)) return { ambiguous: true };
    taken.set(n, open.id);
  }
  for (const open of byCapacity) {
    const matches = external.filter((output) => !taken.has(output.n) && fits(output, open));
    if (matches.length !== 1) return { ambiguous: true };
    taken.set(matches[0].n, open.id);
  }
  return {
    outputs: new Map([...taken].map(([n, entryId]) => [outpointReference(txid, n), entryId])),
  };
}

export interface LightningOwnTransferSuggestion {
  paymentHash: string;
  from: LightningEntryRef;
  to: LightningEntryRef;
  /** Amount that arrived, in sats. */
  sats: number;
  /** Time of the payment, in milliseconds. */
  time: number;
}

/**
 * Payments that left one own ledger and arrived in another under the same payment hash, and
 * that the user did not reject: a transfer between the user's own accounts, in force without a
 * click (decision D3). Only an unambiguous pair (one payment, one receipt, two ledgers) counts.
 * The whole ladder, with exchange trades, amount-and-time matches and stored decisions, is
 * `lightningTransferState` (`transfers.ts`).
 */
export function lightningOwnTransfers(
  workspace: TransferWorkspace,
): LightningOwnTransferSuggestion[] {
  return lightningTransferState(workspace).confirmed.flatMap(({ basis, from, to }) =>
    basis === 'payment-hash' &&
    from.paymentHash &&
    !isTradeTransferSide(from.side) &&
    !isTradeTransferSide(to.side)
      ? [
          {
            paymentHash: from.paymentHash,
            from: from.side,
            to: to.side,
            sats: to.sats,
            time: from.time,
          },
        ]
      : [],
  );
}

export interface LightningPaymentHint {
  counterpartyId: string;
  /** Payments to others: own transfers are left out. */
  payments: number;
  /** Paid out including fees, in sats. */
  spentSats: number;
  /** First and last payment, in milliseconds. */
  from: number;
  until: number;
}

/**
 * Lightning payments per account, for a hint beside Buys & sells. Only recorded buys and
 * sells enter the cost basis; a payment becomes a sale only when the user records one.
 * Payments in a transfer between own accounts in force are left out.
 */
export function lightningPaymentHints(workspace: TransferWorkspace): LightningPaymentHint[] {
  const own = new Set(
    confirmedLightningTransfers(workspace).flatMap(({ from }) =>
      isTradeTransferSide(from.side) ? [] : [lightningEntryKey(from.side)],
    ),
  );
  const hints: LightningPaymentHint[] = [];
  for (const ledger of workspace.lightning?.ledgers ?? []) {
    let spent = 0n;
    let payments = 0;
    let from = Number.POSITIVE_INFINITY;
    let until = Number.NEGATIVE_INFINITY;
    for (const entry of ledger.entries) {
      if (entry.kind !== 'payment' || entry.msat >= 0) continue;
      if (own.has(lightningEntryKey({ counterpartyId: ledger.counterpartyId, entryId: entry.id })))
        continue;
      const time = Date.parse(entry.time);
      payments++;
      spent += BigInt(-entry.msat) + BigInt(entry.feeMsat);
      from = Math.min(from, time);
      until = Math.max(until, time);
    }
    if (payments)
      hints.push({
        counterpartyId: ledger.counterpartyId,
        payments,
        spentSats: Number(toSats(spent)),
        from,
        until,
      });
  }
  return hints;
}

// ---- Edits ---------------------------------------------------------------------------------

export interface LightningImportResult {
  workspace: Workspace;
  /** Entries added to the ledger. */
  added: number;
  /** Entries already in the ledger, or repeated in the import, and skipped. */
  duplicates: number;
}

/**
 * Add imported entries to an account's ledger, creating the ledger on first import. An entry
 * the ledger already has is a re-import and is skipped: the same entry ID, or the same kind and
 * payment hash. An earlier entry of the same import counts too. One undoable edit.
 */
export function importLightningEntries(
  workspace: Workspace,
  counterpartyId: string,
  entries: readonly LightningEntry[],
): LightningImportResult {
  const id = canonicalId(counterpartyId);
  if (!workspace.counterparties?.definitions.some((party) => party.id === id))
    throw new Error('That account is no longer part of this workspace.');
  const ledgers = workspace.lightning?.ledgers ?? [];
  const existing = ledgers.find((ledger) => ledger.counterpartyId === id);
  const parsed = entries.map((entry) => {
    const result = lightningEntrySchema.safeParse(entry);
    if (!result.success)
      throw new Error('The import contains a Lightning entry that is not valid.');
    return result.data;
  });
  const duplicate = findDuplicateEntries(parsed, existing?.entries ?? []);
  const added = parsed.filter((_, index) => !duplicate[index]);
  const duplicates = parsed.length - added.length;
  if (!added.length) return { workspace, added: 0, duplicates };
  if (!existing && ledgers.length >= MAX_LIGHTNING_LEDGERS)
    throw new Error(`A workspace keeps at most ${MAX_LIGHTNING_LEDGERS} Lightning ledgers.`);
  const total = ledgers.reduce((sum, ledger) => sum + ledger.entries.length, 0) + added.length;
  if (total > MAX_LIGHTNING_ENTRIES)
    throw new Error(
      `A workspace keeps at most ${MAX_LIGHTNING_ENTRIES.toLocaleString('en-US')} Lightning entries.`,
    );
  const merged = lightningSteps([...(existing?.entries ?? []), ...added]).map(({ entry }) => entry);
  const ledger: LightningLedger = { counterpartyId: id, entries: merged };
  return {
    // The first ledger of a workspace also sets the small-payment threshold (decision T3). The
    // new entries can bring back a matched payment's evidence or complete a transfer between
    // own accounts, so the confirmed tax sources are checked again.
    workspace: withCurrentTaxSources(
      withFirstLedgerThreshold(workspace, {
        ...workspace,
        lightning: withoutStaleDecisions(
          {
            ...workspace.lightning,
            ledgers: existing
              ? ledgers.map((entry) => (entry.counterpartyId === id ? ledger : entry))
              : [...ledgers, ledger],
          },
          id,
          added,
        ),
      }),
    ),
    added: added.length,
    duplicates,
  };
}

/**
 * Answers and transfer decisions kept from a removed ledger apply again when the same entries
 * return. An added entry whose ID comes back the other way round (another export reusing the
 * ID, as Alby Hub's row numbers can) is another payment: what was kept about the old one goes,
 * so the workspace still saves.
 */
function withoutStaleDecisions(
  lightning: LightningRecords,
  counterpartyId: string,
  added: readonly LightningEntry[],
): LightningRecords {
  const entries = new Map(
    added.map((entry) => [lightningEntryKey({ counterpartyId, entryId: entry.id }), entry]),
  );
  const fits = (side: LightningTransferSide, role: 'from' | 'to') => {
    const entry = isTradeTransferSide(side) ? undefined : entries.get(lightningEntryKey(side));
    return !entry || transferSideFitsEntry(role, entry);
  };
  const explanations = lightning.explanations?.filter((answer) => {
    const entry = entries.get(lightningEntryKey(answer));
    return !entry || explanationFitsEntry(answer, entry);
  });
  const transfers = lightning.transfers?.filter(
    (transfer) => fits(transfer.from, 'from') && fits(transfer.to, 'to'),
  );
  if (
    explanations?.length === lightning.explanations?.length &&
    transfers?.length === lightning.transfers?.length
  )
    return lightning;
  const { explanations: _answers, transfers: _decisions, ...rest } = lightning;
  return {
    ...rest,
    ...(explanations?.length && { explanations }),
    ...(transfers?.length && { transfers }),
  };
}

/** Remove an account's ledger. The account and its other records stay, and so do the Lightning
 * settings, answers and transfer decisions (`withoutLightningLedger`). */
export function removeLightningLedger(workspace: Workspace, counterpartyId: string): Workspace {
  const id = canonicalId(counterpartyId);
  const { lightning, ...rest } = workspace;
  if (!lightning?.ledgers.some((ledger) => ledger.counterpartyId === id)) return workspace;
  const next = withoutLightningLedger(lightning, id);
  // Trades confirmed from its entries leave the tax pool with them.
  return withCurrentTaxSources(next ? { ...rest, lightning: next } : rest);
}
