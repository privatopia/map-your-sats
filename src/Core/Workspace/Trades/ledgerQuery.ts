import type { RampKind } from '../Counterparties/counterpartyRecords';
import type { KycGroup, LedgerRow } from './ledger';
import { germanDate } from './lots';
import { linkedFeeBookings } from './pooledFifo';
import { LIQUID_SWAP_SOURCE } from './liquidSwapTrades';

/** Ledger filters; an absent or empty criterion matches everything. */
export interface LedgerFilters {
  /** Calendar year in Germany (Europe/Berlin), the tax year. */
  year?: number;
  /** Inclusive `YYYY-MM-DD` bounds in UTC. */
  from?: string;
  to?: string;
  side?: 'buy' | 'sell' | 'btc-transfers' | 'bank-transfers';
  counterpartyIds?: readonly string[];
  /** `'none'` matches rows whose counterparty has no ramp kind. */
  rampKinds?: readonly (RampKind | 'none')[];
  kycGroups?: readonly KycGroup[];
  /** `'none'` matches rows without a payment account. */
  paymentAccountIds?: readonly string[];
  /** Wallet IDs and `account:<id>` for venue accounts. */
  holders?: readonly string[];
  needsInformation?: boolean;
}

export const holderKey = (row: LedgerRow): string[] =>
  row.accountId ? [`account:${row.accountId}`, ...row.walletIds] : [...row.walletIds];

const dayStart = (date: string) => Date.parse(`${date}T00:00:00Z`);

function matchesSide(kind: LedgerRow['kind'], side: LedgerFilters['side']) {
  if (side === 'btc-transfers') return kind === 'withdrawal' || kind === 'deposit';
  if (side === 'bank-transfers') return kind === 'fiat-withdrawal' || kind === 'fiat-deposit';
  return !side || kind === side;
}

export function filterLedger(rows: readonly LedgerRow[], filters: LedgerFilters): LedgerRow[] {
  const from = filters.from ? dayStart(filters.from) : undefined;
  const to = filters.to ? dayStart(filters.to) + 86_400_000 : undefined;
  const any = <T>(list: readonly T[] | undefined, test: (value: T) => boolean) =>
    !list?.length || list.some(test);
  return rows.filter(
    (row) =>
      (filters.year === undefined ||
        (row.time !== undefined &&
          !!row.occurredAt &&
          Number(germanDate(row.occurredAt).slice(0, 4)) === filters.year)) &&
      (from === undefined || (row.time !== undefined && row.time >= from)) &&
      (to === undefined || (row.time !== undefined && row.time < to)) &&
      matchesSide(row.kind, filters.side) &&
      any(filters.counterpartyIds, (id) => row.counterpartyId === id || row.partnerId === id) &&
      any(filters.rampKinds, (kind) => (row.rampKind ?? 'none') === kind) &&
      any(filters.kycGroups, (group) => row.kycGroup === group) &&
      any(filters.paymentAccountIds, (id) => (row.paymentAccountId ?? 'none') === id) &&
      any(filters.holders, (holder) => holderKey(row).includes(holder)) &&
      (!filters.needsInformation || row.issues.length > 0),
  );
}

export type LedgerSortKey =
  | 'date'
  | 'kind'
  | 'sats'
  | 'fiat'
  | 'fee'
  | 'price'
  | 'premium'
  | 'counterparty'
  | 'class'
  | 'status';

/** Sort a copy of the rows; unknown values always sort last, whatever the direction. */
export function sortLedger(
  rows: readonly LedgerRow[],
  key: LedgerSortKey,
  descending: boolean,
  names: { counterparty: (id: string | undefined) => string },
): LedgerRow[] {
  const value = (row: LedgerRow): number | string | undefined => {
    switch (key) {
      case 'date':
        return row.time;
      case 'kind':
        return row.kind;
      case 'sats':
        return row.sats;
      case 'fiat':
        return row.fiatAmount;
      case 'fee':
        return (
          row.feeFiat ??
          (row.feeSats !== undefined && row.price !== undefined
            ? (row.feeSats / 1e8) * row.price
            : undefined)
        );
      case 'price':
        return row.price;
      case 'premium':
        return row.premiumPercent;
      case 'counterparty':
        return names.counterparty(row.counterpartyId) || undefined;
      case 'class':
        return row.kycGroup;
      case 'status':
        return row.issues.length ? 0 : row.warnings.length ? 1 : 2;
    }
  };
  return [...rows].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    if (left === undefined || right === undefined)
      return left === right ? 0 : left === undefined ? 1 : -1;
    const order =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right));
    return (descending ? -order : order) || (a.time ?? 0) - (b.time ?? 0);
  });
}

/**
 * The EUR value a Liquid swap trade without a recorded amount is counted with: the market
 * price of its moment or day times its L-BTC, as German FIFO values it in the profit or loss.
 * Undefined for any other row, and while the swap has no market price.
 */
export function swapMarketValue(row: LedgerRow): number | undefined {
  if (row.trade.source !== LIQUID_SWAP_SOURCE || row.fiatAmount !== undefined) return undefined;
  if (row.fiatCurrency !== 'EUR' || row.marketPrice === undefined || !row.sats) return undefined;
  return Math.round(row.marketPrice * row.sats) / 1e8;
}

/** Sum that stays unknown while nothing contributed. */
const add = (total: number | undefined, value: number | undefined) =>
  value === undefined ? total : (total ?? 0) + value;

export interface LedgerKpis {
  /** Currency of the fiat figures; rows in other currencies are counted in `otherCurrencyRows`. */
  currency: 'EUR';
  boughtSats: number;
  soldSats: number;
  netSats: number;
  /** Fiat paid on buys (excluding fees) and received on sells; unknown with nothing recorded. */
  spent?: number;
  received?: number;
  /** Fiat fees on buys and sells, on the trade or booked separately and tied to it (as German
   * FIFO ties them), and bitcoin fees on every row in sats. */
  feesFiat?: number;
  feesSats: number;
  /** Fiat per BTC over buys with both a fiat amount and a BTC amount. */
  averageBuyPrice?: number;
  averageBuyPriceWithFees?: number;
  averageSellPrice?: number;
  averageSellPriceAfterFees?: number;
  sellPriceDifference?: number;
  comparisons: Record<'buy' | 'sell', { known: number; total: number }>;
  /** Premium paid above the market on buys, and earned on P2P sells, in fiat. */
  premiumPaid?: number;
  premiumEarned?: number;
  /** BTC bought per KYC group. */
  boughtByClass: Record<KycGroup, number>;
  /** Rows left out of the fiat figures because they use another currency. */
  otherCurrencyRows: number;
  /** Buy and sell rows whose BTC amount is still unknown. */
  unknownAmountRows: number;
  /** Liquid swap trades counted at their market value (`swapMarketValue`) in the fiat figures. */
  marketValuedRows: number;
}

const P2P_KINDS = new Set(['p2p-cash', 'p2p-online', 'person']);

/**
 * KPIs over `rows`. A fee booked separately counts with the buy or sale it is tied to;
 * `context` (all ledger rows, when `rows` is filtered) is where those fee bookings are found,
 * so a buy keeps its fee when a filter hides the fee booking.
 */
export function ledgerKpis(
  rows: readonly LedgerRow[],
  context: readonly LedgerRow[] = rows,
): LedgerKpis {
  // EUR fee bookings tied to a buy or sale, by trade.
  const linkedEur = new Map<string, number>();
  const contextById = new Map(context.map((row) => [row.id, row]));
  for (const [feeId, tradeId] of linkedFeeBookings(context)) {
    const { feeAmount, feeCurrency } = contextById.get(feeId)!.trade;
    if (feeAmount === undefined || feeCurrency !== 'EUR') continue;
    linkedEur.set(tradeId, (linkedEur.get(tradeId) ?? 0) + feeAmount);
  }
  let boughtSats = 0;
  let soldSats = 0;
  let spent: number | undefined;
  let received: number | undefined;
  let feesFiat: number | undefined;
  let feesSats = 0;
  let pricedBuySats = 0;
  let pricedBuyFiat = 0;
  let pricedBuyFees = 0;
  let pricedSellSats = 0;
  let pricedSellFiat = 0;
  let pricedSellFees: number | undefined;
  let sellPriceDifference: number | undefined;
  const comparisons = { buy: { known: 0, total: 0 }, sell: { known: 0, total: 0 } };
  let premiumPaid: number | undefined;
  let premiumEarned: number | undefined;
  let otherCurrencyRows = 0;
  let unknownAmountRows = 0;
  let marketValuedRows = 0;
  const boughtByClass: Record<KycGroup, number> = { kyc: 0, nokyc: 0, mixed: 0, unknown: 0 };
  for (const row of rows) {
    feesSats += row.feeSats ?? 0;
    if (row.kind !== 'buy' && row.kind !== 'sell') continue;
    if (row.sats === undefined) unknownAmountRows++;
    const sats = row.sats ?? 0;
    if (row.kind === 'buy') {
      boughtSats += sats;
      boughtByClass[row.kycGroup] += sats;
    } else soldSats += sats;
    if (row.fiatCurrency !== 'EUR') {
      if (row.fiatAmount !== undefined || row.feeFiat !== undefined) otherCurrencyRows++;
      continue;
    }
    const marketValue = swapMarketValue(row);
    if (marketValue !== undefined) marketValuedRows++;
    const fiatAmount = row.fiatAmount ?? marketValue;
    comparisons[row.kind].total++;
    if (row.premiumFiat !== undefined) comparisons[row.kind].known++;
    const linked = linkedEur.get(row.id);
    const fee =
      row.feeFiat === undefined && linked === undefined
        ? undefined
        : (row.feeFiat ?? 0) + (linked ?? 0);
    feesFiat = add(feesFiat, fee);
    if (row.kind === 'buy') {
      spent = add(spent, fiatAmount);
      premiumPaid = add(premiumPaid, row.premiumFiat);
      if (fiatAmount !== undefined && sats > 0) {
        pricedBuySats += sats;
        pricedBuyFiat += fiatAmount;
        pricedBuyFees += fee ?? 0;
      }
    } else {
      received = add(received, fiatAmount);
      sellPriceDifference = add(sellPriceDifference, row.premiumFiat);
      if (P2P_KINDS.has(row.rampKind ?? '')) premiumEarned = add(premiumEarned, row.premiumFiat);
      if (fiatAmount !== undefined && sats > 0) {
        pricedSellSats += sats;
        pricedSellFiat += fiatAmount;
        pricedSellFees = add(pricedSellFees, fee);
      }
    }
  }
  const perBtc = (fiat: number, sats: number) => (sats > 0 ? fiat / (sats / 1e8) : undefined);
  return {
    currency: 'EUR',
    boughtSats,
    soldSats,
    netSats: boughtSats - soldSats,
    spent,
    received,
    feesFiat,
    feesSats,
    averageBuyPrice: perBtc(pricedBuyFiat, pricedBuySats),
    averageBuyPriceWithFees: perBtc(pricedBuyFiat + pricedBuyFees, pricedBuySats),
    averageSellPrice: perBtc(pricedSellFiat, pricedSellSats),
    comparisons,
    sellPriceDifference,
    averageSellPriceAfterFees:
      pricedSellFees === undefined
        ? undefined
        : perBtc(pricedSellFiat - pricedSellFees, pricedSellSats),
    premiumPaid,
    premiumEarned,
    boughtByClass,
    otherCurrencyRows,
    unknownAmountRows,
    marketValuedRows,
  };
}

export interface ChartPoint {
  time: number;
  value: number;
}

export interface LedgerCharts {
  /** Net BTC bought (buys minus sells) after each dated row, in BTC. */
  holdings: ChartPoint[];
  /** Price per BTC of each dated buy and sell with a price. */
  trades: (ChartPoint & { kind: 'buy' | 'sell'; id: string })[];
  /** Market price from the price source between the first and last trade: evenly spaced
   * samples plus the moment of every trade, so each trade sits on its own market price. */
  market: ChartPoint[];
  /** Premium in percent of each dated buy and sell with one. */
  premiums: (ChartPoint & { kind: 'buy' | 'sell'; id: string })[];
}

/** Series for the Buys & sells charts; without a price source the market series is empty. */
export function ledgerCharts(
  rows: readonly LedgerRow[],
  priceAt?: (date: Date) => number | undefined,
  samples = 240,
): LedgerCharts {
  const dated = rows
    .filter((row) => row.time !== undefined && (row.kind === 'buy' || row.kind === 'sell'))
    .sort((a, b) => a.time! - b.time!);
  const holdings: ChartPoint[] = [];
  let net = 0;
  for (const row of dated) {
    if (row.sats === undefined) continue;
    net += row.kind === 'buy' ? row.sats : -row.sats;
    holdings.push({ time: row.time!, value: net / 1e8 });
  }
  // A Liquid swap trade without a recorded amount sits at the market price it is valued at.
  const trades = dated.flatMap((row) => {
    const price = row.price ?? (swapMarketValue(row) !== undefined ? row.marketPrice : undefined);
    return price !== undefined && row.fiatCurrency === 'EUR'
      ? [{ time: row.time!, value: price, kind: row.kind as 'buy' | 'sell', id: row.id }]
      : [];
  });
  const premiums = dated.flatMap((row) =>
    row.premiumPercent !== undefined
      ? [
          {
            time: row.time!,
            value: row.premiumPercent,
            kind: row.kind as 'buy' | 'sell',
            id: row.id,
          },
        ]
      : [],
  );
  const market: ChartPoint[] = [];
  if (priceAt && dated.length) {
    const first = dated[0].time!;
    const last = dated.at(-1)!.time!;
    const steps = last > first ? samples : 1;
    const times = new Set(dated.map((row) => row.time!));
    for (let step = 0; step <= steps; step++) times.add(first + ((last - first) * step) / steps);
    for (const time of [...times].sort((a, b) => a - b)) {
      const value = priceAt(new Date(time));
      if (value !== undefined && value > 0) market.push({ time, value });
    }
  }
  return { holdings, trades, market, premiums };
}
