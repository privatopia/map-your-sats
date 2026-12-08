import { eurCents, germanDate, shareOfCents, type OpenLot, type ReadonlyLotDisposal } from './lots';
import type { LedgerRow } from './ledger';
/** Something that keeps a report from being complete: it applies to its year and later. */
export interface FifoReview {
  id: string;
  at?: string;
  reason: string;
}

export interface TaxSlice {
  sale: string;
  sold: string;
  pool: string;
  /** Where the sale left: the venue account (`account:<id>`) or wallets (`wallet:<id>`). */
  places?: readonly string[];
  /** A sale, a trade's BTC fee or BTC sent to someone else. */
  movement?: 'sell' | 'btc-fee' | 'sent';
  /** For a BTC fee: the buy, sale or credit it belongs to. */
  feeOf?: string;
  heldDays?: number;
  acquisition?: string;
  acquired?: string;
  sats: number;
  proceeds?: number;
  cost?: number;
  gain?: number;
  period: 'Within one year' | 'Over one year' | 'Unknown';
  /** Sold beyond the recorded purchases: cost 0, held within one year. */
  assumedZeroCost?: boolean;
}

export interface FifoYear {
  year: number;
  slices: TaxSlice[];
  review: FifoReview[];
  within: number;
  over: number;
  unresolvedSats: number;
  /** Present when the caller passed the open questions: some figure of the year awaits an
   * answer (`fifoYearStatus`). */
  provisional?: boolean;
}

/** The answers German FIFO's assumptions wait for. */
export interface FifoOpenQuestions {
  /** Bookings valued at the market price until answered (`computePooledFifo`). */
  marketPriced: ReadonlySet<string>;
  /** Bookings whose cost 0 the user accepted (`uncoveredSales` with `acknowledged`). */
  acknowledged: ReadonlySet<string>;
}

/** Allocate net EUR proceeds by quantity. Cumulative cent rounding preserves each sale total.
 * The BTC fees of one trade (`feeOf`) share their total cents across all their slices in FIFO
 * order, so a fee split into several bookings gives the same split by holding period. */
export function germanFifoYears(
  disposals: readonly ReadonlyLotDisposal[],
  reviews: readonly FifoReview[],
  recordedDates: readonly string[] = [],
  questions?: FifoOpenQuestions,
): FifoYear[] {
  const years = new Map<number, FifoYear>();
  const get = (year: number) => {
    let result = years.get(year);
    if (!result) {
      result = { year, slices: [], review: [], within: 0, over: 0, unresolvedSats: 0 };
      years.set(year, result);
    }
    return result;
  };
  // A trade's BTC fees as one allocation: their sats and the sum of their whole cents.
  const feeGroups = new Map<
    string,
    { totalSats: number; totalCents?: number; sats: number; assigned: number }
  >();
  for (const disposal of disposals) {
    if (!disposal.feeOf) continue;
    const group = feeGroups.get(disposal.feeOf);
    const cents = disposal.proceeds === undefined ? undefined : eurCents(disposal.proceeds);
    if (!group)
      feeGroups.set(disposal.feeOf, {
        totalSats: disposal.sats,
        totalCents: cents,
        sats: 0,
        assigned: 0,
      });
    else {
      group.totalSats += disposal.sats;
      group.totalCents =
        group.totalCents === undefined || cents === undefined
          ? undefined
          : group.totalCents + cents;
    }
  }
  for (const disposal of disposals) {
    const sold = germanDate(disposal.at);
    const year = get(Number(sold.slice(0, 4)));
    // Whole cents, so the shares do not depend on how floating point represents the total.
    const group = disposal.feeOf ? feeGroups.get(disposal.feeOf)! : undefined;
    const own = {
      totalSats: disposal.sats,
      totalCents: disposal.proceeds === undefined ? undefined : eurCents(disposal.proceeds),
      sats: 0,
      assigned: 0,
    };
    const share = group ?? own;
    for (const slice of disposal.slices) {
      share.sats += slice.sats;
      const cumulative =
        share.totalCents === undefined
          ? undefined
          : shareOfCents(share.totalCents, share.sats, share.totalSats);
      const proceeds = cumulative === undefined ? undefined : (cumulative - share.assigned) / 100;
      share.assigned = cumulative ?? 0;
      const cost = slice.assumedZeroCost ? 0 : slice.cost;
      const cents =
        proceeds === undefined || cost === undefined
          ? undefined
          : Math.round(proceeds * 100) - Math.round(cost * 100);
      const period = slice.assumedZeroCost
        ? 'Within one year'
        : slice.heldOverOneYear === undefined
          ? 'Unknown'
          : slice.heldOverOneYear
            ? 'Over one year'
            : 'Within one year';
      year.slices.push({
        sale: disposal.eventId,
        sold,
        pool: disposal.pool,
        ...(disposal.places && { places: disposal.places }),
        ...(disposal.movement && { movement: disposal.movement }),
        ...(disposal.feeOf && { feeOf: disposal.feeOf }),
        ...(slice.holdingDays !== undefined && { heldDays: slice.holdingDays }),
        acquisition: slice.lotId,
        acquired: slice.acquiredAt && germanDate(slice.acquiredAt),
        sats: slice.sats,
        period,
        proceeds,
        cost,
        gain: cents === undefined ? undefined : cents / 100,
        ...(slice.assumedZeroCost && { assumedZeroCost: true }),
      });
      if (period === 'Unknown' || cents === undefined) year.unresolvedSats += slice.sats;
      else if (period === 'Over one year') year.over += cents;
      else year.within += cents;
    }
  }
  for (const date of recordedDates) get(Number(germanDate(date).slice(0, 4)));
  for (const review of reviews) if (review.at) get(Number(germanDate(review.at).slice(0, 4)));
  for (const y of years.values()) {
    y.within /= 100;
    y.over /= 100;
    // A gap affects the holdings of its year and of every later year.
    for (const item of reviews)
      if (!item.at || Number(germanDate(item.at).slice(0, 4)) <= y.year) y.review.push(item);
    if (questions)
      y.provisional = fifoYearStatus(y, questions.marketPriced, questions.acknowledged).provisional;
  }
  return [...years.values()].sort((a, b) => b.year - a.year);
}

/** Coverage of one holding period. A measured zero requires at least one valued lot. */
export function periodGain(
  report: FifoYear,
  period: 'Within one year' | 'Over one year',
  saleIds?: ReadonlySet<string>,
) {
  let sats = 0;
  let pricedSats = 0;
  let unclassified = false;
  let cents = 0;
  for (const slice of report.slices) {
    if (saleIds && !saleIds.has(slice.sale)) continue;
    if (slice.period === 'Unknown') unclassified = true;
    if (slice.period !== period) continue;
    sats += slice.sats;
    if (slice.gain !== undefined) {
      pricedSats += slice.sats;
      cents += Math.round(slice.gain * 100);
    }
  }
  return {
    sats,
    pricedSats,
    gain: pricedSats > 0 ? cents / 100 : undefined,
    partial: report.review.length > 0 || unclassified || pricedSats < sats,
  };
}

export interface FifoSale {
  row: LedgerRow;
  slices: TaxSlice[];
  /** EUR subtotals from valued, classified slices. */
  within?: number;
  over?: number;
  /** Includes the portion of a recorded sale excluded from the lot calculation. */
  unresolvedSats?: number;
  reasons: string[];
}

function groupByReference<T>(items: readonly T[], reference: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = reference(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

/** Start from the year's dated ledger sales so incomplete bookings can be reconciled too. */
export function fifoSalesForYear(report: FifoYear, rows: readonly LedgerRow[]): FifoSale[] {
  const bySale = groupByReference(report.slices, (slice) => slice.sale);
  const reviews = groupByReference(report.review, (item) => item.id);
  const sales: FifoSale[] = [];
  for (const row of rows) {
    if (
      row.kind !== 'sell' ||
      row.time === undefined ||
      !row.occurredAt ||
      Number(germanDate(row.occurredAt).slice(0, 4)) !== report.year
    )
      continue;
    const slices = bySale.get(row.id) ?? [];
    const reasons = new Set<string>();
    let resolvedSats = 0;
    let withinCents: number | undefined;
    let overCents: number | undefined;
    if (row.sats === undefined) reasons.add('BTC amount missing');
    if (!slices.length && !reasons.size) reasons.add('No FIFO lots assigned to this sale');
    if (!slices.length && (row.fiatAmount === undefined || row.fiatCurrency !== 'EUR'))
      reasons.add('Sale proceeds in EUR missing');
    for (const slice of slices) {
      if (!slice.acquired && !slice.assumedZeroCost) reasons.add('Purchase date missing');
      if (slice.cost === undefined) reasons.add('Purchase cost in EUR missing');
      if (slice.proceeds === undefined) reasons.add('Sale proceeds in EUR missing');
      if (slice.gain === undefined || slice.period === 'Unknown') continue;
      resolvedSats += slice.sats;
      const cents = Math.round(slice.gain * 100);
      if (slice.period === 'Within one year') withinCents = (withinCents ?? 0) + cents;
      else overCents = (overCents ?? 0) + cents;
    }
    for (const id of [row.id, ...slices.flatMap((slice) => slice.acquisition ?? [])])
      for (const item of reviews.get(id) ?? []) reasons.add(item.reason);
    sales.push({
      row,
      slices,
      within: withinCents === undefined ? undefined : withinCents / 100,
      over: overCents === undefined ? undefined : overCents / 100,
      unresolvedSats: row.sats === undefined ? undefined : row.sats - resolvedSats,
      reasons: [...reasons],
    });
  }
  return sales.sort((a, b) => b.row.time! - a.row.time!);
}

/** The denominator of the indicated average contains only open sats with a documented basis. */
export function remainingCostSummary(open: readonly OpenLot[]) {
  let totalSats = 0;
  let knownSats = 0;
  let cents = 0;
  for (const lot of open) {
    totalSats += lot.sats;
    if (lot.cost === undefined) continue;
    knownSats += lot.sats;
    cents += Math.round(lot.cost * 100);
  }
  const knownCostEur = cents / 100;
  return {
    totalSats,
    knownSats,
    unknownSats: totalSats - knownSats,
    knownCostEur,
    average: knownSats > 0 ? (knownCostEur * 1e8) / knownSats : undefined,
  };
}

/** German private-sale exemption boundary for the Bitcoin era. Equality reaches the threshold. */
/** The §23 Freigrenze of a year in EUR (§23 Abs. 3 S. 5 EStG): 1,000 from 2024, else 600. */
export const section23Limit = (year: number) => (year >= 2024 ? 1000 : 600);

/** The year's §23 total against its Freigrenze: `taxable` is the whole total once it reaches
 * the limit, else 0; `loss` is a net loss (negative), which only §23 gains of other years can
 * offset (§23 Abs. 3 S. 7 and 8, §10d EStG). Undefined while the year is incomplete. */
export function section23Result(report: FifoYear, otherGain: number) {
  if (report.review.length || report.unresolvedSats || !Number.isFinite(otherGain))
    return undefined;
  const cents = Math.round(report.within * 100) + Math.round(otherGain * 100);
  const limit = section23Limit(report.year);
  return {
    total: cents / 100,
    limit,
    taxable: cents >= limit * 100 ? cents / 100 : 0,
    loss: cents < 0 ? cents / 100 : 0,
  };
}

export function section23Assessment(report: FifoYear, otherGain: number) {
  return section23Result(report, otherGain)?.taxable;
}

/** The booking whose answer a slice's cost 0 waits for: the sale, or the trade or fee booking
 * of a BTC fee (as `uncoveredSales` lists them). */
export const uncoveredBooking = (sale: string) => sale.replace(/:fee$/, '');

/** Whether a year's figures still rest on assumptions awaiting the user's answer. */
export interface FifoYearStatus {
  /** Bookings are left out (`review`) or sats have no gain (`unresolvedSats`): the year's
   * figures are incomplete. This takes precedence over `provisional`. */
  incomplete: boolean;
  /** Some figure is provisional: a market price awaiting confirmation, or cost 0 for BTC sold
   * beyond the recorded purchases that the user has not accepted. */
  provisional: boolean;
  /** Slices whose sale or purchase is valued at an unconfirmed market price. */
  marketPricedSlices: number;
  /** Sats at cost 0 the user accepted, and those still awaiting an answer. */
  acceptedZeroCostSats: number;
  awaitingZeroCostSats: number;
}

/**
 * The open questions behind a year's figures. `marketPriced`: bookings valued at the market
 * price until answered (`computePooledFifo`); `acknowledged`: bookings whose cost 0 the user
 * accepted (`uncoveredSales` with `acknowledged`).
 */
export function fifoYearStatus(
  report: FifoYear,
  marketPriced: ReadonlySet<string>,
  acknowledged: ReadonlySet<string>,
): FifoYearStatus {
  let marketPricedSlices = 0;
  let acceptedZeroCostSats = 0;
  let awaitingZeroCostSats = 0;
  for (const slice of report.slices) {
    // A BTC fee is valued at its trade's rate, which is provisional with the trade's value.
    if (
      marketPriced.has(slice.sale) ||
      (!!slice.feeOf && marketPriced.has(slice.feeOf)) ||
      (!!slice.acquisition && marketPriced.has(slice.acquisition))
    )
      marketPricedSlices++;
    if (!slice.assumedZeroCost) continue;
    // Accepted for the booking that disposed of them: a sale's acceptance does not cover a fee
    // booking tied to it, which is a question of its own.
    if (acknowledged.has(uncoveredBooking(slice.sale))) acceptedZeroCostSats += slice.sats;
    else awaitingZeroCostSats += slice.sats;
  }
  return {
    incomplete: report.review.length > 0 || report.unresolvedSats > 0,
    provisional: marketPricedSlices > 0 || awaitingZeroCostSats > 0,
    marketPricedSlices,
    acceptedZeroCostSats,
    awaitingZeroCostSats,
  };
}

/** Sats of sales held over one year: a trade's BTC fee and BTC sent to someone else are
 * disposals too, but no sales. Disposals without a `movement` (moving average) all count. */
export function soldOverOneYearSats(disposals: readonly ReadonlyLotDisposal[]): number {
  return disposals.reduce(
    (sum, disposal) =>
      sum + (!disposal.movement || disposal.movement === 'sell' ? disposal.taxFreeSats : 0),
    0,
  );
}
