// Historical bitcoin prices: parsing, compaction and lookup. Pure functions; fetching lives in
// priceApi.ts and persistence in priceCache.ts.

import type { FiatCurrency } from '../tradeDraft';
import { parseCents } from '../import/amounts';
import { detectDelimiter, parseCsv } from '../import/csv';
import { parseTimestamp } from '../import/dates';

/** `[unix seconds, price per BTC in cents]`, ascending by time. */
export type PricePoint = [time: number, cents: number];

export type PriceSource = 'mempool' | 'mempool-json' | 'kraken-ohlcvt' | 'date-price';

export interface PriceSeries {
  currency: FiatCurrency;
  source: PriceSource;
  /** When the series was fetched or imported (ISO 8601 UTC). */
  fetchedAt: string;
  points: PricePoint[];
}

/** How far apart the points around a looked-up price are. */
export type PriceResolution = 'daily' | 'weekly' | 'sparse';

export const MAX_PRICE_POINTS = 20_000;
/** 2009-01-03, the genesis block; no bitcoin price exists before it. */
export const MIN_PRICE_TIME = 1_230_940_800;
export const MAX_PRICE_TIME = 4_102_444_800;
export const MAX_PRICE_CENTS = 100_000_000_000_000;

const DAY = 86_400;

/**
 * Sorts points, drops invalid ones and keeps the last point of each UTC day, so an hourly
 * series shrinks to about 365 points a year while older weekly points stay as they are.
 */
export function compactDaily(points: readonly PricePoint[]): PricePoint[] {
  const byDay = new Map<number, PricePoint>();
  for (const [time, cents] of points) {
    if (!Number.isSafeInteger(time) || time < MIN_PRICE_TIME || time > MAX_PRICE_TIME) continue;
    if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_PRICE_CENTS) continue;
    const day = Math.floor(time / DAY);
    const current = byDay.get(day);
    if (!current || current[0] <= time) byDay.set(day, [time, cents]);
  }
  const compact = [...byDay.values()].sort((a, b) => a[0] - b[0]);
  return compact.length > MAX_PRICE_POINTS ? compact.slice(-MAX_PRICE_POINTS) : compact;
}

/**
 * Points from mempool's `GET /api/v1/historical-price` body:
 * `{ prices: [{ time, USD, EUR, ... }], exchangeRates }`, newest first. Missing prices are -1
 * or 0 in mempool and are dropped.
 */
export function parseMempoolPrices(body: unknown, currency: FiatCurrency): PricePoint[] {
  const prices = (body as { prices?: unknown } | null)?.prices;
  if (!Array.isArray(prices)) throw new Error('The price history has no price list.');
  const points: PricePoint[] = [];
  for (const entry of prices) {
    const time = (entry as Record<string, unknown>)?.time;
    const price = (entry as Record<string, unknown>)?.[currency];
    if (typeof time !== 'number' || typeof price !== 'number' || !(price > 0)) continue;
    points.push([Math.floor(time), Math.round(price * 100)]);
  }
  const compact = compactDaily(points);
  if (!compact.length) throw new Error(`The price history has no ${currency} prices.`);
  return compact;
}

const KRAKEN_ROW = /^\d{9,11}(\.\d+)?,[\d.]+,[\d.]+,[\d.]+,[\d.]+/;

/**
 * Reads a price file the user supplies:
 * - mempool JSON (the body of `/api/v1/historical-price`)
 * - Kraken OHLCVT CSV without a header: `timestamp,open,high,low,close,volume,trades`; the
 *   close is used
 * - a plain `date,price` CSV with or without a header line (`date,eur`)
 */
export function parsePriceFile(
  text: string,
  currency: FiatCurrency,
): { source: PriceSource; points: PricePoint[] } {
  const trimmed = text.replace(/^﻿/, '').trimStart();
  if (trimmed.startsWith('{')) {
    let body: unknown;
    try {
      body = JSON.parse(trimmed);
    } catch {
      throw new Error('The price file is not valid JSON.');
    }
    return { source: 'mempool-json', points: parseMempoolPrices(body, currency) };
  }
  const records = parseCsv(trimmed, detectDelimiter(trimmed));
  const first = records[0]?.cells.join(',') ?? '';
  const kraken = KRAKEN_ROW.test(first);
  const points: PricePoint[] = [];
  for (const { cells } of records) {
    if (kraken) {
      const cents = parseCents(cells[4] ?? '');
      if (cents) points.push([Math.floor(Number(cells[0])), cents]);
      continue;
    }
    const at = parseTimestamp(cells[0] ?? '');
    const cents = parseCents(cells[1] ?? '', 'auto');
    if (at && cents) points.push([Math.floor(Date.parse(at) / 1000), cents]);
  }
  const compact = compactDaily(points);
  if (!compact.length) throw new Error('No prices found in this file.');
  return { source: kraken ? 'kraken-ohlcvt' : 'date-price', points: compact };
}

export interface PriceLookup {
  cents: number;
  /** Time of the point used (ISO 8601 UTC), at or before the requested time. */
  at: string;
  resolution: PriceResolution;
}

/** Index of the last point at or before `time`, or -1. */
function lastAtOrBefore(points: readonly PricePoint[], time: number): number {
  let low = 0;
  let high = points.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (points[middle][0] <= time) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

/**
 * The nearest earlier price for `date`. Resolution reflects the spacing of the points around it;
 * a date more than one spacing past the last point is not covered and returns undefined.
 */
export function priceAt(
  series: Pick<PriceSeries, 'points'> | undefined,
  date: string | Date,
): PriceLookup | undefined {
  const points = series?.points ?? [];
  const time = Math.floor(new Date(date).getTime() / 1000);
  if (!Number.isFinite(time)) return undefined;
  const index = lastAtOrBefore(points, time);
  if (index < 0) return undefined;
  const before = index > 0 ? points[index][0] - points[index - 1][0] : Infinity;
  const after = index < points.length - 1 ? points[index + 1][0] - points[index][0] : Infinity;
  const spacing = Math.min(before, after);
  if (index === points.length - 1 && time - points[index][0] > Math.max(spacing, DAY) * 1.5)
    return undefined;
  return {
    cents: points[index][1],
    at: new Date(points[index][0] * 1000).toISOString(),
    resolution: spacing <= 1.5 * DAY ? 'daily' : spacing <= 8 * DAY ? 'weekly' : 'sparse',
  };
}

export type ResolvedPrice =
  { source: 'manual'; cents: number } | ({ source: 'series' } & PriceLookup);

/** A manually recorded price always wins; otherwise the series price for `date`, if any. */
export function resolvePrice(
  date: string | Date,
  options: { manualCents?: number; series?: Pick<PriceSeries, 'points'> },
): ResolvedPrice | undefined {
  if (options.manualCents !== undefined && options.manualCents > 0)
    return { source: 'manual', cents: options.manualCents };
  const lookup = priceAt(options.series, date);
  return lookup && { source: 'series', ...lookup };
}
