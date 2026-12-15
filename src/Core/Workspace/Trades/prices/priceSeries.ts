// Historical bitcoin prices: parsing, compaction and lookup. Pure functions; fetching lives in
// priceApi.ts and persistence in priceCache.ts.

import type { FiatCurrency } from '../tradeDraft';
import { parseCents } from '../import/amounts';
import { detectDelimiter, parseCsv } from '../import/csv';
import { parseTimestamp, timeZoneOffset } from '../import/dates';

/** `[unix seconds, price per BTC in cents]`, ascending by time. */
export type PricePoint = [time: number, cents: number];

export type PriceSource =
  'mempool' | 'mempool.space' | 'mempool-json' | 'kraken-ohlcvt' | 'date-price';

export interface PriceSeries {
  currency: FiatCurrency;
  source: PriceSource;
  /** When the series was fetched or imported (ISO 8601 UTC). */
  fetchedAt: string;
  points: PricePoint[];
}

/** How far apart the points around a looked-up price are. */
export type PriceResolution = 'hourly' | 'daily' | 'weekly' | 'sparse';

/** About 13 years of hourly points. */
export const MAX_PRICE_POINTS = 120_000;
/** 2009-01-03, the genesis block; no bitcoin price exists before it. */
export const MIN_PRICE_TIME = 1_230_940_800;
export const MAX_PRICE_TIME = 4_102_444_800;
export const MAX_PRICE_CENTS = 100_000_000_000_000;

const HOUR = 3_600;
const DAY = 86_400;

/**
 * Sorts points, drops invalid ones and keeps the last point of each UTC hour. Mempool's hourly
 * points stay as they are, finer price files shrink to hourly and older daily or weekly points
 * are kept unchanged. Collapsing hourly points to one per day would move every lookup up to a
 * day away from the trade.
 */
export function compactHourly(points: readonly PricePoint[]): PricePoint[] {
  const byHour = new Map<number, PricePoint>();
  for (const [time, cents] of points) {
    if (!Number.isSafeInteger(time) || time < MIN_PRICE_TIME || time > MAX_PRICE_TIME) continue;
    if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_PRICE_CENTS) continue;
    const hour = Math.floor(time / HOUR);
    const current = byHour.get(hour);
    if (!current || current[0] <= time) byHour.set(hour, [time, cents]);
  }
  const compact = [...byHour.values()].sort((a, b) => a[0] - b[0]);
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
  const compact = compactHourly(points);
  if (!compact.length) throw new Error(`The price history has no ${currency} prices.`);
  return compact;
}

/** Fiat codes a price file may name in its header or file name. */
const FIAT_CODES = new Set(
  'AUD BRL CAD CHF CNY CZK DKK EUR GBP HKD HUF INR JPY KRW MXN NOK NZD PLN RUB SEK SGD USD ZAR'.split(
    ' ',
  ),
);

/** The fiat codes among the words of `text`, upper case. */
function fiatCodesIn(text: string): string[] {
  return (text.match(/[a-z]+/gi) ?? [])
    .map((word) => word.toUpperCase())
    .filter((word) => FIAT_CODES.has(word));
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
  options: { fileName?: string } = {},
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
  // A CSV names its currency only in a header (`date,usd`) or, for Kraken, in the file name
  // (`XBTUSD_60.csv`). Prices of another currency would replace this one's series.
  const header = kraken || parseTimestamp(records[0]?.cells[0] ?? '') ? '' : first;
  const named = [
    ...fiatCodesIn(header),
    ...fiatCodesIn(/(?:xbt|btc)[-_ ]?([a-z]{3})/i.exec(options.fileName ?? '')?.[1] ?? ''),
  ];
  if (named.some((code) => code !== currency))
    throw new Error(
      `The price file is not in ${currency}. Only ${currency} prices can be imported.`,
    );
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
  const compact = compactHourly(points);
  if (!compact.length) throw new Error('No prices found in this file.');
  return { source: kraken ? 'kraken-ohlcvt' : 'date-price', points: compact };
}

export interface PriceLookup {
  cents: number;
  /** Spacing of the points the price comes from. */
  resolution: PriceResolution;
}

const resolutionOf = (spacing: number): PriceResolution =>
  spacing <= 3 * HOUR
    ? 'hourly'
    : spacing <= 1.5 * DAY
      ? 'daily'
      : spacing <= 8 * DAY
        ? 'weekly'
        : 'sparse';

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
 * The price at `date`, interpolated linearly between the points before and after it. The
 * resolution is the spacing of those two points. A date more than one and a half spacings
 * (at least a day) past the last point is not covered and returns undefined; a lone point
 * counts as daily. Before the first point there is no price.
 */
export function priceAt(
  series: Pick<PriceSeries, 'points'> | undefined,
  date: string | Date,
): PriceLookup | undefined {
  const points = series?.points ?? [];
  const time = new Date(date).getTime() / 1000;
  if (!Number.isFinite(time)) return undefined;
  const index = lastAtOrBefore(points, time);
  if (index < 0) return undefined;
  const [start, startCents] = points[index];
  const before = index > 0 ? start - points[index - 1][0] : Infinity;
  const next = points[index + 1];
  if (time === start)
    return {
      cents: startCents,
      resolution: resolutionOf(Math.min(before, next ? next[0] - start : Infinity)),
    };
  if (!next) {
    // A lone point has no spacing; it covers about a day, like a daily price.
    const spacing = Number.isFinite(before) ? before : DAY;
    if (time - start > Math.max(spacing, DAY) * 1.5) return undefined;
    return { cents: startCents, resolution: resolutionOf(Math.max(spacing, time - start)) };
  }
  const [end, endCents] = next;
  return {
    cents: Math.round(startCents + ((endCents - startCents) * (time - start)) / (end - start)),
    resolution: resolutionOf(end - start),
  };
}

/** UTC milliseconds of midnight starting the civil day `YYYY-MM-DD` in `timeZone`. */
function civilMidnight(day: string, timeZone: string): number {
  const local = Date.parse(`${day}T00:00:00Z`);
  const first = local - timeZoneOffset(timeZone, local) * 60_000;
  return local - timeZoneOffset(timeZone, first) * 60_000;
}

/**
 * The mean price over the civil day `YYYY-MM-DD` in `timeZone`, for a trade recorded without a
 * time. With fewer than twelve points that day, the price at the day's noon. The resolution
 * describes the points; the result is never the price of the trade's own moment.
 */
export function dayAveragePrice(
  series: Pick<PriceSeries, 'points'> | undefined,
  day: string,
  timeZone = 'Europe/Berlin',
): PriceLookup | undefined {
  const points = series?.points ?? [];
  const following = new Date(Date.parse(`${day}T00:00:00Z`) + DAY * 1000);
  if (Number.isNaN(following.getTime())) return undefined;
  // Days with a daylight saving change last 23 or 25 hours.
  const start = civilMidnight(day, timeZone) / 1000;
  const end = civilMidnight(following.toISOString().slice(0, 10), timeZone) / 1000;
  let sum = 0;
  let count = 0;
  for (let index = lastAtOrBefore(points, start - 1) + 1; index < points.length; index++) {
    const [time, cents] = points[index];
    if (time >= end) break;
    sum += cents;
    count++;
  }
  if (count >= 12) return { cents: Math.round(sum / count), resolution: 'hourly' };
  return priceAt(series, new Date((start + end) * 500));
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
