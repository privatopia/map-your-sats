import { counterpartyReference } from '../annotationReferences';
import type { WalletTransactionSubject } from '../Counterparties/counterpartyRecords';
import { hasOwnAccountTransaction } from '../Counterparties/ownAccounts';
import { walletTransactionCounterpartySubject } from '../Counterparties/walletCounterpartySubjects';
import type { Workspace } from '../workspace';
import {
  MAX_LIGHTNING_ENTRIES,
  MAX_LIGHTNING_LEDGERS,
  lightningEntrySchema,
  type LightningEntry,
  type LightningEntryKind,
  type LightningLedger,
} from './lightningRecords';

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
  if (entry.kind === 'channel-open' || entry.kind === 'swap-in') return 'sent';
  if (entry.kind === 'channel-close' || entry.kind === 'swap-out') return 'received';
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
}

/**
 * On-chain transactions a ledger names (channel opens and closes, swaps in and out) that a
 * wallet of this workspace took part in and that are not yet assigned to the account in that
 * direction. Accepting one is `assignOwnAccountTransaction`; until then provenance is unchanged.
 */
export function lightningTransactionSuggestions(
  workspace: Workspace,
): LightningTransactionSuggestion[] {
  const parties = new Set(workspace.counterparties?.definitions.map((party) => party.id));
  const suggestions: LightningTransactionSuggestion[] = [];
  for (const ledger of workspace.lightning?.ledgers ?? []) {
    if (!parties.has(ledger.counterpartyId)) continue;
    const groups = new Map<string, LightningTransactionSuggestion>();
    for (const { entry, time } of lightningSteps(ledger.entries)) {
      const direction = entry.txid ? lightningEntryDirection(entry) : undefined;
      if (!entry.txid || !direction) continue;
      const key = `${entry.txid}|${direction}`;
      const group = groups.get(key);
      if (group) group.entryIds.push(entry.id);
      else
        groups.set(key, {
          counterpartyId: ledger.counterpartyId,
          txid: entry.txid,
          direction,
          entryIds: [entry.id],
          kind: entry.kind,
          time,
        });
    }
    for (const suggestion of groups.values()) {
      const { counterpartyId, txid, direction } = suggestion;
      if (hasOwnAccountTransaction(workspace, counterpartyId, txid, direction)) continue;
      const involved = workspace.wallets.definitions.some(
        (wallet) => !!walletTransactionCounterpartySubject(workspace, wallet, txid, direction),
      );
      if (involved) suggestions.push(suggestion);
    }
  }
  return suggestions.sort(
    (a, b) =>
      a.time - b.time ||
      a.counterpartyId.localeCompare(b.counterpartyId) ||
      a.txid.localeCompare(b.txid),
  );
}

export interface LightningTransferSide {
  counterpartyId: string;
  entryId: string;
}

export interface LightningOwnTransferSuggestion {
  paymentHash: string;
  from: LightningTransferSide;
  to: LightningTransferSide;
  /** Amount that arrived, in sats. */
  sats: number;
  /** Time of the payment, in milliseconds. */
  time: number;
}

/**
 * Payments that left one own ledger and arrived in another under the same payment hash: a
 * transfer between the user's own accounts, not a payment to someone else. Only an unambiguous
 * pair (one payment, one receipt, two ledgers) is suggested.
 */
export function lightningOwnTransfers(
  workspace: LightningWorkspace,
): LightningOwnTransferSuggestion[] {
  type Side = LightningTransferSide & { entry: LightningEntry };
  const byHash = new Map<string, { out: Side[]; in: Side[] }>();
  for (const ledger of workspace.lightning?.ledgers ?? [])
    for (const entry of ledger.entries) {
      if (!entry.paymentHash || !entry.msat) continue;
      const sides = byHash.get(entry.paymentHash) ?? { out: [], in: [] };
      sides[entry.msat < 0 ? 'out' : 'in'].push({
        counterpartyId: ledger.counterpartyId,
        entryId: entry.id,
        entry,
      });
      byHash.set(entry.paymentHash, sides);
    }
  const transfers: LightningOwnTransferSuggestion[] = [];
  for (const [paymentHash, sides] of byHash) {
    if (sides.out.length !== 1 || sides.in.length !== 1) continue;
    const [from] = sides.out;
    const [to] = sides.in;
    if (from.counterpartyId === to.counterpartyId) continue;
    transfers.push({
      paymentHash,
      from: { counterpartyId: from.counterpartyId, entryId: from.entryId },
      to: { counterpartyId: to.counterpartyId, entryId: to.entryId },
      sats: Number(toSats(BigInt(to.entry.msat))),
      time: Date.parse(from.entry.time),
    });
  }
  return transfers.sort((a, b) => a.time - b.time || a.paymentHash.localeCompare(b.paymentHash));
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
 */
export function lightningPaymentHints(workspace: LightningWorkspace): LightningPaymentHint[] {
  const own = new Set(
    lightningOwnTransfers(workspace).map(({ from }) => `${from.counterpartyId}|${from.entryId}`),
  );
  const hints: LightningPaymentHint[] = [];
  for (const ledger of workspace.lightning?.ledgers ?? []) {
    let spent = 0n;
    let payments = 0;
    let from = Number.POSITIVE_INFINITY;
    let until = Number.NEGATIVE_INFINITY;
    for (const entry of ledger.entries) {
      if (entry.kind !== 'payment' || entry.msat >= 0) continue;
      if (own.has(`${ledger.counterpartyId}|${entry.id}`)) continue;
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
  /** Entries already in the ledger (same ID), or repeated in the import, and skipped. */
  duplicates: number;
}

/**
 * Add imported entries to an account's ledger, creating the ledger on first import. An entry
 * whose ID the ledger already has is a re-import and is skipped. One undoable edit.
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
  const ids = new Set(existing?.entries.map((entry) => entry.id));
  const added: LightningEntry[] = [];
  let duplicates = 0;
  for (const entry of entries) {
    const parsed = lightningEntrySchema.safeParse(entry);
    if (!parsed.success)
      throw new Error('The import contains a Lightning entry that is not valid.');
    if (ids.has(parsed.data.id)) {
      duplicates++;
      continue;
    }
    ids.add(parsed.data.id);
    added.push(parsed.data);
  }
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
    workspace: {
      ...workspace,
      lightning: {
        ...workspace.lightning,
        ledgers: existing
          ? ledgers.map((entry) => (entry.counterpartyId === id ? ledger : entry))
          : [...ledgers, ledger],
      },
    },
    added: added.length,
    duplicates,
  };
}

/** Remove an account's ledger. The account and its other records stay. */
export function removeLightningLedger(workspace: Workspace, counterpartyId: string): Workspace {
  const id = canonicalId(counterpartyId);
  const { lightning, ...rest } = workspace;
  if (!lightning?.ledgers.some((ledger) => ledger.counterpartyId === id)) return workspace;
  const ledgers = lightning.ledgers.filter((ledger) => ledger.counterpartyId !== id);
  return ledgers.length ? { ...rest, lightning: { ...lightning, ledgers } } : rest;
}
