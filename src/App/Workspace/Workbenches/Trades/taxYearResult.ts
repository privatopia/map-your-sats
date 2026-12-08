/*
 * How the tax views group a year's disposals by sale. The engine names the trade each BTC fee
 * belongs to (`feeOf`), on the trade or booked separately; a sale's result includes its fees.
 */
import type { FifoSale, FifoYear, TaxSlice } from '../../../../Core/Workspace/Trades/germanFifo';

/** The sale a slice counts for: the sale itself, or the sale its BTC fee belongs to. */
export function saleOf(
  slice: Pick<TaxSlice, 'sale' | 'feeOf'>,
  saleIds: ReadonlySet<string>,
): string | undefined {
  if (saleIds.has(slice.sale)) return slice.sale;
  return slice.feeOf && saleIds.has(slice.feeOf) ? slice.feeOf : undefined;
}

/** The disposals of a year that count for the sales in `saleIds`, their BTC fees included. */
export function saleDisposalIds(report: FifoYear, saleIds: ReadonlySet<string>): Set<string> {
  return new Set(report.slices.flatMap((slice) => (saleOf(slice, saleIds) ? [slice.sale] : [])));
}

export interface TaxYearSale extends FifoSale {
  /** The BTC this sale's fees disposed of; their result is part of the sale's. */
  feeSlices: TaxSlice[];
}

/** Each sale with the BTC its fees disposed of, so the sales and the remaining other
 * disposals add up to the year. */
export function salesWithOwnFees(
  report: FifoYear,
  sales: readonly FifoSale[],
): { sales: TaxYearSale[]; other: TaxSlice[] } {
  const saleIds = new Set(sales.map(({ row }) => row.id));
  const fees = new Map<string, TaxSlice[]>();
  const other: TaxSlice[] = [];
  for (const slice of report.slices) {
    const owner = saleOf(slice, saleIds);
    if (!owner) other.push(slice);
    else if (owner !== slice.sale) {
      const list = fees.get(owner);
      if (list) list.push(slice);
      else fees.set(owner, [slice]);
    }
  }
  return {
    other,
    sales: sales.map((sale) => {
      const feeSlices = fees.get(sale.row.id) ?? [];
      if (!feeSlices.length) return { ...sale, feeSlices };
      let within = sale.within === undefined ? undefined : Math.round(sale.within * 100);
      let over = sale.over === undefined ? undefined : Math.round(sale.over * 100);
      let unresolved = 0;
      for (const slice of feeSlices) {
        if (slice.gain === undefined || slice.period === 'Unknown') {
          unresolved += slice.sats;
          continue;
        }
        const cents = Math.round(slice.gain * 100);
        if (slice.period === 'Within one year') within = (within ?? 0) + cents;
        else over = (over ?? 0) + cents;
      }
      return {
        ...sale,
        feeSlices,
        within: within === undefined ? undefined : within / 100,
        over: over === undefined ? undefined : over / 100,
        unresolvedSats:
          sale.unresolvedSats === undefined ? undefined : sale.unresolvedSats + unresolved,
      };
    }),
  };
}
