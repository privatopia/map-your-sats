import { counterpartyReference } from '../annotationReferences';
import type { Trade } from '../Trades/tradeRecords';
import type { Workspace } from '../workspace';
import {
  DEFAULT_SMALL_PAYMENT_THRESHOLD_EUR,
  isTradeTransferSide,
  lightningEntryKey,
  type LightningEntry,
  type LightningEntryRef,
  type LightningRecords,
  type LightningTransfer,
  type LightningTransferBasis,
  type LightningTransferSide,
} from './lightningRecords';

/**
 * Transfers between the user's own Lightning accounts (version 11, plan section 5). Sides are
 * ledger entries (`{ counterpartyId, entryId }`) and exchange trades with a payment hash
 * (`{ tradeId }`, a Strike or River Lightning withdrawal or deposit); every transfer has at
 * least one ledger side, so it is the same with or without other ledgers. The match ladder,
 * strongest first:
 *
 * 1. Same payment hash: exactly one paying and one receiving side on two accounts. In force
 *    without a click (decision D3); the user can reject it, which saves a `payment-hash`
 *    transfer with status `rejected`. A hash shared by more sides is listed, never linked.
 * 2. Hash from a preimage: the parsers compute SHA-256 of an exported preimage and drop the
 *    preimage, so such entries carry a payment hash and take step 1.
 * 3. Amount and time, where at least one side has no hash: a payment and a receipt of the same
 *    principal to the sat (fees excluded) within `AMOUNT_TIME_WINDOW_MS`, unique in both
 *    directions. Likely; in force only once the user confirms it (`amount-time`, `confirmed`).
 *    Several fits are listed, never linked.
 * 4. Manual: the user picks the two sides (`manual`, `confirmed`).
 *
 * Stored decisions come first: a confirmed transfer takes its two sides out of every later
 * step, and a rejected pair is never suggested again. Decisions whose sides are gone (a ledger
 * or trade removed) are kept and ignored until the sides come back. Nothing here changes the
 * workspace except the edits at the end.
 */

/** Step 3: the receipt arrives within this time of the payment, either way (clock skew). */
export const AMOUNT_TIME_WINDOW_MS = 10 * 60 * 1000;

export type TransferWorkspace = Partial<Pick<Workspace, 'lightning' | 'trades'>>;

/** One resolved side of a transfer. */
export interface LightningTransferEndpoint {
  side: LightningTransferSide;
  /** The own account (pool) the side belongs to: the ledger's account, or the counterparty of
   * the trade's venue account. Absent for a trade booked on no venue account. */
  counterpartyId?: string;
  /** Milliseconds since the epoch. For a trade dated without a clock: midnight UTC. */
  time: number;
  /** The trade gives only a date: never matched by amount and time. */
  dateOnly?: true;
  /** Principal moved in sats, fees excluded, always positive. */
  sats: number;
  paymentHash?: string;
  entry?: LightningEntry;
  trade?: Trade;
}

export interface LightningTransferMatch {
  /** `lightningTransferPairKey(from, to)`. */
  key: string;
  /** The paying side. */
  from: LightningTransferEndpoint;
  /** The receiving side. */
  to: LightningTransferEndpoint;
  basis: LightningTransferBasis;
  /** The stored decision; absent for a derived payment-hash match. */
  transferId?: string;
}

export interface LightningTransferState {
  /** Transfers in force, each side in at most one, ordered by the paying side's time: derived
   * payment-hash matches nobody rejected and confirmed stored transfers. Provenance input. */
  confirmed: LightningTransferMatch[];
  /** Hash pairs from older ledgers, preview only until reviewed or refreshed. */
  pending: LightningTransferMatch[];
  /** Amount-and-time matches unique in both directions, waiting for one click. */
  likely: LightningTransferMatch[];
  /** Pairs that fit but compete with another fit (a hash on several sides, or several amount
   * and time fits): listed, never linked. Confirm one with basis `manual` or `amount-time`. */
  ambiguous: LightningTransferMatch[];
  /** Stored rejections whose sides are present. */
  rejected: LightningTransferMatch[];
}

/** Millisatoshis to sats, half away from zero (as `lightningSteps`). */
const toSats = (msat: number) => {
  const value = BigInt(Math.abs(msat));
  return Number((value + 500n) / 1000n);
};

export const lightningTransferSideKey = (side: LightningTransferSide) =>
  isTradeTransferSide(side) ? `trade|${side.tradeId}` : `entry|${lightningEntryKey(side)}`;

/** Identity of a decision: the same two sides in the same direction are decided once. */
export const lightningTransferPairKey = (from: LightningTransferSide, to: LightningTransferSide) =>
  `${lightningTransferSideKey(from)}>${lightningTransferSideKey(to)}`;

const HASH_NOTE = /\blightning payment hash ([0-9a-f]{64})\b/i;

/**
 * A trade's payment hash: the field (version 11), or for a Strike Lightning row imported
 * before the field existed, the hash its note carries.
 */
export function tradePaymentHash(trade: Trade): string | undefined {
  if (trade.paymentHash) return trade.paymentHash;
  if (trade.source !== 'strike' || !trade.note) return undefined;
  return HASH_NOTE.exec(trade.note)?.[1].toLowerCase();
}

interface Sides {
  /** Paying sides by side key. */
  out: Map<string, LightningTransferEndpoint>;
  /** Receiving sides by side key. */
  in: Map<string, LightningTransferEndpoint>;
}

/** Every side a transfer can name, by direction. A trade side needs a payment hash: that is
 * what marks it as Lightning. */
function transferSides(workspace: TransferWorkspace): Sides {
  const sides: Sides = { out: new Map(), in: new Map() };
  for (const ledger of workspace.lightning?.ledgers ?? [])
    for (const entry of ledger.entries) {
      if (!entry.msat) continue;
      const time = Date.parse(entry.time);
      if (!Number.isFinite(time)) continue;
      const side: LightningEntryRef = { counterpartyId: ledger.counterpartyId, entryId: entry.id };
      (entry.msat < 0 ? sides.out : sides.in).set(lightningTransferSideKey(side), {
        side,
        counterpartyId: ledger.counterpartyId,
        time,
        sats: toSats(entry.msat),
        ...(entry.paymentHash && { paymentHash: entry.paymentHash }),
        entry,
      });
    }
  const accounts = new Map(
    (workspace.trades?.venueAccounts ?? []).map((account) => [account.id, account.counterpartyId]),
  );
  for (const trade of workspace.trades?.entries ?? []) {
    if (trade.kind !== 'withdrawal' && trade.kind !== 'deposit') continue;
    // Linked on chain, or the user said it went to someone else: not an own Lightning transfer.
    if (trade.txid || trade.liquidTxid || trade.lightningEntry) continue;
    if (trade.sentToSomeoneElse === true || !trade.sats || !trade.occurredAt) continue;
    const paymentHash = tradePaymentHash(trade);
    if (!paymentHash) continue;
    const dateOnly = trade.occurredAt.length === 10;
    const time = Date.parse(dateOnly ? `${trade.occurredAt}T00:00:00Z` : trade.occurredAt);
    if (!Number.isFinite(time)) continue;
    const side = { tradeId: trade.id };
    const counterpartyId = trade.accountId ? accounts.get(trade.accountId) : undefined;
    (trade.kind === 'withdrawal' ? sides.out : sides.in).set(lightningTransferSideKey(side), {
      side,
      ...(counterpartyId && { counterpartyId }),
      time,
      ...(dateOnly && { dateOnly: true as const }),
      sats: trade.sats,
      paymentHash,
      trade,
    });
  }
  return sides;
}

/** Two sides that can be one transfer: at least one ledger entry (plan section 5: an exchange
 * withdrawal or deposit pairs with a ledger entry, two exchange trades never pair), and two
 * ledger entries on two accounts. */
function distinctAccounts(from: LightningTransferEndpoint, to: LightningTransferEndpoint) {
  if (isTradeTransferSide(from.side) || isTradeTransferSide(to.side))
    return !(isTradeTransferSide(from.side) && isTradeTransferSide(to.side));
  return from.side.counterpartyId !== to.side.counterpartyId;
}

const match = (
  from: LightningTransferEndpoint,
  to: LightningTransferEndpoint,
  basis: LightningTransferBasis,
  transferId?: string,
): LightningTransferMatch => ({
  key: lightningTransferPairKey(from.side, to.side),
  from,
  to,
  basis,
  ...(transferId && { transferId }),
});

const byTime = (a: LightningTransferMatch, b: LightningTransferMatch) =>
  a.from.time - b.from.time || a.to.time - b.to.time || a.key.localeCompare(b.key);

/** The ladder over the workspace's ledgers, trades and stored decisions. */
export function lightningTransferState(workspace: TransferWorkspace): LightningTransferState {
  const sides = transferSides(workspace);
  const stored = workspace.lightning?.transfers ?? [];
  const rejectedPairs = new Set<string>();
  const state: LightningTransferState = {
    confirmed: [],
    pending: [],
    likely: [],
    ambiguous: [],
    rejected: [],
  };
  const used = new Set<string>();
  const resolve = (transfer: LightningTransfer) => {
    const from = sides.out.get(lightningTransferSideKey(transfer.from));
    const to = sides.in.get(lightningTransferSideKey(transfer.to));
    return from && to && distinctAccounts(from, to) ? { from, to } : undefined;
  };
  for (const transfer of stored) {
    if (transfer.status === 'rejected') {
      rejectedPairs.add(lightningTransferPairKey(transfer.from, transfer.to));
      const found = resolve(transfer);
      if (found) state.rejected.push(match(found.from, found.to, transfer.basis, transfer.id));
      continue;
    }
    const found = resolve(transfer);
    if (!found) continue;
    const fromKey = lightningTransferSideKey(found.from.side);
    const toKey = lightningTransferSideKey(found.to.side);
    // Saved data keeps one confirmed transfer per side; a later one is ignored if not.
    if (used.has(fromKey) || used.has(toKey)) continue;
    used.add(fromKey);
    used.add(toKey);
    state.confirmed.push(match(found.from, found.to, transfer.basis, transfer.id));
  }
  const open = (side: LightningTransferEndpoint) => !used.has(lightningTransferSideKey(side.side));

  // Step 1 (and 2): the same payment hash.
  const byHash = new Map<
    string,
    { out: LightningTransferEndpoint[]; in: LightningTransferEndpoint[] }
  >();
  for (const [direction, list] of [
    ['out', sides.out],
    ['in', sides.in],
  ] as const)
    for (const side of list.values()) {
      if (!side.paymentHash || !open(side)) continue;
      const group = byHash.get(side.paymentHash) ?? { out: [], in: [] };
      group[direction].push(side);
      byHash.set(side.paymentHash, group);
    }
  const derived: LightningTransferMatch[] = [];
  for (const group of byHash.values()) {
    const pairs = group.out.flatMap((from) =>
      group.in
        .filter((to) => distinctAccounts(from, to))
        .map((to) => match(from, to, 'payment-hash')),
    );
    const live = pairs.filter((pair) => !rejectedPairs.has(pair.key));
    if (group.out.length === 1 && group.in.length === 1) derived.push(...live);
    else state.ambiguous.push(...live);
  }
  const deferred = new Set(
    workspace.lightning?.ledgers.filter((l) => l.deferHashTransfers).map((l) => l.counterpartyId),
  );
  for (const pair of derived) {
    // New data on either participating ledger activates this pair. An exchange row alone
    // must not activate a legacy ledger, nor may an unrelated ledger import do so.
    if (
      [pair.from.side, pair.to.side].every(
        (side) => isTradeTransferSide(side) || deferred.has(side.counterpartyId),
      )
    ) {
      state.pending.push(pair);
      continue;
    }
    used.add(lightningTransferSideKey(pair.from.side));
    used.add(lightningTransferSideKey(pair.to.side));
    state.confirmed.push(pair);
  }

  // Step 3: amount and time, for pairs where at least one side has no hash.
  const fits = (from: LightningTransferEndpoint, to: LightningTransferEndpoint) =>
    !(from.paymentHash && to.paymentHash) &&
    !from.dateOnly &&
    !to.dateOnly &&
    from.sats === to.sats &&
    Math.abs(to.time - from.time) <= AMOUNT_TIME_WINDOW_MS &&
    distinctAccounts(from, to) &&
    !rejectedPairs.has(lightningTransferPairKey(from.side, to.side));
  // An entry the user already explained (a sender, someone else) or recorded as a trade (a
  // purchase received over Lightning) is not guessed to be a transfer.
  const answered = new Set<string>();
  for (const answer of workspace.lightning?.explanations ?? [])
    if (answer.senderId !== undefined || answer.sentToSomeoneElse === true)
      answered.add(
        lightningTransferSideKey({
          counterpartyId: answer.counterpartyId,
          entryId: answer.entryId,
        }),
      );
  for (const trade of workspace.trades?.entries ?? [])
    if (trade.lightningEntry) answered.add(lightningTransferSideKey(trade.lightningEntry));
  const guessable = (side: LightningTransferEndpoint, kind: 'payment' | 'receipt') =>
    open(side) &&
    !answered.has(lightningTransferSideKey(side.side)) &&
    (!!side.trade || side.entry?.kind === kind);
  const payments = [...sides.out.values()].filter((side) => guessable(side, 'payment'));
  const receipts = [...sides.in.values()].filter((side) => guessable(side, 'receipt'));
  // Receipts per amount in time order, so each payment looks only at its window.
  const receiptsBySats = new Map<number, LightningTransferEndpoint[]>();
  for (const receipt of receipts) {
    const bucket = receiptsBySats.get(receipt.sats);
    if (bucket) bucket.push(receipt);
    else receiptsBySats.set(receipt.sats, [receipt]);
  }
  for (const bucket of receiptsBySats.values()) bucket.sort((a, b) => a.time - b.time);
  const candidates: LightningTransferMatch[] = [];
  const count = new Map<string, number>();
  for (const from of payments) {
    const bucket = receiptsBySats.get(from.sats) ?? [];
    let low = 0;
    let high = bucket.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (bucket[middle].time < from.time - AMOUNT_TIME_WINDOW_MS) low = middle + 1;
      else high = middle;
    }
    for (let index = low; index < bucket.length; index++) {
      const to = bucket[index];
      if (to.time > from.time + AMOUNT_TIME_WINDOW_MS) break;
      if (!fits(from, to)) continue;
      candidates.push(match(from, to, 'amount-time'));
      for (const side of [from.side, to.side]) {
        const key = lightningTransferSideKey(side);
        count.set(key, (count.get(key) ?? 0) + 1);
      }
    }
  }
  for (const pair of candidates) {
    const unique =
      count.get(lightningTransferSideKey(pair.from.side)) === 1 &&
      count.get(lightningTransferSideKey(pair.to.side)) === 1;
    (unique ? state.likely : state.ambiguous).push(pair);
  }

  state.pending.sort(byTime);
  state.confirmed.sort(byTime);
  state.likely.sort(byTime);
  state.ambiguous.sort(byTime);
  state.rejected.sort(byTime);
  return state;
}

/** Transfers in force (`lightningTransferState(...).confirmed`). */
export const confirmedLightningTransfers = (workspace: TransferWorkspace) =>
  lightningTransferState(workspace).confirmed;

/**
 * The Lightning records without an account's ledger. Settings, answers and transfer decisions
 * stay: removing a ledger keeps the decisions about its entries, which apply again when the same
 * file is imported again (entry IDs are stable). With `forgetAccount` (the account itself is
 * removed, so its entries can never return) the answers and transfer decisions that name one of
 * its entries go too. `undefined` when nothing is left.
 */
export function withoutLightningLedger(
  lightning: LightningRecords | undefined,
  counterpartyId: string,
  forgetAccount = false,
): LightningRecords | undefined {
  if (!lightning) return undefined;
  const id = counterpartyReference(counterpartyId).slice(6);
  const onAccount = (side: LightningTransferSide) =>
    !isTradeTransferSide(side) && side.counterpartyId === id;
  const { explanations, transfers } = lightning;
  const ledgers = lightning.ledgers.filter((ledger) => ledger.counterpartyId !== id);
  // A workspace that had ledgers before the threshold existed (version 10) and never chose one
  // is off (decision T3). When its last ledger goes, that is written down, so a later import
  // does not take it for a first ledger and switch the default on.
  const settings =
    lightning.ledgers.length && !ledgers.length && lightning.settings?.ignoreBelowEur === undefined
      ? { ...lightning.settings, ignoreBelowEur: 0 as const }
      : lightning.settings;
  const answers = forgetAccount
    ? explanations?.filter((answer) => answer.counterpartyId !== id)
    : explanations;
  const decisions = forgetAccount
    ? transfers?.filter((transfer) => !onAccount(transfer.from) && !onAccount(transfer.to))
    : transfers;
  // Nothing about the account: the same records.
  if (
    ledgers.length === lightning.ledgers.length &&
    answers?.length === explanations?.length &&
    decisions?.length === transfers?.length
  )
    return lightning;
  const next: LightningRecords = {
    ledgers,
    ...(settings && { settings }),
    ...(answers?.length && { explanations: answers }),
    ...(decisions?.length && { transfers: decisions }),
  };
  // A threshold still at the default the first import wrote says nothing the next import would
  // not write again: without anything else the record goes.
  const choseThreshold =
    settings !== undefined && settings.ignoreBelowEur !== DEFAULT_SMALL_PAYMENT_THRESHOLD_EUR;
  return next.ledgers.length || choseThreshold || next.explanations || next.transfers
    ? next
    : undefined;
}

// ---- Edits ---------------------------------------------------------------------------------

type EditableWorkspace = Pick<Workspace, 'lightning' | 'trades'>;

/** Apply the one-time review to the current ledgers, leaving explicit rejections intact. */
export function enableLightningHashTransfers<T extends EditableWorkspace>(workspace: T): T {
  const lightning = workspace.lightning;
  if (!lightning?.ledgers.some((ledger) => ledger.deferHashTransfers)) return workspace;
  const ledgers = lightning.ledgers.map(({ deferHashTransfers: _pending, ...ledger }) => ledger);
  return { ...workspace, lightning: { ...lightning, ledgers } };
}

function withTransfers<T extends EditableWorkspace>(
  workspace: T,
  transfers: LightningTransfer[],
): T {
  const lightning: LightningRecords = { ...(workspace.lightning ?? { ledgers: [] }) };
  if (transfers.length) lightning.transfers = transfers;
  else delete lightning.transfers;
  const empty =
    !lightning.ledgers.length &&
    !lightning.settings &&
    !lightning.explanations &&
    !transfers.length;
  if (empty) {
    const { lightning: _dropped, ...rest } = workspace;
    return rest as T;
  }
  return { ...workspace, lightning };
}

const withoutPair = (workspace: EditableWorkspace, key: string) =>
  (workspace.lightning?.transfers ?? []).filter(
    (transfer) => lightningTransferPairKey(transfer.from, transfer.to) !== key,
  );

/**
 * Confirm a transfer: a likely amount-and-time match (`amount-time`), or two sides the user
 * picked (`manual`; also one pair of an ambiguous payment hash). Replaces an earlier decision
 * about the same pair. Throws when a side is missing, points the wrong way, or already belongs
 * to a transfer in force (reject or forget that one first). One undoable edit.
 */
export function confirmLightningTransfer<T extends EditableWorkspace>(
  workspace: T,
  from: LightningTransferSide,
  to: LightningTransferSide,
  basis: 'amount-time' | 'manual',
  createId: () => string = () => crypto.randomUUID(),
): T {
  const sides = transferSides(workspace);
  const payer = sides.out.get(lightningTransferSideKey(from));
  const payee = sides.in.get(lightningTransferSideKey(to));
  if (!payer || !payee)
    throw new Error('A transfer goes from a payment or withdrawal to a receipt or deposit.');
  if (!distinctAccounts(payer, payee))
    throw new Error('A transfer between own accounts needs two accounts.');
  const key = lightningTransferPairKey(from, to);
  const busy = new Set(
    lightningTransferState(workspace)
      .confirmed.filter((transfer) => transfer.key !== key)
      .flatMap((transfer) => [transfer.from.side, transfer.to.side])
      .map(lightningTransferSideKey),
  );
  if (busy.has(lightningTransferSideKey(from)) || busy.has(lightningTransferSideKey(to)))
    throw new Error('One of these already belongs to another transfer between your accounts.');
  // A confirmed decision whose other side is gone shares a side with this one: the new decision
  // replaces it, as saved data keeps one confirmed transfer per side.
  const mine = new Set([lightningTransferSideKey(from), lightningTransferSideKey(to)]);
  return withTransfers(workspace, [
    ...withoutPair(workspace, key).filter(
      (transfer) =>
        transfer.status !== 'confirmed' ||
        (!mine.has(lightningTransferSideKey(transfer.from)) &&
          !mine.has(lightningTransferSideKey(transfer.to))),
    ),
    { id: createId(), from: payer.side, to: payee.side, basis, status: 'confirmed' },
  ]);
}

/**
 * "Not mine": the two sides are not one transfer. For a derived hash match pass
 * `payment-hash`. Replaces an earlier decision about the same pair, so a confirmed transfer
 * becomes rejected. One undoable edit.
 */
export function rejectLightningTransfer<T extends EditableWorkspace>(
  workspace: T,
  from: LightningTransferSide,
  to: LightningTransferSide,
  basis: LightningTransferBasis,
  createId: () => string = () => crypto.randomUUID(),
): T {
  const sides = transferSides(workspace);
  const payer = sides.out.get(lightningTransferSideKey(from));
  const payee = sides.in.get(lightningTransferSideKey(to));
  if (!payer || !payee || !distinctAccounts(payer, payee))
    throw new Error('These two are not a transfer between your accounts.');
  return withTransfers(workspace, [
    ...withoutPair(workspace, lightningTransferPairKey(from, to)),
    { id: createId(), from: payer.side, to: payee.side, basis, status: 'rejected' },
  ]);
}

/** Drop a stored decision: a rejected hash match is in force again, a rejected amount-and-time
 * match is suggested again, a confirmed transfer is undone. */
export function forgetLightningTransfer<T extends EditableWorkspace>(
  workspace: T,
  transferId: string,
): T {
  const transfers = workspace.lightning?.transfers ?? [];
  if (!transfers.some((transfer) => transfer.id === transferId)) return workspace;
  return withTransfers(
    workspace,
    transfers.filter((transfer) => transfer.id !== transferId),
  );
}
