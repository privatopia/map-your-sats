// Fetches the whole historical price series from the backend, which proxies the
// configured private or public mempool instance. No trade date is sent: the series is fetched in one request and looked up
// locally.

import type { Network } from '../../../Bitcoin/index';
import type { FiatCurrency } from '../tradeDraft';
import { parseMempoolPrices, type PriceSeries } from './priceSeries';
import { HOSTED_MODE } from '../../../../buildMode';

export class PriceHistoryError extends Error {
  constructor(
    readonly code: 'not-configured' | 'unavailable',
    message: string,
  ) {
    super(message);
    this.name = 'PriceHistoryError';
  }
}

export async function fetchPriceHistory(
  network: Network,
  currency: FiatCurrency,
  options: { signal?: AbortSignal; fetch?: typeof fetch; now?: () => Date } = {},
): Promise<PriceSeries> {
  // The hosted build has no backend to proxy a mempool instance; price files still import.
  if (HOSTED_MODE)
    throw new PriceHistoryError(
      'unavailable',
      'Browser-only mode cannot refresh prices. Import a price file instead.',
    );
  const query = new URLSearchParams({ network, currency });
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(`/api/prices?${query}`, { signal: options.signal });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new PriceHistoryError('unavailable', 'Could not load price history from the backend.');
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { code?: string };
    if (body.code === 'price_history_missing')
      throw new PriceHistoryError(
        'unavailable',
        'The configured mempool has no historical price endpoint. Import a price file to see past market prices.',
      );
    if (body.code === 'prices_not_configured')
      throw new PriceHistoryError(
        'not-configured',
        `Price history is not set up for ${network}. Set MAPYOURSATS_MEMPOOL_URL in its network file.`,
      );
    throw new PriceHistoryError('unavailable', 'Could not load price history from mempool.');
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new PriceHistoryError('unavailable', 'The price history could not be read.');
  }
  let points: PriceSeries['points'];
  try {
    points = parseMempoolPrices(body, currency);
  } catch (error) {
    throw new PriceHistoryError('unavailable', (error as Error).message);
  }
  return {
    currency,
    source:
      response.headers.get('X-Price-Source') === 'mempool.space' ? 'mempool.space' : 'mempool',
    fetchedAt: (options.now?.() ?? new Date()).toISOString(),
    points,
  };
}
