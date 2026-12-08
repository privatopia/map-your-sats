import { SafeError } from './errors';

/** Currencies the price endpoint passes to mempool. */
export const PRICE_CURRENCIES = ['EUR', 'USD', 'CHF', 'GBP'] as const;
export type PriceCurrency = (typeof PRICE_CURRENCIES)[number];

/** How long a fetched series is served from memory. Prices are public, not user data. */
export const PRICE_CACHE_MS = 10 * 60_000;

export interface MempoolPriceOptions {
  /** Base URL selected by the network’s price configuration. */
  baseUrl: string;
  timeoutMs: number;
  maxBytes: number;
  fetch?: typeof fetch;
  now?: () => number;
}

/** Reads `response` as text, aborting once it exceeds `maxBytes`. */
export async function boundedText(
  response: Response,
  maxBytes: number,
  sizeError = 'Price history exceeds the size limit',
): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new SafeError(sizeError, 413);
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new SafeError(sizeError, 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Whole-series historical prices from one mempool instance: `GET /api/v1/historical-price`
 * with only a currency. The body is checked for the expected shape and passed through
 * unchanged; the browser parses it. One series per currency is kept for a short time so a
 * page reload does not refetch it, and concurrent requests share one upstream call.
 */
export class MempoolPriceClient {
  private readonly cache = new Map<PriceCurrency, { expires: number; body: string }>();
  private readonly pending = new Map<PriceCurrency, Promise<string>>();
  constructor(private readonly options: MempoolPriceOptions) {}

  async historical(currency: unknown, signal?: AbortSignal): Promise<string> {
    if (typeof currency !== 'string' || !PRICE_CURRENCIES.includes(currency as PriceCurrency))
      throw new SafeError('Specify a supported currency: EUR, USD, CHF or GBP', 400);
    const code = currency as PriceCurrency;
    const now = (this.options.now ?? Date.now)();
    const cached = this.cache.get(code);
    if (cached && cached.expires > now) return cached.body;
    let request = this.pending.get(code);
    if (!request) {
      request = this.load(code).finally(() => this.pending.delete(code));
      this.pending.set(code, request);
    }
    if (!signal) return request;
    return Promise.race([
      request,
      new Promise<never>((_, reject) => {
        if (signal.aborted) reject(new SafeError('Request cancelled', 408));
        signal.addEventListener('abort', () => reject(new SafeError('Request cancelled', 408)), {
          once: true,
        });
      }),
    ]);
  }

  private async load(currency: PriceCurrency): Promise<string> {
    const url = new URL('api/v1/historical-price', this.options.baseUrl);
    url.searchParams.set('currency', currency);
    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(url, {
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      throw (error as Error)?.name === 'TimeoutError'
        ? new SafeError('Price history request timed out', 504)
        : new SafeError('Price history is unavailable', 502);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 404)
        throw new SafeError(
          'The configured mempool returned 404 for historical prices.',
          502,
          'price_history_missing',
        );
      throw new SafeError('Price history is unavailable', 502);
    }
    const body = await boundedText(response, this.options.maxBytes);
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new SafeError('Price history is not valid JSON', 502);
    }
    const prices = (parsed as { prices?: unknown })?.prices;
    if (!Array.isArray(prices) || prices.some((entry) => typeof entry?.time !== 'number'))
      throw new SafeError('Price history has an unexpected shape', 502);
    this.cache.set(currency, {
      expires: (this.options.now ?? Date.now)() + PRICE_CACHE_MS,
      body,
    });
    return body;
  }
}
