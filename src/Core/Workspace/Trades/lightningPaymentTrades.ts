import { confirmedLightningTransfers } from '../Lightning/transfers';
import {
  isTradeTransferSide,
  lightningEntryKey,
  smallPaymentThresholdEur,
  type LightningEntry,
  type LightningEntryRef,
} from '../Lightning/lightningRecords';
import type { Workspace } from '../workspace';
import { underSmallPaymentThreshold } from '../Lightning/smallPayments';
import { germanDate } from './lots';
import { LIGHTNING_PAYMENT_SOURCE, withTradeRecords, type Trade } from './tradeRecords';
import { lightningPaymentAnswer, lightningPaymentSats } from './taxSources';

/**
 * Lightning payments and German FIFO (decision T4, 15 Dec 2026). A payment the user explained
 * as sent to someone else is a disposal at market price: it is suggested as a sale with the
 * source `lightning-payment`, and only the user's confirmation records it, linked to its
 * ledger entry, as a Liquid swap is. Payments ignored under the small-payment threshold and
 * payments not answered stay outside FIFO; the year's method block names them in one line
 * (`lightningPaymentsOutsideFifo`). Nothing here is stored except by the confirming edit.
 */

/** Market price per BTC in EUR at a moment (the ledger's `PriceAt`); unknown is undefined. */
export type MarketPriceAt = (date: Date) => number | undefined;

export type LightningTaxWorkspace = Pick<Workspace, 'trades' | 'lightning'> & {
  annotations?: Pick<Workspace['annotations'], 'bridges'>;
  counterparties?: Pick<NonNullable<Workspace['counterparties']>, 'definitions'>;
};

/** Whether an entry is a payment between own accounts. Default: the paying ledger side of a
 * transfer in force (`confirmedLightningTransfers`), the same set provenance moves: a payment
 * hash that arrives in another own ledger or an exchange deposit unless the user rejected it,
 * and a confirmed stored transfer whose two sides are present. */
export type IsOwnLightningTransfer = (ref: LightningEntryRef) => boolean;

const keyOf = (ref: LightningEntryRef) =>
  lightningEntryKey({ counterpartyId: ref.counterpartyId.toLowerCase(), entryId: ref.entryId });

const isPayment = (entry: LightningEntry) => entry.kind === 'payment' && entry.msat < 0;

export function defaultOwnLightningTransfers(
  workspace: LightningTaxWorkspace,
): IsOwnLightningTransfer {
  const own = new Set(
    confirmedLightningTransfers(workspace).flatMap(({ from }) =>
      isTradeTransferSide(from.side) ? [] : [keyOf(from.side)],
    ),
  );
  return (ref) => own.has(keyOf(ref));
}

function explanationsByEntry(workspace: LightningTaxWorkspace) {
  return new Map(
    (workspace.lightning?.explanations ?? []).map((explanation) => [
      keyOf(explanation),
      explanation,
    ]),
  );
}

/** Ledger entries a round-trip link names as an outgoing side: their tax follows the link. */
function bridgedPayments(workspace: LightningTaxWorkspace): Set<string> {
  return new Set(
    (workspace.annotations?.bridges ?? []).flatMap((bridge) =>
      (bridge.outflowEntries ?? []).map(keyOf),
    ),
  );
}

function tradesByEntry(workspace: LightningTaxWorkspace): Map<string, Trade> {
  const trades = new Map<string, Trade>();
  for (const trade of workspace.trades?.entries ?? [])
    if (trade.lightningEntry) trades.set(keyOf(trade.lightningEntry), trade);
  return trades;
}

/** A Lightning payment the user explained as sent to someone else. */
export interface LightningPaymentRecord {
  ref: LightningEntryRef;
  /** The entry's time: the sale's date. */
  occurredAt: string;
  /** Paid out including the routing fee, in sats: the BTC the sale disposes of. */
  sats: number;
  note?: string;
  /** The sale that records it, if the user confirmed one. */
  tradeId?: string;
  /** A sale the user confirmed earlier that lost its source when the answer changed or the
   * entry left; confirming links it again. */
  unlinkedTradeId?: string;
}

export interface LightningPaymentSuggestions {
  /** Payments to someone else not recorded yet: each one suggested sale at market price. */
  sales: LightningPaymentRecord[];
  /** Payments whose earlier sale waits to be linked again. */
  relinks: LightningPaymentRecord[];
}

/**
 * Every Lightning payment the user explained as sent to someone else, in time order. Payments
 * between own accounts and payments a round-trip link names are left out: they are no
 * disposal of their own. A payment that rounds to 0 sats is left out too.
 */
export function lightningPaymentRecords(
  workspace: LightningTaxWorkspace,
  isOwnTransfer?: IsOwnLightningTransfer,
): LightningPaymentRecord[] {
  const explanations = explanationsByEntry(workspace);
  if (!explanations.size) return [];
  const own = isOwnTransfer ?? defaultOwnLightningTransfers(workspace);
  const bridged = bridgedPayments(workspace);
  const trades = tradesByEntry(workspace);
  const matched = new Set(workspace.trades?.fiatPayments?.map((payment) => payment.tradeId));
  const records: LightningPaymentRecord[] = [];
  for (const ledger of workspace.lightning?.ledgers ?? [])
    for (const entry of ledger.entries) {
      if (!isPayment(entry)) continue;
      const ref = { counterpartyId: ledger.counterpartyId, entryId: entry.id };
      const key = keyOf(ref);
      if (
        lightningPaymentAnswer(explanations.get(key), workspace.counterparties?.definitions) !==
        'someone-else'
      )
        continue;
      if (bridged.has(key) || own(ref)) continue;
      const sats = lightningPaymentSats(entry);
      if (!sats) continue;
      const trade = trades.get(key);
      // A trade on the entry without a source that is no sale leaves nothing to suggest.
      if (
        trade &&
        !trade.source &&
        (trade.kind !== 'sell' ||
          matched.has(trade.id) ||
          trade.sats !== sats ||
          (trade.occurredAt && Date.parse(trade.occurredAt) !== Date.parse(entry.time)))
      )
        continue;
      records.push({
        ref,
        occurredAt: entry.time,
        sats,
        ...(entry.note && { note: entry.note }),
        ...(trade?.source && { tradeId: trade.id }),
        ...(trade && !trade.source && { unlinkedTradeId: trade.id }),
      });
    }
  return records.sort(
    (a, b) =>
      Date.parse(a.occurredAt) - Date.parse(b.occurredAt) ||
      keyOf(a.ref).localeCompare(keyOf(b.ref)),
  );
}

/** Suggested sales for payments to someone else that no trade records yet, and payments whose
 * earlier sale waits to be linked again. A payment is in at most one list. */
export function lightningPaymentSuggestions(
  workspace: LightningTaxWorkspace,
  isOwnTransfer?: IsOwnLightningTransfer,
): LightningPaymentSuggestions {
  const open = lightningPaymentRecords(workspace, isOwnTransfer).filter((r) => !r.tradeId);
  return {
    sales: open.filter((record) => !record.unlinkedTradeId),
    relinks: open.filter((record) => record.unlinkedTradeId),
  };
}

/**
 * Record the suggested sale of a Lightning payment to someone else, as the user confirmed it:
 * kind `sell`, the sats the payment took including its routing fee (so the fee is part of the
 * disposal, as for a Liquid swap), the entry's time, linked by `lightningEntry`, source
 * `lightning-payment`. It carries no EUR value, so the ledger asks for one and German FIFO
 * values it at the market price until the user answers. An earlier sale of the payment that
 * lost its source is linked again instead (`id` is then unused). One undoable edit; throws
 * when the payment is not explained as sent to someone else or already has a sale.
 */
export function confirmLightningPaymentSale<T extends LightningTaxWorkspace>(
  workspace: T,
  ref: LightningEntryRef,
  id: string = crypto.randomUUID(),
  isOwnTransfer?: IsOwnLightningTransfer,
): T {
  const record = lightningPaymentRecords(workspace, isOwnTransfer).find(
    (entry) => keyOf(entry.ref) === keyOf(ref),
  );
  if (!record) throw new Error('This Lightning payment is not marked as sent to someone else.');
  if (record.tradeId) throw new Error('This Lightning payment is already recorded as a sale.');
  const records = workspace.trades ?? { entries: [] };
  if (record.unlinkedTradeId) {
    const entries = records.entries.map((trade) => {
      if (trade.id !== record.unlinkedTradeId) return trade;
      const { bridgeId: _bridge, taxEvidence: _previous, ...sale } = trade;
      return { ...sale, source: LIGHTNING_PAYMENT_SOURCE };
    });
    return withTradeRecords(workspace, { ...records, entries });
  }
  const trade: Trade = {
    id,
    kind: 'sell',
    sats: record.sats,
    occurredAt: record.occurredAt,
    lightningEntry: {
      counterpartyId: record.ref.counterpartyId.toLowerCase(),
      entryId: record.ref.entryId,
    },
    source: LIGHTNING_PAYMENT_SOURCE,
  };
  return withTradeRecords(workspace, { ...records, entries: [...records.entries, trade] });
}

// ---- T4: the method line ------------------------------------------------------------------

/** Lightning payments of one tax year that German FIFO leaves out, for the method block. */
export interface LightningPaymentsOutsideFifo {
  /** The year by German calendar day (Europe/Berlin). */
  year: number;
  /** Payments left out, and what they took from the accounts including routing fees. */
  count: number;
  sats: number;
  /** Their value at the market price of each payment's time, in EUR with cents, over the
   * payments that have a price; `unpriced` counts the others. */
  eur: number;
  unpriced: number;
  /** Payments under the threshold and not answered: ignored. */
  ignored: number;
  /** Payments at or over the threshold, or without a price, that the user has not answered. */
  unanswered: number;
  /** Payments the user explained as sent to someone else whose sale is not confirmed yet. */
  unconfirmed: number;
  /** The "ignore Lightning payments under" threshold in EUR used; 0 is off. */
  thresholdEur: number;
}

/** Whether a payment of `sats` at `time` is under the threshold: its EUR value at the market
 * price of its time. A payment without a price is never small, and threshold 0 is off. The rule
 * itself is `underSmallPaymentThreshold` (`Lightning/smallPayments.ts`), shared with provenance
 * and the worklist. */
export function isUnderLightningThreshold(
  sats: number,
  time: string,
  thresholdEur: number,
  priceAt: MarketPriceAt | undefined,
): boolean {
  if (thresholdEur <= 0) return false;
  const price = priceAt?.(new Date(time));
  return underSmallPaymentThreshold(
    sats * 1000,
    price === undefined ? undefined : price * 100,
    thresholdEur,
  );
}

/**
 * Per tax year, the Lightning payments German FIFO leaves out (decision T4): payments that are
 * neither between own accounts, nor still the user's by their answer, nor part of a round-trip
 * link, nor recorded by a trade that counts for tax. They are split into ignored (under the
 * threshold, not answered), unanswered, and explained as sent to someone else but not
 * confirmed. The threshold test uses the payment's amount without its routing fee, as the
 * worklist does; the totals include the fee. Years without such payments are absent; without
 * Lightning ledgers the map is empty.
 */
export function lightningPaymentsOutsideFifo(
  workspace: LightningTaxWorkspace,
  priceAt?: MarketPriceAt,
  isOwnTransfer: IsOwnLightningTransfer = defaultOwnLightningTransfers(workspace),
): Map<number, LightningPaymentsOutsideFifo> {
  const years = new Map<number, LightningPaymentsOutsideFifo & { cents: number }>();
  const ledgers = workspace.lightning?.ledgers ?? [];
  if (!ledgers.length) return new Map();
  const thresholdEur = smallPaymentThresholdEur(workspace.lightning);
  const explanations = explanationsByEntry(workspace);
  const bridged = bridgedPayments(workspace);
  const trades = tradesByEntry(workspace);
  for (const ledger of ledgers)
    for (const entry of ledger.entries) {
      if (!isPayment(entry)) continue;
      const ref = { counterpartyId: ledger.counterpartyId, entryId: entry.id };
      const key = keyOf(ref);
      if (bridged.has(key) || isOwnTransfer(ref)) continue;
      if (trades.get(key)?.source) continue;
      const answer = lightningPaymentAnswer(
        explanations.get(key),
        workspace.counterparties?.definitions,
      );
      if (answer === 'own') continue;
      const year = Number(germanDate(entry.time).slice(0, 4));
      let summary = years.get(year);
      if (!summary) {
        summary = {
          year,
          count: 0,
          sats: 0,
          eur: 0,
          cents: 0,
          unpriced: 0,
          ignored: 0,
          unanswered: 0,
          unconfirmed: 0,
          thresholdEur,
        };
        years.set(year, summary);
      }
      const sats = lightningPaymentSats(entry);
      summary.count++;
      summary.sats += sats;
      const price = priceAt?.(new Date(entry.time));
      if (price !== undefined && price > 0) summary.cents += Math.round((price * sats) / 1e6);
      else summary.unpriced++;
      if (answer === 'someone-else') summary.unconfirmed++;
      else if (isUnderLightningThreshold(-entry.msat / 1000, entry.time, thresholdEur, priceAt))
        summary.ignored++;
      else summary.unanswered++;
    }
  return new Map(
    [...years].map(([year, { cents, ...summary }]) => [year, { ...summary, eur: cents / 100 }]),
  );
}
