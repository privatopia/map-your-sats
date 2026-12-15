import type { BridgeLink } from '../Annotations/bridges';
import type { Counterparty } from '../Counterparties/counterpartyRecords';
import {
  isTradeTransferSide,
  lightningEntryKey,
  type LightningEntry,
  type LightningEntryRef,
  type LightningRecords,
  type LightningTransferBasis,
  type LightningTransferSide,
} from '../Lightning/lightningRecords';
import {
  ignoredLightningEntries,
  isSmallLightningEntry,
  lightningEntryEurCents,
  smallPaymentRule,
  smallReceiptGuard,
  summarizeSmallPayments,
  type SmallPaymentRule,
  type SmallPaymentSummary,
  type SmallReceiptGuard,
} from '../Lightning/smallPayments';
import type { PriceCache } from '../Trades/prices/priceCache';
import type { TradeRecords } from '../Trades/tradeRecords';
import { confirmedLightningTransfers } from '../Lightning/transfers';

/**
 * What Lightning ledgers add to provenance (plan sections 3, 5 and 6), as a plan of events
 * between own accounts. Pure: it derives no profiles; `bridgeProvenance.ts` resolves them.
 *
 * - **Transfer between own accounts.** A confirmed transfer, or a payment-hash pair the user
 *   did not reject: from the receipt's time on, the receiving account's pool inherits what the
 *   paying account held then (its own source and tags, its deposits, what reached it before).
 * - **Explained receipt.** A receipt whose sender the user named is a source of the account,
 *   like an inflow with that sender. A sender that is itself an own account is a transfer.
 * - **Explained payment.** A payment with a recipient reaches that recipient; one to an own
 *   account is a transfer into it.
 * - **Link sides.** A Lightning payment on a link's outgoing side carries the account's pool
 *   into the link; a Lightning receipt on its returning side brings the link's provenance into
 *   the account, unless the link does not inherit.
 * - **Small payments.** Unanswered receipts and payments under the threshold add nothing; when
 *   ignored receipts pass the guard share, the account carries "small unclassified receipts".
 *
 * Without ledgers, transfers, explanations and Lightning link sides the plan is empty and
 * provenance is exactly what it was before.
 */

export type LightningPoolWorkspace = {
  lightning?: LightningRecords;
  counterparties?: { definitions: readonly Counterparty[] };
  annotations: { bridges?: readonly BridgeLink[] };
  /** Exchange trades with a payment hash can be transfer sides (`Lightning/transfers.ts`). */
  trades?: TradeRecords;
  view?: { prices?: PriceCache };
};

const sideKey = (side: LightningTransferSide) =>
  isTradeTransferSide(side) ? `trade|${side.tradeId}` : `entry|${lightningEntryKey(side)}`;

/** Where value enters an own account's pool, and where it comes from. */
export type LightningEventSource =
  /** The pool of another own account just before this event (a transfer). */
  | { kind: 'account'; counterpartyId: string }
  /** A named sender of a receipt. */
  | { kind: 'party'; counterpartyId: string }
  /** A link whose returning side is this receipt. */
  | { kind: 'link'; bridgeId: string };

export type LightningEventRole =
  | 'transfer-in'
  | 'transfer-out'
  | 'explained-receipt'
  | 'explained-payment'
  | 'linked-receipt'
  | 'linked-payment';

/**
 * One event of the plan, in global order (time, then key). `into` events add a member to the
 * account's pool; `out` events only read the pool just before them (a payment, a linked
 * payment, the paying side of a transfer).
 */
export interface LightningEvent {
  index: number;
  key: string;
  /** Milliseconds since the epoch. */
  time: number;
  /** The own account whose pool the event adds to (`into`) or reads (`out`). */
  account: string;
  direction: 'into' | 'out';
  role: LightningEventRole;
  /** `into` only. */
  source?: LightningEventSource;
  /** The ledger entry, when the event is one. */
  entry?: LightningEntryRef;
  /** `out` explained payments: the counterparties reached. */
  recipientIds?: readonly string[];
  /** `out` to an own account (an explained payment or a transfer): the account paid. */
  ownAccountId?: string;
  /** Links: the link. */
  bridgeId?: string;
  /** Transfers: the stored transfer, absent when derived. */
  transferId?: string;
  transferBasis?: LightningTransferBasis;
  /** Amount in sats (msat rounded), fee excluded; absent for a trade side without one. */
  sats?: number;
}

export interface LightningTransferEdge {
  transferId?: string;
  basis: LightningTransferBasis;
  derived: boolean;
  from: LightningTransferSide;
  to: LightningTransferSide;
  fromAccountId: string;
  toAccountId: string;
  /** The receipt's time (or the trade's), in ms. */
  time: number;
  sats?: number;
}

export interface LightningPoolPlan {
  /** Every event, sorted; `events[i].index === i`. */
  events: readonly LightningEvent[];
  /** `into` event indexes per account, ascending. */
  members: ReadonlyMap<string, readonly number[]>;
  /** Out events (linked payments) per link, ascending. */
  linkedPayments: ReadonlyMap<string, readonly number[]>;
  /** Links with a Lightning receipt among their inflows, by ID. */
  links: ReadonlyMap<string, BridgeLink>;
  /** Accounts whose small receipts can pass the guard. */
  guards: ReadonlyMap<string, SmallReceiptGuard>;
  /** Ignored entries per account. */
  smallPayments: ReadonlyMap<string, SmallPaymentSummary>;
  /** Transfers between own accounts that provenance follows, in time order. */
  transfers: readonly LightningTransferEdge[];
  /** Entries provenance answers already, by `lightningEntryKey`: transfer and link sides and
   * explained entries. */
  answered: ReadonlySet<string>;
  /** Ignored small entries, by `lightningEntryKey`. */
  ignored: ReadonlySet<string>;
}

export const EMPTY_LIGHTNING_PLAN: LightningPoolPlan = Object.freeze({
  events: [],
  members: new Map(),
  linkedPayments: new Map(),
  links: new Map(),
  guards: new Map(),
  smallPayments: new Map(),
  transfers: [],
  answered: new Set<string>(),
  ignored: new Set<string>(),
});

/** Whether the plan changes anything in provenance. */
export const lightningPlanActive = (plan: LightningPoolPlan) =>
  plan.events.length > 0 || plan.guards.size > 0;

const msatToSats = (msat: number) => Math.sign(msat) * Math.round(Math.abs(msat) / 1000);

/** Builds the plan. Cheap when the workspace has no Lightning records. */
export function planLightningPools(
  workspace: LightningPoolWorkspace,
  rule: SmallPaymentRule = smallPaymentRule(workspace),
): LightningPoolPlan {
  const records = workspace.lightning;
  const bridges = workspace.annotations.bridges ?? [];
  const entryLinks = bridges.filter(
    (bridge) => bridge.outflowEntries?.length || bridge.inflowEntries?.length,
  );
  if (!records?.ledgers.length && !entryLinks.length) return EMPTY_LIGHTNING_PLAN;
  const own = new Set(
    (workspace.counterparties?.definitions ?? [])
      .filter((party) => party.rampKind === 'own-account')
      .map((party) => party.id),
  );
  const entries = new Map<
    string,
    { ref: LightningEntryRef; entry: LightningEntry; time: number }
  >();
  for (const ledger of records?.ledgers ?? [])
    for (const entry of ledger.entries) {
      const time = Date.parse(entry.time);
      if (!Number.isFinite(time)) continue;
      const ref = { counterpartyId: ledger.counterpartyId, entryId: entry.id };
      entries.set(lightningEntryKey(ref), { ref, entry, time });
    }
  type Draft = Omit<LightningEvent, 'index'>;
  const drafts: Draft[] = [];
  const answered = new Set<string>();
  const transfers: LightningTransferEdge[] = [];
  // Transfers in force (`Lightning/transfers.ts`): derived payment-hash pairs nobody rejected
  // and confirmed decisions.
  for (const match of records ? confirmedLightningTransfers(workspace) : []) {
    const transfer = {
      from: match.from.side,
      to: match.to.side,
      basis: match.basis,
      derived: match.transferId === undefined,
      ...(match.transferId ? { id: match.transferId } : {}),
    };
    for (const side of [transfer.from, transfer.to])
      if (!isTradeTransferSide(side)) answered.add(lightningEntryKey(side));
    const fromAccount = match.from.counterpartyId;
    const toAccount = match.to.counterpartyId;
    if (!fromAccount || !toAccount || fromAccount === toAccount) continue;
    if (!own.has(fromAccount) || !own.has(toAccount)) continue;
    const from = { account: fromAccount, sats: match.from.sats };
    const to = {
      account: toAccount,
      time: Math.max(match.from.time, match.to.time),
      sats: match.to.sats,
    };
    const key = `transfer:${sideKey(transfer.from)}>${sideKey(transfer.to)}`;
    const time = to.time;
    const sats = to.sats ?? from.sats;
    const common = {
      ...(transfer.id ? { transferId: transfer.id } : {}),
      transferBasis: transfer.basis,
      ...(sats !== undefined ? { sats } : {}),
    };
    // The paying side reads the pool at the receipt's time too, so both sides sit at one place
    // in the order and a transfer never inherits itself.
    drafts.push({
      key: `${key}|out`,
      time,
      account: from.account,
      direction: 'out',
      role: 'transfer-out',
      ownAccountId: to.account,
      ...(isTradeTransferSide(transfer.from) ? {} : { entry: transfer.from }),
      ...common,
    });
    drafts.push({
      key,
      time,
      account: to.account,
      direction: 'into',
      role: 'transfer-in',
      source: { kind: 'account', counterpartyId: from.account },
      ...(isTradeTransferSide(transfer.to) ? {} : { entry: transfer.to }),
      ...common,
    });
    transfers.push({
      ...(transfer.id ? { transferId: transfer.id } : {}),
      basis: transfer.basis,
      derived: transfer.derived,
      from: transfer.from,
      to: transfer.to,
      fromAccountId: from.account,
      toAccountId: to.account,
      time,
      ...(sats !== undefined ? { sats } : {}),
    });
  }

  const links = new Map<string, BridgeLink>();
  for (const bridge of entryLinks) {
    for (const ref of bridge.outflowEntries ?? []) {
      const key = lightningEntryKey(ref);
      answered.add(key);
      const found = entries.get(key);
      if (!found || found.entry.msat >= 0 || !own.has(ref.counterpartyId)) continue;
      drafts.push({
        key: `link:${bridge.id}|out|${key}`,
        time: found.time,
        account: ref.counterpartyId,
        direction: 'out',
        role: 'linked-payment',
        entry: ref,
        bridgeId: bridge.id,
        sats: Math.abs(msatToSats(found.entry.msat)),
      });
    }
    for (const ref of bridge.inflowEntries ?? []) {
      const key = lightningEntryKey(ref);
      // A link that does not inherit leaves its receipts fresh: they ask like any other.
      if (bridge.inherit === false) continue;
      answered.add(key);
      const found = entries.get(key);
      if (!found || found.entry.msat <= 0 || !own.has(ref.counterpartyId)) continue;
      links.set(bridge.id, bridge);
      drafts.push({
        key: `link:${bridge.id}|into|${key}`,
        time: found.time,
        account: ref.counterpartyId,
        direction: 'into',
        role: 'linked-receipt',
        source: { kind: 'link', bridgeId: bridge.id },
        entry: ref,
        bridgeId: bridge.id,
        sats: msatToSats(found.entry.msat),
      });
    }
  }

  for (const answer of records?.explanations ?? []) {
    const key = lightningEntryKey(answer);
    const found = entries.get(key);
    if (!found || answered.has(key)) continue;
    // Every answer takes the entry off the worklist; only own accounts' entries move value.
    answered.add(key);
    if (!own.has(answer.counterpartyId)) continue;
    const ref = { counterpartyId: answer.counterpartyId, entryId: answer.entryId };
    const account = answer.counterpartyId;
    const sats = Math.abs(msatToSats(found.entry.msat));
    if (answer.senderId !== undefined && found.entry.msat > 0) {
      if (answer.senderId === account) continue;
      drafts.push({
        key: `explained:${key}`,
        time: found.time,
        account,
        direction: 'into',
        role: own.has(answer.senderId) ? 'transfer-in' : 'explained-receipt',
        source: own.has(answer.senderId)
          ? { kind: 'account', counterpartyId: answer.senderId }
          : { kind: 'party', counterpartyId: answer.senderId },
        entry: ref,
        sats,
      });
      continue;
    }
    if (found.entry.msat >= 0) continue;
    const recipient = answer.recipientId;
    if (recipient !== undefined && own.has(recipient)) {
      if (recipient === account) continue;
      drafts.push({
        key: `explained:${key}|out`,
        time: found.time,
        account,
        direction: 'out',
        role: 'transfer-out',
        ownAccountId: recipient,
        entry: ref,
        sats,
      });
      drafts.push({
        key: `explained:${key}`,
        time: found.time,
        account: recipient,
        direction: 'into',
        role: 'transfer-in',
        source: { kind: 'account', counterpartyId: account },
        // The entry is the payment; its `out` event names it.
        sats,
      });
    } else if (recipient !== undefined)
      drafts.push({
        key: `explained:${key}|out`,
        time: found.time,
        account,
        direction: 'out',
        role: 'explained-payment',
        recipientIds: [recipient],
        entry: ref,
        sats,
      });
  }

  // Order: time, then out before into (a payment reads the pool before a receipt of the same
  // moment adds to it), then key.
  drafts.sort(
    (a, b) =>
      a.time - b.time ||
      Number(a.direction === 'into') - Number(b.direction === 'into') ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  const events: LightningEvent[] = drafts.map((draft, index) => ({ ...draft, index }));
  const members = new Map<string, number[]>();
  const linkedPayments = new Map<string, number[]>();
  for (const event of events) {
    if (event.direction === 'into') {
      const list = members.get(event.account);
      if (list) list.push(event.index);
      else members.set(event.account, [event.index]);
    } else if (event.role === 'linked-payment') {
      const list = linkedPayments.get(event.bridgeId!);
      if (list) list.push(event.index);
      else linkedPayments.set(event.bridgeId!, [event.index]);
    }
  }

  const ignored = ignoredLightningEntries(records, rule, answered);
  const guards = new Map<string, SmallReceiptGuard>();
  const smallPayments = new Map<string, SmallPaymentSummary>();
  if (ignored.size)
    for (const ledger of records?.ledgers ?? []) {
      if (!own.has(ledger.counterpartyId)) continue;
      const isIgnored = (entry: LightningEntry) =>
        ignored.has(
          lightningEntryKey({ counterpartyId: ledger.counterpartyId, entryId: entry.id }),
        );
      const summary = summarizeSmallPayments(ledger, isIgnored);
      if (!summary.count) continue;
      smallPayments.set(ledger.counterpartyId, summary);
      const guard = smallReceiptGuard(ledger.entries, isIgnored);
      if (guard?.states.some(Boolean)) guards.set(ledger.counterpartyId, guard);
    }

  return {
    events,
    members,
    linkedPayments,
    links,
    guards,
    smallPayments,
    transfers: transfers.sort((a, b) => a.time - b.time),
    answered,
    ignored,
  };
}

// ---- Worklist of Lightning entries to explain -----------------------------------------------

export interface LightningEntryToExplain extends LightningEntryRef {
  /** A receipt asks "from whom", a payment "own account, someone else or leave". */
  direction: 'receipt' | 'payment';
  /** Amount in sats, fee excluded, positive. */
  sats: number;
  feeSats: number;
  /** Milliseconds since the epoch. */
  time: number;
  /** EUR cents at the price of its time, when a price is known. */
  eurCents?: number;
  paymentHash?: string;
  note?: string;
}

export interface LightningExplainWorklist {
  /** Open questions per account, in time order. */
  entries: ReadonlyMap<string, readonly LightningEntryToExplain[]>;
  /** Ignored small entries per account; none when the threshold is off. */
  smallPayments: ReadonlyMap<string, SmallPaymentSummary>;
  /** The threshold in force (EUR, 0 = off). */
  thresholdEur: number;
  /** The threshold is on but no EUR prices are loaded, so nothing is small. */
  missingPrices: boolean;
}

/**
 * "Lightning payments to explain" per account: receipts and payments that are not small, not
 * a side of a transfer between own accounts or of a link, and not answered. Raising the
 * threshold hides open questions; lowering it brings them back; answers stay.
 */
export function lightningEntriesToExplain(
  workspace: LightningPoolWorkspace,
  plan: LightningPoolPlan = planLightningPools(workspace),
): LightningExplainWorklist {
  const rule = smallPaymentRule(workspace);
  const result = new Map<string, LightningEntryToExplain[]>();
  for (const ledger of workspace.lightning?.ledgers ?? []) {
    const list: LightningEntryToExplain[] = [];
    for (const entry of ledger.entries) {
      if ((entry.kind !== 'receipt' && entry.kind !== 'payment') || !entry.msat) continue;
      const ref = { counterpartyId: ledger.counterpartyId, entryId: entry.id };
      const key = lightningEntryKey(ref);
      if (plan.answered.has(key) || plan.ignored.has(key)) continue;
      if (isSmallLightningEntry(entry, rule)) continue;
      const time = Date.parse(entry.time);
      const exact = lightningEntryEurCents(entry, rule.series);
      const cents = exact === undefined ? undefined : Math.round(exact);
      list.push({
        ...ref,
        direction: entry.msat > 0 ? 'receipt' : 'payment',
        sats: Math.abs(msatToSats(entry.msat)),
        feeSats: msatToSats(entry.feeMsat),
        time,
        ...(cents !== undefined ? { eurCents: cents } : {}),
        ...(entry.paymentHash ? { paymentHash: entry.paymentHash } : {}),
        ...(entry.note ? { note: entry.note } : {}),
      });
    }
    if (list.length)
      result.set(
        ledger.counterpartyId,
        list.sort((a, b) => a.time - b.time || a.entryId.localeCompare(b.entryId)),
      );
  }
  return {
    entries: result,
    smallPayments: plan.smallPayments,
    thresholdEur: rule.thresholdEur,
    missingPrices: rule.thresholdEur > 0 && !rule.series,
  };
}
