// The price series cached inside the encrypted workspace (`view.prices`). It is disposable
// public data: a malformed or newer cache is dropped on load instead of blocking the workspace.

import { z } from 'zod';
import type { FiatCurrency } from '../tradeDraft';
import {
  MAX_PRICE_CENTS,
  MAX_PRICE_POINTS,
  MAX_PRICE_TIME,
  MIN_PRICE_TIME,
  type PriceSeries,
} from './priceSeries';

export const PRICE_CACHE_VERSION = 1;

export interface PriceCache {
  version: typeof PRICE_CACHE_VERSION;
  /** At most one series per currency. */
  series: PriceSeries[];
}

const seriesSchema = z.object({
  currency: z.enum(['EUR', 'USD', 'CHF', 'GBP']),
  source: z.enum(['mempool', 'mempool.space', 'mempool-json', 'kraken-ohlcvt', 'date-price']),
  fetchedAt: z.iso.datetime({ offset: true }),
  points: z
    .array(
      z.tuple([
        z.number().int().min(MIN_PRICE_TIME).max(MAX_PRICE_TIME),
        z.number().int().min(1).max(MAX_PRICE_CENTS),
      ]),
    )
    .min(1)
    .max(MAX_PRICE_POINTS)
    .refine(
      (points) => points.every((point, index) => index === 0 || points[index - 1][0] < point[0]),
      'Price points are in ascending time order.',
    ),
});

const cacheSchema = z
  .object({
    version: z.literal(PRICE_CACHE_VERSION),
    series: z.array(seriesSchema).max(4),
  })
  .refine(
    (cache) => new Set(cache.series.map((series) => series.currency)).size === cache.series.length,
    'One price series per currency.',
  );

/** Validates a cached price series; anything invalid or of another version reads as absent. */
export const priceCacheSchema = cacheSchema.optional().catch(undefined) as z.ZodType<
  PriceCache | undefined
>;

type WithPrices = { view: { prices?: PriceCache } };

/** The cached series for `currency`, if any. */
export function workspacePriceSeries(
  workspace: WithPrices,
  currency: FiatCurrency,
): PriceSeries | undefined {
  return workspace.view.prices?.series.find((series) => series.currency === currency);
}

/** Stores `series`, replacing the cached series of the same currency. */
export function withPriceSeries<T extends WithPrices>(workspace: T, series: PriceSeries): T {
  const parsed = seriesSchema.parse(series);
  const others = workspace.view.prices?.series.filter((item) => item.currency !== series.currency);
  return {
    ...workspace,
    view: {
      ...workspace.view,
      prices: { version: PRICE_CACHE_VERSION, series: [...(others ?? []), parsed] },
    },
  };
}
