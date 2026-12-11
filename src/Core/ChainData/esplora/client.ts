import { z } from 'zod';
import type { PublicChainProviderId } from './consent';
import {
  esploraUrl,
  PUBLIC_CHAIN_PROVIDERS,
  type EsploraRoute,
  type PublicChainNetwork,
} from './contract';
import {
  ProviderUnavailableError,
  parseRetryAfter,
  throttleForOrigin,
  type Throttle,
} from './throttle';

/**
 * The one place the hosted build talks to a public Esplora server. Every URL comes from
 * `esploraUrl()` (fixed provider base plus a checked route); requests carry no credentials,
 * cookies or referrer, follow no redirects, time out, stop reading at a per-route size limit,
 * and pass through the provider's throttle. Callers validate the body with the contract schemas
 * via `getText`/`getJson`.
 */

/** The chain layer's `RpcFailureKind` values a public server can cause (same strings). */
export type PublicChainFailureKind =
  | 'backend-unavailable'
  | 'rate-limited'
  | 'timeout'
  | 'history-limit'
  | 'invalid-response'
  | 'lookup-failed'
  | 'conflicting-evidence';

/** Fixed, non-upstream messages: nothing a server sends is ever shown. */
const FAILURE_MESSAGES: Record<PublicChainFailureKind, string> = {
  'backend-unavailable': "Couldn't reach the public server.",
  'rate-limited': 'The public server asked to slow down. Try again later.',
  timeout: 'The public server did not respond in time.',
  'history-limit': 'This address has more history than the hosted version loads.',
  'invalid-response': 'The public server sent a reply that could not be used.',
  'lookup-failed': 'The public server could not answer this lookup.',
  'conflicting-evidence': 'The public server sent data that does not match the request.',
};

export class PublicChainError extends Error {
  constructor(
    readonly failure: PublicChainFailureKind,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(FAILURE_MESSAGES[failure]);
    this.name = 'PublicChainError';
  }
}

export function publicChainFailure(error: unknown): PublicChainFailureKind | undefined {
  return error instanceof PublicChainError ? error.failure : undefined;
}

/** Response body limits in bytes, per route kind. */
export const ESPLORA_MAX_RESPONSE_BYTES: Readonly<Record<EsploraRoute['kind'], number>> =
  Object.freeze({
    'tip-height': 64,
    'block-hash-at-height': 256,
    block: 64 * 1024,
    'block-status': 16 * 1024,
    // 8 MB of hex (the schema bound) plus a trailing newline.
    'tx-hex': 8_000_016,
    'tx-status': 16 * 1024,
    tx: 16 * 1024 * 1024,
    'tx-outspends': 16 * 1024 * 1024,
    scripthash: 16 * 1024,
    // A page holds up to 75 full transactions.
    'scripthash-txs': 32 * 1024 * 1024,
    'scripthash-txs-chain': 32 * 1024 * 1024,
    'scripthash-utxo': 1024 * 1024,
  });

export const ESPLORA_REQUEST_TIMEOUT_MS = 20_000;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface EsploraClientOptions {
  /** Injected in tests; defaults to the browser's `fetch`. */
  fetch?: FetchLike;
  /** Defaults to the shared throttle of the provider's origin. */
  throttle?: Throttle;
  timeoutMs?: number;
  maxResponseBytes?: Partial<Record<EsploraRoute['kind'], number>>;
}

/** Request settings: no cookies, no referrer, no cache, no redirects, no custom headers. */
export const ESPLORA_REQUEST_INIT: Readonly<RequestInit> = Object.freeze({
  method: 'GET',
  mode: 'cors',
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
  referrer: '',
  cache: 'no-store',
  redirect: 'error',
});

export class EsploraClient {
  private readonly fetchImpl: FetchLike;
  readonly throttle: Throttle;
  private readonly timeoutMs: number;
  private readonly limits: Readonly<Record<EsploraRoute['kind'], number>>;

  constructor(
    readonly provider: PublicChainProviderId,
    readonly network: PublicChainNetwork,
    options: EsploraClientOptions = {},
  ) {
    const entry = PUBLIC_CHAIN_PROVIDERS[provider];
    if (!entry?.baseUrls[network]) throw new Error('Unknown public chain provider or network.');
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.throttle = options.throttle ?? throttleForOrigin(entry.origin);
    this.timeoutMs = options.timeoutMs ?? ESPLORA_REQUEST_TIMEOUT_MS;
    this.limits = { ...ESPLORA_MAX_RESPONSE_BYTES, ...options.maxResponseBytes };
  }

  /** GET a text route and validate it; schema failures become `invalid-response`. */
  async getText<T>(route: EsploraRoute, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
    return parseWith(schema, await this.request(route, signal));
  }

  /** GET a JSON route and validate it; malformed JSON and schema failures are `invalid-response`. */
  async getJson<T>(route: EsploraRoute, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
    const text = await this.request(route, signal);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new PublicChainError('invalid-response');
    }
    return parseWith(schema, value);
  }

  private async request(route: EsploraRoute, signal?: AbortSignal): Promise<string> {
    const url = esploraUrl(this.provider, this.network, route);
    try {
      return await this.throttle.run(
        () => this.fetchOnce(url, this.limits[route.kind], signal),
        signal,
      );
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (error instanceof PublicChainError) throw error;
      if (error instanceof ProviderUnavailableError)
        throw new PublicChainError('rate-limited', 429);
      throw new PublicChainError('backend-unavailable');
    }
  }

  private async fetchOnce(url: string, maxBytes: number, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    const forward = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', forward, { once: true });
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          ...ESPLORA_REQUEST_INIT,
          signal: controller.signal,
        });
      } catch {
        if (signal?.aborted) throw signal.reason;
        throw new PublicChainError(timedOut ? 'timeout' : 'backend-unavailable');
      }
      if (response.type === 'opaque' || response.type === 'opaqueredirect' || response.redirected)
        throw new PublicChainError('backend-unavailable');
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        throw statusError(response);
      }
      try {
        return await readBounded(response, maxBytes);
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        if (error instanceof PublicChainError) throw error;
        throw new PublicChainError(timedOut ? 'timeout' : 'backend-unavailable');
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forward);
    }
  }
}

function parseWith<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new PublicChainError('invalid-response');
  return parsed.data;
}

function statusError(response: Response): PublicChainError {
  const { status } = response;
  if (status === 429)
    return new PublicChainError(
      'rate-limited',
      429,
      parseRetryAfter(response.headers.get('retry-after'), Date.now()),
    );
  if (status === 404 || status === 400) return new PublicChainError('lookup-failed', status);
  if (status === 408 || status === 504) return new PublicChainError('timeout', status);
  if (status >= 500) return new PublicChainError('backend-unavailable', status);
  return new PublicChainError('invalid-response', status);
}

/** Read at most `maxBytes` of the body as strict UTF-8; a longer body is `invalid-response`. */
async function readBounded(response: Response, maxBytes: number): Promise<string> {
  const declared = response.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw new PublicChainError('invalid-response');
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const body = response.body;
  if (!body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new PublicChainError('invalid-response');
    return decodeOrFail(decoder, bytes);
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel().catch(() => undefined);
      throw new PublicChainError('invalid-response');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return decodeOrFail(decoder, bytes);
}

function decodeOrFail(decoder: TextDecoder, bytes: Uint8Array): string {
  try {
    return decoder.decode(bytes);
  } catch {
    throw new PublicChainError('invalid-response');
  }
}
