/**
 * German FIFO over one pool for all bitcoin.
 *
 * Only a recorded change of ownership counts: imported buys, sells and BTC credits, purchases
 * the user entered to answer a "sold more than bought" question (`source: 'manual'`), and the
 * fees of those trades, a fee (BTC or fiat) also when booked separately but tied to the trade
 * by account and recorded time or by reference; it then counts exactly as if booked on the
 * trade, at the trade's moment and directly after it. Any other trade entered by hand stays in
 * the ledger but not in the pool; it is reported as a note (`entered-by-hand`), and so is a fee
 * booking tied to it (`entered-by-hand-fee`): fees are tied over the whole ledger first, so a
 * fee of an excluded trade never moves to another trade.
 * Deposits, withdrawals and on-chain transfers move bitcoin between the user's own places and
 * are no disposals. The BTC network fee of a withdrawal (on the withdrawal or as a separate
 * fee booking for it, such as a Bitcoin.de network fee) leaves the pool as a non-taxable
 * outflow: it uses the oldest lots without proceeds and without a §23 disposal (`fees`). A
 * fee booking tied to no trade and no withdrawal is left out and reported as a note. A
 * withdrawal the user marked as sent to someone else is a disposal at the market price.
 *
 * A booking without a EUR value is valued at the market price of its day until the user
 * answers (`eurValueQuestions`); such bookings are listed in `marketPriced`. Other gaps are
 * resolved conservatively and reported as notes: sats sold beyond the recorded purchases
 * cost 0 and count as held within one year.
 *
 * Pure: amounts are sats and EUR; nothing is read from the workspace.
 */

import type { FifoReview } from './germanFifo';
import type { LedgerRow, PriceAt } from './ledger';
import { LIQUID_SWAP_SOURCE } from './liquidSwapTrades';
import { isLinkedTaxSource } from './taxSources';
import {
  eurCents,
  germanDate,
  heldOverOneYear,
  shareOfCents,
  type DisposalSlice,
  type LotDisposal,
  type LotResult,
  type OpenLot,
  type ReadonlyLotDisposal,
} from './lots';
import { isBtcCredit, type TradeKind } from './tradeKinds';
import type { FiatAmountSource } from './tradeRecords';
import { MAX_FIAT_AMOUNT, type FiatCurrency } from '../Annotations/fiat';

export const ALL_POOL = 'all';

export type PooledFifoNote = {
  /** `unlinked-fee`: a separate fee booking tied to no buy, sale or credit, left out.
   * `credit-fee`: a fiat fee on a BTC credit or tied to one; the credit's cost is its EUR value
   * at receipt, so the fee is left out. `entered-by-hand`: a buy, sale or BTC credit entered by
   * hand (`countsForTax`), left out. `entered-by-hand-fee`: a fee booking tied to such a trade,
   * left out with it. */
  kind:
    | 'uncovered-sale'
    | 'missing-eur'
    | 'missing-date-or-amount'
    | 'unlinked-fee'
    | 'credit-fee'
    | 'entered-by-hand'
    | 'entered-by-hand-fee';
  id: string;
  at?: string;
  sats?: number;
  /** A fee booking charged in fiat: its amount and currency. */
  fiat?: { amount: number; currency: FiatCurrency };
};

/** BTC that left the pool without a disposal: a withdrawal's network fee. It uses the oldest
 * lots like a disposal, but has no proceeds and no gain. */
export interface PooledFifoOutflow {
  /** `<withdrawal ID>:fee`, or `<fee booking ID>:fee` for a separate network fee booking. */
  eventId: string;
  at: string;
  sats: number;
  /** Cost of the lots it used; absent when one of them has an unknown cost. */
  cost?: number;
  slices: DisposalSlice[];
  /** Sats beyond the recorded purchases: no lot was left to use. */
  uncoveredSats: number;
}

export interface PooledFifoResult extends LotResult {
  /** Bookings left out: a dated one keeps its year and later ones incomplete, an undated one
   * every year. */
  review: FifoReview[];
  /** Relevant rows left out because their date or BTC amount is missing. */
  skipped: LedgerRow[];
  /** Always empty: on-chain activity without a trade does not enter the pool. */
  unrecorded: ReadonlyMap<string, 'inflow' | 'payment'>;
  notes: PooledFifoNote[];
  /** Buys, sells and BTC credits without a EUR value, valued at the market price of their
   * day until the user confirms or enters a value. */
  marketPriced: string[];
  /** Network fees of withdrawals: non-taxable outflows, in processing order. */
  fees: PooledFifoOutflow[];
}

/** What a pool movement is, in the terms the tax view explains it. */
export type PooledFifoMovementKind =
  | 'buy'
  /** A purchase the user entered to cover a sale (`source: 'manual'`); it counts like an
   * imported one. */
  | 'entered-buy'
  | 'btc-credit'
  | 'sell'
  /** A withdrawal marked as sent to someone else, at the market price. */
  | 'sent'
  /** BTC paid as a trade's fee: on the trade, or as a separate fee booking tied to it. */
  | 'btc-fee'
  /** A withdrawal's BTC network fee: leaves the pool without a disposal. */
  | 'network-fee';

/** Where a movement's EUR value comes from. `recorded`: the import or editor;
 * `market-price`: the price of its moment or day, until answered; `market-price-confirmed`
 * and `entered`: the user's answer; `trade-price`: a BTC fee valued at its trade's price. */
export type PooledFifoEurSource =
  'recorded' | 'market-price' | 'market-price-confirmed' | 'entered' | 'trade-price';

/** A movement the pool processed, as `computePooledFifo` reports it to an observer. */
export interface PooledFifoMovement {
  /** `outflow`: leaves the pool without a disposal (a withdrawal's network fee). */
  kind: 'acquire' | 'dispose' | 'outflow';
  /** The trade ID, or `<trade ID>:fee` for its BTC fee. */
  id: string;
  /** The trade the movement comes from. */
  tradeId: string;
  movement: PooledFifoMovementKind;
  /** The trade's own kind. */
  tradeKind: TradeKind;
  at: string;
  sats: number;
  /** Acquisition cost or disposal proceeds in EUR; `undefined` only when no value exists. */
  value?: number;
  eurSource?: PooledFifoEurSource;
  /** Fees included in `value`, in EUR: the fiat fee and a BTC fee valued at the trade's rate.
   * Absent when unknown or not applicable. */
  feeEur?: number;
  accountId?: string;
  /** For a BTC fee: the buy, sale or credit it belongs to. */
  feeOf?: string;
  /** For a BTC fee: its trade's EUR per BTC. `value` is the fee's share of the whole cents of
   * all the trade's BTC fees, so a fee too small for a cent still shows its rate here. */
  eurPerBtc?: number;
  /** Importer that created the trade; `manual` for an entered purchase. */
  importer?: string;
}

interface Movement extends PooledFifoMovement {
  /** Position in the ledger, then within the row (a trade before its BTC fee). */
  index: number;
}

/** The pool after a movement, without copying it: the lots are the acquisitions in
 * processing order, of which the first `added - open` are used up. Only the oldest open lot
 * can be partly used; `head` gives its remaining sats and cost in cents. */
export interface PooledFifoShape {
  added: number;
  open: number;
  head?: { sats: number; costCents?: number };
}

/** Receives every movement in processing order, with the lot an acquisition added or the
 * disposal a disposal produced, and the pool after it. The effect is the result's own record,
 * typed read-only so an observer cannot change the calculation. */
export type PooledFifoObserver = (
  movement: PooledFifoMovement,
  effect:
    | { readonly lot: Readonly<OpenLot> }
    | { readonly disposal: ReadonlyLotDisposal }
    | { readonly outflow: Readonly<PooledFifoOutflow> },
  pool: PooledFifoShape,
) => void;

interface Lot {
  lotId: string;
  acquiredAt: string;
  /** Sats still open. */
  sats: number;
  /** The acquisition's sats and cost in cents; consumed parts are allocated from these. */
  totalSats: number;
  costCents?: number;
  usedSats: number;
  usedCents: number;
}

const DAY_MS = 86_400_000;

const roundFiat = (value: number | undefined) =>
  value === undefined ? undefined : eurCents(value) / 100;

const isDateOnly = (at: string) => at.length === 10;

const timeOf = (at: string) => Date.parse(isDateOnly(at) ? `${at}T00:00:00Z` : at);

const holdingDays = (from: string, to: string) =>
  (Date.parse(germanDate(to)) - Date.parse(germanDate(from))) / DAY_MS;

/**
 * Order by German civil day. A date-only movement has no time of day: its acquisitions run
 * before the day's timed movements and its disposals after them; a trade's BTC fee runs with
 * its trade, directly after it. A date-only purchase the user entered to cover a sale or fee
 * (`entered-buy`) runs first on its day, so it covers a disposal of that day whatever the
 * order of entry. Timed movements run by time. Ties keep the ledger order.
 */
function chronological(movements: readonly Movement[]): Movement[] {
  const kinds = new Map(movements.map((movement) => [movement.id, movement.kind]));
  const keyed = movements.map((movement) => {
    const dateOnly = isDateOnly(movement.at);
    const kind = (movement.feeOf && kinds.get(movement.feeOf)) || movement.kind;
    const phase = !dateOnly
      ? 1
      : movement.movement === 'entered-buy'
        ? -1
        : kind === 'acquire'
          ? 0
          : 2;
    const time = dateOnly ? 0 : timeOf(movement.at);
    return { movement, day: germanDate(movement.at), phase, time };
  });
  keyed.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      a.phase - b.phase ||
      (a.time === b.time ? 0 : a.time < b.time ? -1 : 1) ||
      a.movement.index - b.movement.index,
  );
  return keyed.map((entry) => entry.movement);
}

/** The market price of a booking: at its moment, or the German day's average for a date. */
function marketRate(at: string, priceAt: PriceAt | undefined): number | undefined {
  if (!priceAt) return undefined;
  if (priceAt.quote) return priceAt.quote(timeOf(at), isDateOnly(at) ? at : undefined)?.price;
  return priceAt(new Date(timeOf(at)));
}

/** EUR rate for a buy or sale: its own EUR price (the EUR amount, or the EUR value answered
 * for another currency, per traded BTC), else the market price that values it meanwhile: one
 * implied by an entered premium, else the price source. */
function eurRate(row: LedgerRow, at: string, priceAt?: PriceAt): number | undefined {
  return eurRateOf(row, at, priceAt).rate;
}

/** `eurRate` with whether the rate is a market price or the trade's own. A BTC fee is valued
 * at this rate (owner decision A1): the trade's own price also when a price series is loaded. */
function eurRateOf(
  row: LedgerRow,
  at: string,
  priceAt?: PriceAt,
): { rate?: number; source: 'market-price' | 'trade-price' } {
  const eurAmount = eurAmountOf(row);
  if (eurAmount !== undefined && row.sats)
    return { rate: (eurAmount * 1e8) / row.sats, source: 'trade-price' };
  if (row.fiatCurrency === 'EUR' && row.marketPrice !== undefined)
    return { rate: row.marketPrice, source: 'market-price' };
  return { rate: marketRate(at, priceAt), source: 'market-price' };
}

/** The source of a EUR value the trade holds: the user's answer, else recorded. */
const answeredSource = (source: FiatAmountSource | undefined): PooledFifoEurSource =>
  source === 'market-price'
    ? 'market-price-confirmed'
    : source === 'entered'
      ? 'entered'
      : 'recorded';

const sumKnown = (...values: (number | undefined)[]) =>
  values.some((value) => value === undefined)
    ? undefined
    : values.reduce<number>((sum, value) => sum + value!, 0);

/** A trade's fiat fee in EUR: charged in EUR, or in the trade's currency at the rate its
 * answered EUR value sets, else the rate of `base`, the provisional EUR value the calculation
 * uses until answered. Undefined when no rate converts it. */
function fiatFeeEur(row: LedgerRow, base: number | undefined): number | undefined {
  if (row.fiatCurrency === 'EUR' && row.feeFiat !== undefined) return row.feeFiat;
  const { feeAmount, feeCurrency } = row.trade;
  if (feeAmount === undefined || !feeCurrency || feeCurrency === 'BTC') return 0;
  if (feeCurrency === 'EUR') return feeAmount;
  const eurValue = row.trade.eurValue ?? base;
  return feeCurrency === row.fiatCurrency && eurValue !== undefined && row.fiatAmount
    ? (feeAmount * eurValue) / row.fiatAmount
    : undefined;
}

const valueOf = (rate: number | undefined, sats: number) =>
  rate === undefined ? undefined : (rate * sats) / 1e8;

/** A BTC credit's answered EUR basis while it still covers `gross`, the credit's sats with
 * every BTC fee withheld from it. A basis answered for another gross amount (a fee booking tied
 * to the credit since) no longer counts: the question returns. A basis saved without its gross
 * (before it was stored) counts only while no fee booking is tied to the credit (`linked`), so
 * it is asked once more where a fee booking may have changed the gross. */
function creditBasisOf(row: LedgerRow, gross: number, linked: boolean): number | undefined {
  const { creditBasisEur, creditBasisSats } = row.trade;
  if (creditBasisSats === undefined) return linked ? undefined : creditBasisEur;
  return creditBasisSats === gross ? creditBasisEur : undefined;
}

/** A buy, sale or BTC credit whose EUR value the user has not given yet. An amount in
 * another currency is no EUR value. `gross` is a credit's gross receipt, `linked` whether a fee
 * booking is tied to it. */
function lacksEurValue(row: LedgerRow, gross: number, linked = false): boolean {
  if (isBtcCredit(row.kind)) return creditBasisOf(row, gross, linked) === undefined;
  return (row.kind === 'buy' || row.kind === 'sell') && eurAmountOf(row) === undefined;
}

/** The EUR amount of a buy or sale: in EUR, or the value answered for another currency. */
const eurAmountOf = (row: LedgerRow) =>
  row.fiatCurrency === 'EUR' ? row.fiatAmount : row.trade.eurValue;

/** A booking without a EUR value: the user confirms the market price or enters an amount. */
export interface EurValueQuestion {
  id: string;
  kind: Extract<TradeKind, 'buy' | 'sell' | 'affiliate-credit' | 'rebate-credit'>;
  at: string;
  /** BTC valued: the trade's amount, or the gross receipt of a credit. */
  sats: number;
  /** Market price per BTC on that day; absent when no price covers it. */
  price?: number;
  /** Market price times amount, in EUR with cents; absent without a price. */
  proposed?: number;
  /** Whether an import created the booking (otherwise the user entered it). */
  imported: boolean;
  /** The amount recorded in another currency, which stays on the trade. */
  recorded?: { amount: number; currency: LedgerRow['fiatCurrency'] };
}

/**
 * Whether a row may enter the tax pool (owner decision F7). A buy, sale or BTC credit counts
 * only when an importer created it, or when it is a purchase the user entered to answer a
 * "sold more than bought" question (`enterCoveringPurchase`, `source: 'manual'`). Any other
 * trade entered by hand stays in the ledger without entering the pool. A record without a
 * source and without a stored kind on a transaction is trade details entered by hand too,
 * whether or not the transaction's direction is known yet. Other rows (deposits, withdrawals,
 * including those sent to someone else, and fee bookings) are no such trades and always pass.
 */
export function countsForTax(row: LedgerRow): boolean {
  if (!row.trade.source && !row.trade.kind && row.trade.txid) return false;
  // A swap trade, and a trade whose source depends on its link (`isLinkedTaxSource`), counts
  // only while its transaction is loaded and on the chain, or its Lightning entry is present.
  if (
    (row.trade.source === LIQUID_SWAP_SOURCE || isLinkedTaxSource(row.trade.source)) &&
    row.issues.includes('transaction-not-loaded')
  )
    return false;
  if (row.kind !== 'buy' && row.kind !== 'sell' && !isBtcCredit(row.kind)) return true;
  const source = row.trade.source;
  return source === 'manual' ? row.kind === 'buy' : !!source;
}

/** The rows that may enter the tax pool (`countsForTax`), in their order. */
export const taxPoolRows = (rows: readonly LedgerRow[]): LedgerRow[] => rows.filter(countsForTax);

/** Which recorded trades the pool takes: `tax`, those that count for tax (`countsForTax`), as
 * the Tax view uses them; `all`, every recorded trade, trades entered by hand included, for the
 * overview's cost basis, realised gain and profit chart. */
export type PooledFifoScope = 'tax' | 'all';

export interface PooledFifoOptions {
  /** Default `tax`. */
  scope?: PooledFifoScope;
}

const admits = (scope: PooledFifoScope = 'tax') => (scope === 'all' ? () => true : countsForTax);

/** The market price of a booking's day, as the calculation uses it. */
function questionPrice(row: LedgerRow, at: string, priceAt: PriceAt | undefined) {
  const rate = isBtcCredit(row.kind) ? marketRate(at, priceAt) : eurRate(row, at, priceAt);
  return rate !== undefined && rate > 0 ? rate : undefined;
}

/**
 * Dated bookings with a BTC amount but without a EUR value, in time order. The proposal is
 * what the calculation uses until the user answers. Pass the rows in the order German FIFO
 * receives them (`fifoInputRows`), so a fee booking belongs to the same trade as there.
 */
export function eurValueQuestions(
  rows: readonly LedgerRow[],
  priceAt?: PriceAt,
): EurValueQuestion[] {
  const questions: EurValueQuestion[] = [];
  // Fees are tied over the whole ledger, as German FIFO ties them. A trade entered by hand does
  // not enter the pool, so its EUR value is no tax question.
  const linked = linkedFeeRows(rows, feeBookings(rows));
  for (const row of taxPoolRows(rows)) {
    const kind = row.kind;
    const at = row.occurredAt;
    if (!kind || !at || row.time === undefined || !row.sats) continue;
    const feeRows = linked.get(row.id);
    const sats = isBtcCredit(kind) ? row.sats + (row.feeSats ?? 0) + linkedSats(feeRows) : row.sats;
    if (!lacksEurValue(row, sats, !!feeRows?.length)) continue;
    const price = questionPrice(row, at, priceAt);
    const proposed = roundFiat(valueOf(price, sats));
    questions.push({
      id: row.id,
      kind: kind as EurValueQuestion['kind'],
      at,
      sats,
      ...(price !== undefined && { price }),
      ...(proposed !== undefined && proposed <= MAX_FIAT_AMOUNT && { proposed }),
      imported: !!row.trade.source && row.trade.source !== 'manual',
      ...(!isBtcCredit(kind) &&
        row.fiatAmount !== undefined &&
        row.fiatCurrency !== 'EUR' && {
          recorded: { amount: row.fiatAmount, currency: row.fiatCurrency },
        }),
    });
  }
  return questions.sort((a, b) => timeOf(a.at) - timeOf(b.at));
}

/** A disposal that sold more BTC than the recorded purchases before it. */
export interface UncoveredSale {
  /** The booking: a sale, a withdrawal sent to someone else, or the trade a BTC fee belongs to. */
  id: string;
  at: string;
  /** BTC beyond the recorded purchases, valued at cost 0 within one year. */
  sats: number;
  /** The user accepted cost 0 for at least these sats (`uncoveredAcknowledgedSats`). An
   * acceptance for fewer sats, or one saved without its quantity, no longer counts. */
  acknowledged: boolean;
}

/** Uncovered disposals by booking, in time order, from the calculation's notes. */
export function uncoveredSales(
  notes: readonly PooledFifoNote[],
  rows: readonly LedgerRow[],
): UncoveredSale[] {
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const sales = new Map<string, UncoveredSale>();
  for (const note of notes) {
    if (note.kind !== 'uncovered-sale' || !note.at || !note.sats) continue;
    const id = note.id.replace(/:fee$/, '');
    const known = sales.get(id);
    if (known) known.sats += note.sats;
    else sales.set(id, { id, at: note.at, sats: note.sats, acknowledged: false });
  }
  for (const sale of sales.values()) {
    const accepted = rowsById.get(sale.id)?.trade.uncoveredAcknowledgedSats;
    sale.acknowledged = accepted !== undefined && sale.sats <= accepted;
  }
  return [...sales.values()].sort((a, b) => timeOf(a.at) - timeOf(b.at));
}

/** A venue reference, scoped to the importer and the venue account or wallet that assigned
 * it; without either it ties nothing. A kind prefix (`fee:`, `withdrawal:`, `buy:` and so on)
 * does not distinguish the booking it refers to. */
function bookingReference(row: LedgerRow) {
  const ref = row.trade.externalRef?.replace(
    /^(fee|withdrawal|deposit|buy|sell|affiliate-credit|rebate-credit):/,
    '',
  );
  const scope = row.accountId ?? (row.trade.walletId ? 'w:' + row.trade.walletId : undefined);
  return ref && scope ? `ref:${row.trade.source ?? ''}|${scope}|${ref}` : undefined;
}

/** The account and instant of a booking with a recorded time of day; a date alone ties
 * nothing, since unrelated bookings share it. */
const timeKey = (row: LedgerRow) =>
  row.accountId && row.occurredAt && row.occurredAt.length > 10
    ? `at:${row.accountId}|${timeOf(row.occurredAt)}`
    : undefined;

/**
 * What each separate fee booking belongs to. A deposit or withdrawal: every Bitcoin.de
 * network fee, and a fee sharing a movement's transaction or reference; a fee without a
 * reference belongs to a movement at the same account and time unless a trade shares that
 * time too. Such a fee is no trade fee; `ofWithdrawal` maps those of a withdrawal (every
 * Bitcoin.de network fee) to it, or to `undefined` for a Bitcoin.de network fee no
 * withdrawal matches; their BTC leaves the pool without a disposal. `ofTrade` maps a fee to
 * the buy, sale or BTC credit with the same reference, or at the same account and time unless
 * both carry different references; it is that trade's own fee. Any other fee booking is in
 * `unlinked` and is left out. Where several bookings share a key, the first in `rows` wins.
 */
function feeBookings(rows: readonly LedgerRow[]) {
  const movementKeys = new Map<string, { id: string; withdrawal: boolean }>();
  const tradeKeys = new Map<string, string>();
  const tradeTimes = new Map<string, { id: string; referenced: boolean }>();
  for (const row of rows) {
    if (row.kind === 'buy' || row.kind === 'sell' || isBtcCredit(row.kind)) {
      const key = timeKey(row);
      const ref = bookingReference(row);
      if (key && !tradeTimes.has(key)) tradeTimes.set(key, { id: row.id, referenced: !!ref });
      if (ref && !tradeKeys.has(ref)) tradeKeys.set(ref, row.id);
    }
    if (row.kind !== 'withdrawal' && row.kind !== 'deposit') continue;
    const own = [
      bookingReference(row),
      row.trade.txid && 'tx:' + row.trade.txid,
      row.trade.reportedTxid && 'tx:' + row.trade.reportedTxid,
      timeKey(row),
    ];
    for (const key of own) {
      const known = key && movementKeys.get(key);
      // A withdrawal claims a key a deposit shares with it: its fee leaves the pool.
      if (key && (!known || (!known.withdrawal && row.kind === 'withdrawal')))
        movementKeys.set(key, { id: row.id, withdrawal: row.kind === 'withdrawal' });
    }
  }
  const ofTrade = new Map<string, string>();
  const ofWithdrawal = new Map<string, string | undefined>();
  const unlinked = new Set<string>();
  for (const row of rows) {
    if (row.kind !== 'fee') continue;
    const ref = bookingReference(row);
    const key = timeKey(row);
    const tx = [row.trade.txid, row.trade.reportedTxid].flatMap((id) => (id ? ['tx:' + id] : []));
    const matched = [...tx, ...(ref ? [ref] : key && !tradeTimes.has(key) ? [key] : [])].flatMap(
      (candidate) => movementKeys.get(candidate) ?? [],
    );
    if (row.trade.source === 'bitcoin-de' || matched.length) {
      const withdrawal = matched.find((movement) => movement.withdrawal);
      if (row.trade.source === 'bitcoin-de' || withdrawal) ofWithdrawal.set(row.id, withdrawal?.id);
      continue;
    }
    const atTime = key ? tradeTimes.get(key) : undefined;
    // A reference names its trade: a fee whose reference matches no trade is not tied by its
    // time to a trade carrying another reference.
    const owner =
      (ref && tradeKeys.get(ref)) || (atTime && (!ref || !atTime.referenced) ? atTime.id : '');
    if (owner) ofTrade.set(row.id, owner);
    else unlinked.add(row.id);
  }
  return { ofTrade, ofWithdrawal, unlinked };
}

/** The fee bookings tied to each trade, in ledger order. */
function linkedFeeRows(rows: readonly LedgerRow[], fees: ReturnType<typeof feeBookings>) {
  const linked = new Map<string, LedgerRow[]>();
  for (const row of rows) {
    const owner = row.kind === 'fee' ? fees.ofTrade.get(row.id) : undefined;
    if (owner === undefined) continue;
    const list = linked.get(owner);
    if (list) list.push(row);
    else linked.set(owner, [row]);
  }
  return linked;
}

const linkedSats = (fees: readonly LedgerRow[] | undefined) =>
  (fees ?? []).reduce((sum, fee) => sum + (fee.feeSats ?? 0), 0);

/** A separate fee booking's fiat amount in EUR, converted like its trade's own fee: charged
 * in EUR, or in the trade's currency at the rate its answered EUR value (else `base`) sets.
 * 0 for a BTC fee; undefined when no rate converts it. */
function feeBookingEur(fee: LedgerRow, owner: LedgerRow, base: number | undefined) {
  const { feeAmount, feeCurrency } = fee.trade;
  if (feeAmount === undefined || !feeCurrency || feeCurrency === 'BTC') return 0;
  if (feeCurrency === 'EUR') return feeAmount;
  const eurValue = owner.trade.eurValue ?? base;
  return feeCurrency === owner.fiatCurrency && eurValue !== undefined && owner.fiatAmount
    ? (feeAmount * eurValue) / owner.fiatAmount
    : undefined;
}

/** The fiat fee of a fee booking tied to no trade, for its note. */
function fiatOf(row: LedgerRow): PooledFifoNote['fiat'] {
  const { feeAmount, feeCurrency } = row.trade;
  return feeAmount !== undefined && feeCurrency && feeCurrency !== 'BTC'
    ? { amount: feeAmount, currency: feeCurrency }
    : undefined;
}

/** Each fee booking ID tied to a buy, sale or BTC credit, mapped to that trade's ID, as German
 * FIFO counts it. Pass the rows in the order German FIFO receives them (`fifoInputRows`): of
 * two trades at the same account and time, the first is the owner. */
export function linkedFeeBookings(rows: readonly LedgerRow[]): ReadonlyMap<string, string> {
  return feeBookings(rows).ofTrade;
}

/** Fee booking IDs tied to a BTC credit (`linkedFeeBookings`). German FIFO reads such a BTC fee
 * as withheld from the credit's booked net amount, so it moves no further BTC: holdings and
 * the location pools leave these bookings out. Pass the rows in `fifoInputRows` order. */
export function creditFeeBookings(rows: readonly LedgerRow[]): ReadonlySet<string> {
  const credits = new Set(rows.flatMap((row) => (isBtcCredit(row.kind) ? [row.id] : [])));
  const ids = new Set<string>();
  for (const [fee, owner] of feeBookings(rows).ofTrade) if (credits.has(owner)) ids.add(fee);
  return ids;
}

/** A BTC credit's gross receipt as German FIFO values it: its sats with its own BTC fee and
 * every BTC fee booking tied to it. Undefined for another row or without a BTC amount. Pass the
 * rows in `fifoInputRows` order. */
export function creditGrossSats(rows: readonly LedgerRow[], id: string): number | undefined {
  const row = rows.find((entry) => entry.id === id);
  if (!row || !isBtcCredit(row.kind) || row.sats === undefined) return undefined;
  const linked = linkedFeeRows(rows, feeBookings(rows)).get(id);
  return row.sats + (row.feeSats ?? 0) + linkedSats(linked);
}

/** The pool's movements from the ledger rows, with notes for what was filled in or left out. */
function movementsOf(
  ledgerRows: readonly LedgerRow[],
  priceAt: PriceAt | undefined,
  scope: PooledFifoScope = 'tax',
) {
  const movements: Movement[] = [];
  const skipped: LedgerRow[] = [];
  const notes: PooledFifoNote[] = [];
  const counts = admits(scope);
  // Fee bookings are tied over the whole ledger first, so a fee of a trade entered by hand
  // stays with that trade instead of moving to another trade at the same time.
  const fees = feeBookings(ledgerRows);
  const excluded = new Set<string>();
  // Trades entered by hand stay out of the pool, listed so that none is left out silently.
  for (const row of ledgerRows)
    if (!counts(row)) {
      excluded.add(row.id);
      notes.push({
        kind: 'entered-by-hand',
        id: row.id,
        ...(row.occurredAt && { at: row.occurredAt }),
        ...(row.sats !== undefined && { sats: row.sats }),
      });
    }
  // Their fee bookings stay out with them.
  for (const row of ledgerRows) {
    const owner = row.kind === 'fee' ? fees.ofTrade.get(row.id) : undefined;
    if (owner === undefined || !excluded.has(owner)) continue;
    excluded.add(row.id);
    const fiat = fiatOf(row);
    if (row.feeSats || fiat)
      notes.push({
        kind: 'entered-by-hand-fee',
        id: row.id,
        ...(row.occurredAt && { at: row.occurredAt }),
        ...(row.feeSats && { sats: row.feeSats }),
        ...(fiat && { fiat }),
      });
  }
  const rows = ledgerRows.filter((row) => !excluded.has(row.id));
  const marketPriced: string[] = [];
  const review: FifoReview[] = [];
  // A fee booked separately counts exactly like a fee on its trade: processed with the trade,
  // at its moment and directly after it, valued at the trade's rate, part of a buy's cost or a
  // sale's proceeds, and withheld from a credit's gross receipt.
  const linked = linkedFeeRows(rows, fees);
  // A withdrawal's separately booked network fees leave the pool with it, at its moment and
  // directly after it, when it is processed; otherwise at their own moment.
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  // Also a withdrawal sent to someone else whose BTC amount is missing: the fee is known.
  const withWithdrawal = (withdrawal: LedgerRow) =>
    !!withdrawal.occurredAt && withdrawal.time !== undefined;
  const withdrawalFees = new Map<string, LedgerRow[]>();
  for (const row of rows) {
    const owner = fees.ofWithdrawal.get(row.id);
    const withdrawal = owner === undefined ? undefined : rowsById.get(owner);
    if (!withdrawal || !row.feeSats || !withWithdrawal(withdrawal)) continue;
    const list = withdrawalFees.get(withdrawal.id);
    if (list) list.push(row);
    else withdrawalFees.set(withdrawal.id, [row]);
  }
  const ownedByWithdrawal = new Set(
    [...withdrawalFees.values()].flatMap((list) => list.map((row) => row.id)),
  );
  let index = 0;
  const add = (movement: Omit<Movement, 'index'>) => {
    if (movement.sats > 0) movements.push({ ...movement, index: index++ });
  };
  const fromRow = (row: LedgerRow) => ({
    tradeId: row.id,
    tradeKind: row.kind!,
    ...(row.accountId && { accountId: row.accountId }),
    ...(row.trade.source && { importer: row.trade.source }),
  });
  const skip = (row: LedgerRow, at: string | undefined) => {
    skipped.push(row);
    notes.push({ kind: 'missing-date-or-amount', id: row.id, ...(at && { at }) });
    // A booking left out leaves the result incomplete: from its year on when dated, every
    // year when its date is unknown. An undated network fee too: it uses lots.
    if (at && row.time !== undefined) review.push({ id: row.id, at, reason: 'BTC amount missing' });
    else review.push({ id: row.id, reason: 'Date missing' });
  };
  // A withdrawal's BTC network fee leaves the pool without proceeds and without a disposal,
  // at `at`: its own moment, or the moment of the withdrawal it belongs to.
  const networkFee = (row: LedgerRow, sats: number, withdrawal: LedgerRow = row) => {
    const at = withdrawal.occurredAt;
    if (!at || withdrawal.time === undefined) return skip(row, at);
    add({
      ...fromRow(row),
      kind: 'outflow',
      movement: 'network-fee',
      id: row.id + ':fee',
      at,
      sats,
    });
  };

  // The withdrawal's own network fee, then each fee booking tied to it, at its moment.
  const withdrawalNetworkFees = (row: LedgerRow) => {
    if (row.feeSats) networkFee(row, row.feeSats);
    for (const fee of withdrawalFees.get(row.id) ?? []) networkFee(fee, fee.feeSats!, row);
  };

  for (const row of rows) {
    const kind = row.kind;
    const credit = isBtcCredit(kind);
    const trade = kind === 'buy' || kind === 'sell' || credit;
    const gift = kind === 'withdrawal' && row.withdrawalOwner === 'rejected';
    if (kind === 'fee') {
      // A fee tied to a trade is processed with it; a withdrawal's network fee leaves the
      // pool with the withdrawal, or at its own moment; a fee booking tied to neither is left
      // out with a note.
      if (fees.ofWithdrawal.has(row.id) && row.feeSats && !ownedByWithdrawal.has(row.id))
        networkFee(row, row.feeSats);
      const fiat = fiatOf(row);
      if (fees.unlinked.has(row.id) && (row.feeSats || fiat))
        notes.push({
          kind: 'unlinked-fee',
          id: row.id,
          ...(row.occurredAt && { at: row.occurredAt }),
          ...(row.feeSats && { sats: row.feeSats }),
          ...(fiat && { fiat }),
        });
      continue;
    }
    if (!trade && !gift) {
      if (kind === 'withdrawal') withdrawalNetworkFees(row);
      continue;
    }

    const at = row.occurredAt;
    if (!at || row.time === undefined || row.sats === undefined) {
      skip(row, at);
      // A dated withdrawal sent to someone else without its BTC amount is left out, but its
      // network fees are known: they leave the pool at its moment, on it or booked separately.
      if (gift && at && row.time !== undefined) withdrawalNetworkFees(row);
      continue;
    }
    const sats = row.sats;
    const feeSats = trade ? (row.feeSats ?? 0) : 0;
    const feeRows = trade ? (linked.get(row.id) ?? []) : [];
    // All BTC fees of the trade, on it and booked separately, for its EUR value.
    const tradeFeeSats = feeSats + linkedSats(feeRows);
    // A credit's own EUR rate is its answered basis per gross BTC; a buy's or sale's its EUR
    // amount per BTC. Its BTC fees are valued at that rate, the market price only without it.
    // A credit without an answered basis is valued at the market price of its receipt, as its
    // cost and its EUR question propose; a fiat amount on it is no EUR rate.
    const creditBasis = credit
      ? creditBasisOf(row, sats + tradeFeeSats, feeRows.length > 0)
      : undefined;
    const { rate, source: rateSource } = !credit
      ? eurRateOf(row, at, priceAt)
      : creditBasis !== undefined && sats + tradeFeeSats > 0
        ? { rate: (creditBasis * 1e8) / (sats + tradeFeeSats), source: 'trade-price' as const }
        : { rate: marketRate(at, priceAt), source: 'market-price' as const };
    const origin = fromRow(row);
    const feeEur = tradeFeeSats ? valueOf(rate, tradeFeeSats) : 0;
    // The BTC fees in whole cents: the same cents enter the trade's cost or proceeds and are
    // allocated to the fee disposals, so the two add up exactly.
    const feeCents = feeEur === undefined ? undefined : eurCents(feeEur);
    const eurAmount = eurAmountOf(row);
    // A buy's or sale's EUR value: recorded or answered, else the market value meanwhile, in
    // cents as an answer would book it.
    const base = eurAmount ?? roundFiat(valueOf(rate, sats));
    const fiatFee = sumKnown(
      fiatFeeEur(row, base),
      ...feeRows.map((fee) => feeBookingEur(fee, row, base)),
    );
    const missingEur = () => notes.push({ kind: 'missing-eur', id: row.id, at, sats });

    if (credit) {
      // The booked quantity is net of a withheld BTC fee, on the credit or booked separately.
      // The documented basis covers the gross receipt; without it, the market value at
      // receipt is the cost.
      const gross = sats + tradeFeeSats;
      const basis = creditBasis;
      const cost = basis ?? valueOf(rate, gross);
      if (basis === undefined && cost !== undefined) marketPriced.push(row.id);
      if (cost === undefined) notes.push({ kind: 'missing-eur', id: row.id, at, sats: gross });
      // A fiat fee is no part of a credit's cost: left out, with a note.
      for (const source of [row, ...feeRows]) {
        const fiat = fiatOf(source);
        if (fiat)
          notes.push({
            kind: 'credit-fee',
            id: source.id,
            ...(source.occurredAt && { at: source.occurredAt }),
            fiat,
          });
      }
      add({
        ...origin,
        kind: 'acquire',
        movement: 'btc-credit',
        id: row.id,
        at,
        sats: gross,
        value: cost,
        ...(cost !== undefined && {
          eurSource:
            basis === undefined ? 'market-price' : answeredSource(row.trade.fiatAmountSource),
        }),
      });
    } else if (kind === 'buy') {
      if (lacksEurValue(row, sats) && base !== undefined) marketPriced.push(row.id);
      const cost =
        base === undefined || feeCents === undefined || fiatFee === undefined
          ? undefined
          : (eurCents(base + fiatFee) + feeCents) / 100;
      if (cost === undefined) missingEur();
      const feesEur = sumKnown(fiatFee, feeEur);
      add({
        ...origin,
        kind: 'acquire',
        movement: row.trade.source === 'manual' ? 'entered-buy' : 'buy',
        id: row.id,
        at,
        sats,
        value: cost,
        ...(base !== undefined && {
          eurSource:
            eurAmount === undefined ? 'market-price' : answeredSource(row.trade.fiatAmountSource),
        }),
        ...(feesEur !== undefined && { feeEur: feesEur }),
      });
    } else if (kind === 'sell') {
      if (lacksEurValue(row, sats) && base !== undefined) marketPriced.push(row.id);
      const proceeds =
        base === undefined || feeCents === undefined || fiatFee === undefined
          ? undefined
          : (eurCents(base - fiatFee) - feeCents) / 100;
      if (proceeds === undefined) missingEur();
      const feesEur = sumKnown(fiatFee, feeEur);
      add({
        ...origin,
        kind: 'dispose',
        movement: 'sell',
        id: row.id,
        at,
        sats,
        value: proceeds,
        ...(base !== undefined && {
          eurSource:
            eurAmount === undefined ? 'market-price' : answeredSource(row.trade.fiatAmountSource),
        }),
        ...(feesEur !== undefined && { feeEur: feesEur }),
      });
    } else {
      // Sent to someone else: the market price of its moment, never a recorded amount.
      const proceeds = valueOf(marketRate(at, priceAt), sats);
      if (proceeds === undefined) missingEur();
      add({
        ...origin,
        kind: 'dispose',
        movement: 'sent',
        id: row.id,
        at,
        sats,
        value: proceeds,
        ...(proceeds !== undefined && { eurSource: 'market-price' }),
      });
      withdrawalNetworkFees(row);
    }

    // The trade's BTC fees dispose of their sats directly after it, at its moment and rate:
    // its own fee, then each fee booking tied to it, which keeps its own ID. Their values are
    // whole cents of the fees' total, allocated cumulatively by sats, so splitting a fee into
    // several bookings does not change the sum.
    const btcFees: [LedgerRow, number][] = [
      [row, feeSats],
      ...feeRows.map((fee): [LedgerRow, number] => [fee, fee.feeSats ?? 0]),
    ];
    let feeSatsSoFar = 0;
    let centsSoFar = 0;
    for (const [source, amount] of btcFees) {
      if (!amount) continue;
      const id = source.id + ':fee';
      feeSatsSoFar += amount;
      let value: number | undefined;
      if (feeCents !== undefined) {
        const cumulative = shareOfCents(feeCents, feeSatsSoFar, tradeFeeSats);
        value = (cumulative - centsSoFar) / 100;
        centsSoFar = cumulative;
      }
      if (value === undefined) notes.push({ kind: 'missing-eur', id, at, sats: amount });
      add({
        ...fromRow(source),
        kind: 'dispose',
        movement: 'btc-fee',
        id,
        feeOf: row.id,
        at,
        sats: amount,
        value,
        ...(rate !== undefined && { eurPerBtc: rate }),
        ...(value !== undefined && { eurSource: rateSource }),
      });
    }
  }
  return { movements, skipped, notes, marketPriced, review };
}

/** The observer's view of a movement, without the engine's ordering index. */
function observed({ index: _index, ...movement }: Movement): PooledFifoMovement {
  return movement;
}

/**
 * FIFO over one pool. Every disposal is resolved; uncovered sats cost 0, within one year. A
 * withdrawal's network fee uses lots too, but is no disposal: it is listed in `fees`.
 * Bookings at the same time keep the order of `rows`; pass them in import order.
 * `observe` sees each movement as it is processed (`fifoSteps`); it does not change the result.
 * `options.scope` (default `tax`) chooses the trades the pool takes (`PooledFifoScope`).
 */
export function computePooledFifo(
  rows: readonly LedgerRow[],
  priceAt?: PriceAt,
  observe?: PooledFifoObserver,
  options: PooledFifoOptions = {},
): PooledFifoResult {
  const { movements, skipped, notes, marketPriced, review } = movementsOf(
    rows,
    priceAt,
    options.scope,
  );
  const queue: Lot[] = [];
  const disposals: LotDisposal[] = [];
  const outflows: PooledFifoOutflow[] = [];
  const places = new Map(
    rows.map((row) => [
      row.id,
      row.accountId
        ? ['account:' + row.accountId]
        : row.walletIds.map((walletId) => 'wallet:' + walletId),
    ]),
  );
  let added = 0;
  const shape = (): PooledFifoShape => {
    const head = queue[0];
    return {
      added,
      open: queue.length,
      ...(head && {
        head: {
          sats: head.sats,
          ...(head.costCents !== undefined && { costCents: head.costCents - head.usedCents }),
        },
      }),
    };
  };

  for (const movement of chronological(movements)) {
    if (movement.kind === 'acquire') {
      queue.push({
        lotId: movement.id,
        acquiredAt: movement.at,
        sats: movement.sats,
        totalSats: movement.sats,
        ...(movement.value !== undefined && { costCents: eurCents(movement.value) }),
        usedSats: 0,
        usedCents: 0,
      });
      added++;
      if (observe) {
        const lot = queue[queue.length - 1];
        observe(
          observed(movement),
          {
            lot: {
              lotId: lot.lotId,
              pool: ALL_POOL,
              acquiredAt: lot.acquiredAt,
              sats: lot.sats,
              ...(lot.costCents !== undefined && { cost: lot.costCents / 100 }),
            },
          },
          shape(),
        );
      }
      continue;
    }

    const slices: DisposalSlice[] = [];
    let left = movement.sats;
    while (left > 0 && queue.length) {
      const head = queue[0];
      const sats = Math.min(left, head.sats);
      // Cents follow the share of the whole lot consumed so far, so the cost of a quantity
      // does not depend on how many fills sold it, and the parts add up to the lot's cost.
      head.usedSats += sats;
      let cost: number | undefined;
      if (head.costCents !== undefined) {
        const used = shareOfCents(head.costCents, head.usedSats, head.totalSats);
        cost = (used - head.usedCents) / 100;
        head.usedCents = used;
      }
      head.sats -= sats;
      if (!head.sats) queue.shift();
      left -= sats;
      slices.push({
        lotId: head.lotId,
        acquiredAt: head.acquiredAt,
        sats,
        ...(cost !== undefined && { cost }),
        holdingDays: holdingDays(head.acquiredAt, movement.at),
        heldOverOneYear: heldOverOneYear(head.acquiredAt, movement.at),
      });
    }
    if (movement.kind === 'outflow') {
      // No disposal: the lots used are gone without proceeds, gain or holding period.
      const known = slices.every((slice) => slice.cost !== undefined);
      const outflow: PooledFifoOutflow = {
        eventId: movement.id,
        at: movement.at,
        sats: movement.sats,
        ...(known && { cost: roundFiat(slices.reduce((sum, slice) => sum + slice.cost!, 0)) }),
        slices: slices.map(({ heldOverOneYear: _held, holdingDays: _days, ...slice }) => slice),
        uncoveredSats: left,
      };
      outflows.push(outflow);
      observe?.(observed(movement), { outflow }, shape());
      continue;
    }
    if (left > 0) {
      // Sold beyond the recorded purchases: the conservative assumption is a fresh,
      // free acquisition, fully taxable.
      slices.push({ sats: left, cost: 0, heldOverOneYear: false, assumedZeroCost: true });
      notes.push({ kind: 'uncovered-sale', id: movement.id, at: movement.at, sats: left });
    }

    const knownCost = slices.every((slice) => slice.cost !== undefined);
    const cost = knownCost
      ? roundFiat(slices.reduce((sum, slice) => sum + slice.cost!, 0))
      : undefined;
    const proceeds = roundFiat(movement.value);
    const taxFreeSats = slices.reduce((sum, s) => sum + (s.heldOverOneYear ? s.sats : 0), 0);
    const days = slices.flatMap((slice) =>
      slice.holdingDays === undefined ? [] : [slice.holdingDays],
    );
    const disposal: LotDisposal = {
      eventId: movement.id,
      at: movement.at,
      pool: ALL_POOL,
      sats: movement.sats,
      ...(proceeds !== undefined && { proceeds }),
      ...(cost !== undefined && { cost }),
      ...(cost !== undefined && proceeds !== undefined && { gain: roundFiat(proceeds - cost) }),
      slices,
      ...(days.length && days.length === slices.length ? { holdingDays: Math.min(...days) } : {}),
      taxFreeSats,
      taxableSats: movement.sats - taxFreeSats,
      unknownDateSats: 0,
      unknownBasisSats: slices.reduce((sum, s) => sum + (s.cost === undefined ? s.sats : 0), 0),
      movement: movement.movement as NonNullable<LotDisposal['movement']>,
      places: places.get(movement.tradeId) ?? [],
      ...(movement.feeOf && { feeOf: movement.feeOf }),
    };
    disposals.push(disposal);
    observe?.(observed(movement), { disposal }, shape());
  }

  const open: OpenLot[] = queue.map((lot) => ({
    lotId: lot.lotId,
    pool: ALL_POOL,
    acquiredAt: lot.acquiredAt,
    sats: lot.sats,
    ...(lot.costCents !== undefined && { cost: (lot.costCents - lot.usedCents) / 100 }),
  }));
  return {
    method: 'fifo',
    disposals,
    open,
    fees: outflows,
    review,
    skipped,
    unrecorded: new Map(),
    notes,
    marketPriced,
  };
}
