import http from 'node:http';
import type net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app';
import { loadConfig, loadNetworkConfig } from './config';
import { MempoolPriceClient, PRICE_CACHE_MS } from './prices';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: http.Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return (server.address() as net.AddressInfo).port;
}

const SERIES = JSON.stringify({
  prices: [
    { time: 1_700_006_400, EUR: 34_000, USD: 37_000 },
    { time: 1_700_002_800, EUR: 33_900, USD: 36_900 },
  ],
  exchangeRates: { USDEUR: 0.92 },
});

async function mempool(handler?: (req: http.IncomingMessage, res: http.ServerResponse) => void) {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? '');
    if (handler) return handler(req, res);
    res.setHeader('content-type', 'application/json');
    res.end(SERIES);
  });
  const port = await listen(server);
  return { requests, base: `http://127.0.0.1:${port}/mempool/` };
}

const network = (env: NodeJS.ProcessEnv = {}) =>
  loadNetworkConfig('testnet4', {
    BITCOIN_RPC_URL: 'http://127.0.0.1:48332',
    BITCOIN_RPC_USER: 'test',
    BITCOIN_RPC_PASSWORD: 'secret',
    FULCRUM_HOST: '127.0.0.1',
    FULCRUM_PORT: '51001',
    UPSTREAM_REQUEST_TIMEOUT_MS: '300',
    ...env,
  });

async function app(env: NodeJS.ProcessEnv = {}) {
  const created = createApp(loadConfig({}, { testnet4: network(env) }), { staticDirectory: false });
  const server = http.createServer(created.app);
  cleanups.push(() => created.close());
  const port = await listen(server);
  return (path: string) => fetch(`http://127.0.0.1:${port}${path}`);
}

describe('mempool price configuration', () => {
  it('reads MAPYOURSATS_MEMPOOL_URL with the CHAINGRAPH_ fallback and keeps a path prefix', () => {
    expect(network({ MAPYOURSATS_MEMPOOL_URL: 'https://mempool.example/mempool' }).mempoolUrl).toBe(
      'https://mempool.example/mempool/',
    );
    expect(network({ CHAINGRAPH_MEMPOOL_URL: 'http://10.0.0.2:3006' }).mempoolUrl).toBe(
      'http://10.0.0.2:3006/',
    );
    expect(network().mempoolUrl).toBeUndefined();
  });

  it.each([
    'ftp://mempool.example',
    'https://user:pw@mempool.example',
    'https://m.example/?x=1',
    'not a url',
  ])('rejects %s', (value) => {
    expect(() => network({ MAPYOURSATS_MEMPOOL_URL: value })).toThrow('MAPYOURSATS_MEMPOOL_URL');
  });
});

describe('GET /api/prices', () => {
  it('says clearly when prices are not configured', async () => {
    const get = await app();
    const response = await get('/api/prices?network=testnet4&currency=EUR');
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'prices_not_configured' });
    expect(await (await get('/api/networks')).json()).not.toHaveProperty('priceNetworks');
  });

  it('proxies the whole series once and serves repeats from memory', async () => {
    const upstream = await mempool();
    const get = await app({ MAPYOURSATS_MEMPOOL_URL: upstream.base });
    expect(await (await get('/api/networks')).json()).toMatchObject({
      priceNetworks: ['testnet4'],
    });
    const first = await get('/api/prices?network=testnet4&currency=EUR');
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(await first.text()).toBe(SERIES);
    await get('/api/prices?network=testnet4&currency=EUR');
    expect(upstream.requests).toEqual(['/mempool/api/v1/historical-price?currency=EUR']);
  });

  it('validates the network and currency before contacting mempool', async () => {
    const upstream = await mempool();
    const get = await app({ MAPYOURSATS_MEMPOOL_URL: upstream.base });
    expect((await get('/api/prices?network=mainnet&currency=EUR')).status).toBe(404);
    expect((await get('/api/prices?network=testnet4&currency=PLN')).status).toBe(400);
    expect((await get('/api/prices?network=testnet4&currency=EUR&timestamp=1')).status).toBe(200);
    expect(upstream.requests).toEqual(['/mempool/api/v1/historical-price?currency=EUR']);
  });

  it('reports an unexpected body or upstream failure without passing it on', async () => {
    const upstream = await mempool((_req, res) => {
      res.statusCode = 500;
      res.end('secret upstream detail');
    });
    const get = await app({ MAPYOURSATS_MEMPOOL_URL: upstream.base });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await get('/api/prices?network=testnet4&currency=EUR');
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('secret');
  });
});

describe('MempoolPriceClient', () => {
  it('enforces the size limit while reading', async () => {
    const upstream = await mempool((_req, res) => {
      res.write('{"prices":[');
      res.end(`${'{"time":1,"EUR":1},'.repeat(200)}{"time":2,"EUR":2}]}`);
    });
    const client = new MempoolPriceClient({
      baseUrl: upstream.base,
      timeoutMs: 1000,
      maxBytes: 1024,
    });
    await expect(client.historical('EUR')).rejects.toMatchObject({ status: 413 });
  });

  it('times out a stalled upstream', async () => {
    const upstream = await mempool(() => {});
    const client = new MempoolPriceClient({
      baseUrl: upstream.base,
      timeoutMs: 50,
      maxBytes: 1024,
    });
    await expect(client.historical('EUR')).rejects.toMatchObject({ status: 504 });
  });

  it('rejects a body without a price list and refetches after the cache expires', async () => {
    let body = '{"nope":true}';
    const upstream = await mempool((_req, res) => res.end(body));
    let now = 0;
    const client = new MempoolPriceClient({
      baseUrl: upstream.base,
      timeoutMs: 1000,
      maxBytes: 4096,
      now: () => now,
    });
    await expect(client.historical('USD')).rejects.toMatchObject({ status: 502 });
    body = SERIES;
    await client.historical('USD');
    await client.historical('USD');
    now += PRICE_CACHE_MS + 1;
    await client.historical('USD');
    expect(upstream.requests).toHaveLength(3);
  });
});
