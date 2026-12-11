import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { fakeServer, instantThrottle, manualClock } from '../../../../tests/fixtures/esploraServer';
import { EsploraClient, PublicChainError, publicChainFailure, type FetchLike } from './client';
import {
  esploraHeightTextSchema,
  esploraScriptHashStatsSchema,
  type EsploraScriptHash,
} from './contract';
import { Throttle } from './throttle';

// Synthetic responses only; no real network.
const BASE = 'https://blockstream.info/testnet4/api';
const SCRIPT_HASH = 'a'.repeat(64) as EsploraScriptHash;
const stats = {
  chain_stats: {
    funded_txo_count: 1,
    funded_txo_sum: 5,
    spent_txo_count: 0,
    spent_txo_sum: 0,
    tx_count: 1,
  },
  mempool_stats: {
    funded_txo_count: 0,
    funded_txo_sum: 0,
    spent_txo_count: 0,
    spent_txo_sum: 0,
    tx_count: 0,
  },
};

function client(fetch: FetchLike, options: { throttle?: Throttle; timeoutMs?: number } = {}) {
  return new EsploraClient('blockstream', 'testnet4', {
    fetch,
    throttle: options.throttle ?? instantThrottle(),
    timeoutMs: options.timeoutMs,
  });
}

async function failureOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(PublicChainError);
    return publicChainFailure(error);
  }
  throw new Error('Expected a failure.');
}

describe('Esplora client requests', () => {
  it('requests only the fixed route URL, without credentials, referrer, cache or redirects', async () => {
    const server = fakeServer(BASE, { '/blocks/tip/height': '1234\n' });
    await expect(
      client(server.fetch).getText({ kind: 'tip-height' }, esploraHeightTextSchema),
    ).resolves.toBe(1234);
    expect(server.calls).toHaveLength(1);
    const [{ url, init }] = server.calls;
    expect(url).toBe(`${BASE}/blocks/tip/height`);
    expect(init).toMatchObject({
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      referrer: '',
      cache: 'no-store',
      redirect: 'error',
    });
    expect(init.headers).toBeUndefined();
    expect(init.body).toBeUndefined();
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('refuses unknown providers and networks before any request', () => {
    const server = fakeServer(BASE, {});
    expect(
      () => new EsploraClient('other' as 'blockstream', 'testnet4', { fetch: server.fetch }),
    ).toThrow();
    expect(
      () => new EsploraClient('blockstream', 'signet' as 'testnet4', { fetch: server.fetch }),
    ).toThrow();
    expect(server.calls).toHaveLength(0);
  });

  it('validates JSON bodies with the given schema', async () => {
    const server = fakeServer(BASE, {
      [`/scripthash/${SCRIPT_HASH}`]: stats,
    });
    await expect(
      client(server.fetch).getJson(
        { kind: 'scripthash', scriptHash: SCRIPT_HASH },
        esploraScriptHashStatsSchema,
      ),
    ).resolves.toEqual(stats);
  });

  it('rejects malformed JSON and schema mismatches as invalid responses', async () => {
    const broken = fakeServer(BASE, { [`/scripthash/${SCRIPT_HASH}`]: '{"chain_stats":' });
    expect(
      await failureOf(
        client(broken.fetch).getJson(
          { kind: 'scripthash', scriptHash: SCRIPT_HASH },
          esploraScriptHashStatsSchema,
        ),
      ),
    ).toBe('invalid-response');
    const wrong = fakeServer(BASE, { '/blocks/tip/height': 'tall' });
    expect(
      await failureOf(client(wrong.fetch).getText({ kind: 'tip-height' }, esploraHeightTextSchema)),
    ).toBe('invalid-response');
  });

  it('maps HTTP and transport failures to fixed kinds without upstream text', async () => {
    const cases: Array<[number, string]> = [
      [404, 'lookup-failed'],
      [400, 'lookup-failed'],
      [502, 'backend-unavailable'],
      [503, 'backend-unavailable'],
      [504, 'timeout'],
      [418, 'invalid-response'],
    ];
    for (const [status, kind] of cases) {
      const server = fakeServer(BASE, {
        '/blocks/tip/height': { status, body: '<script>x</script>' },
      });
      const error = await client(server.fetch)
        .getText({ kind: 'tip-height' }, esploraHeightTextSchema)
        .catch((e: unknown) => e);
      expect(publicChainFailure(error)).toBe(kind);
      expect((error as Error).message).not.toContain('script');
    }
    const offline: FetchLike = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await failureOf(client(offline).getText({ kind: 'tip-height' }, z.string()))).toBe(
      'backend-unavailable',
    );
  });

  it('refuses redirected and opaque responses', async () => {
    const redirected: FetchLike = async () => {
      const response = new Response('1');
      Object.defineProperty(response, 'redirected', { value: true });
      return response;
    };
    expect(await failureOf(client(redirected).getText({ kind: 'tip-height' }, z.string()))).toBe(
      'backend-unavailable',
    );
    const opaque: FetchLike = async () => {
      const response = new Response('1');
      Object.defineProperty(response, 'type', { value: 'opaque' });
      return response;
    };
    expect(await failureOf(client(opaque).getText({ kind: 'tip-height' }, z.string()))).toBe(
      'backend-unavailable',
    );
  });
});

describe('Esplora client size limits', () => {
  it('rejects a declared oversized reply before reading it', async () => {
    const server = fakeServer(BASE, {
      '/blocks/tip/height': new Response('1', { headers: { 'content-length': '100000' } }),
    });
    expect(await failureOf(client(server.fetch).getText({ kind: 'tip-height' }, z.string()))).toBe(
      'invalid-response',
    );
  });

  it('stops reading a streamed reply at the route limit', async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(16).fill(0x31));
      },
    });
    const server = fakeServer(BASE, { '/blocks/tip/height': new Response(endless) });
    expect(await failureOf(client(server.fetch).getText({ kind: 'tip-height' }, z.string()))).toBe(
      'invalid-response',
    );
    expect(pulled).toBeLessThan(10);
  });

  it('rejects an oversized JSON page under its own limit', async () => {
    const big = JSON.stringify(stats) + ' '.repeat(20 * 1024);
    const server = fakeServer(BASE, { [`/scripthash/${SCRIPT_HASH}`]: new Response(big) });
    expect(
      await failureOf(
        client(server.fetch).getJson(
          { kind: 'scripthash', scriptHash: SCRIPT_HASH },
          esploraScriptHashStatsSchema,
        ),
      ),
    ).toBe('invalid-response');
  });

  it('rejects bodies that are not UTF-8', async () => {
    const server = fakeServer(BASE, {
      '/blocks/tip/height': new Response(new Uint8Array([0x31, 0xff, 0xfe])),
    });
    expect(await failureOf(client(server.fetch).getText({ kind: 'tip-height' }, z.string()))).toBe(
      'invalid-response',
    );
  });
});

describe('Esplora client timeouts and aborts', () => {
  const hanging: FetchLike = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      );
    });

  it('times out a request that does not answer', async () => {
    expect(
      await failureOf(
        client(hanging, { timeoutMs: 5 }).getText({ kind: 'tip-height' }, z.string()),
      ),
    ).toBe('timeout');
  });

  it("rejects with the caller's abort reason", async () => {
    const controller = new AbortController();
    const pending = client(hanging).getText({ kind: 'tip-height' }, z.string(), controller.signal);
    const reason = new Error('closed');
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });
});

describe('Esplora client rate limits', () => {
  it('retries after a 429 with Retry-After and then succeeds', async () => {
    const clock = manualClock();
    const throttle = new Throttle({ minSpacingMs: 0, clock });
    const startedAt: number[] = [];
    let calls = 0;
    const server = fakeServer(BASE, {
      '/blocks/tip/height': () => {
        startedAt.push(clock.now());
        return calls++ === 0 ? { status: 429, headers: { 'retry-after': '3' } } : '77';
      },
    });
    await expect(
      client(server.fetch, { throttle }).getText({ kind: 'tip-height' }, esploraHeightTextSchema),
    ).resolves.toBe(77);
    expect(startedAt[1] - startedAt[0]).toBeGreaterThanOrEqual(3_000);
  });

  it('ends as rate-limited with a clear unavailable state, then fails fast', async () => {
    const clock = manualClock();
    const throttle = new Throttle({ minSpacingMs: 0, maxRetries: 1, cooldownMs: 120_000, clock });
    const server = fakeServer(BASE, {
      '/blocks/tip/height': { status: 429, headers: { 'retry-after': '1' } },
    });
    const esplora = client(server.fetch, { throttle });
    expect(await failureOf(esplora.getText({ kind: 'tip-height' }, z.string()))).toBe(
      'rate-limited',
    );
    expect(server.calls).toHaveLength(2);
    expect(throttle.state()).toEqual({ kind: 'unavailable', until: clock.now() + 120_000 });

    const error = await esplora
      .getText({ kind: 'tip-height' }, z.string())
      .catch((e: unknown) => e);
    expect(publicChainFailure(error)).toBe('rate-limited');
    expect((error as PublicChainError).status).toBe(429);
    expect(server.calls).toHaveLength(2);
  });
});
