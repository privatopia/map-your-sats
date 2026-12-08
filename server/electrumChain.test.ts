import type { Request, Response as ExpressResponse } from 'express';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { addressToScriptHash } from '../src/Core/Bitcoin/scripts';
import { address, Transaction } from 'bitcoinjs-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app';
import { loadConfig, loadNetworkConfig } from './config';
import { ElectrumClient } from './electrum';
import { parseVerboseTransaction } from '../src/Core/ChainData/verboseTransaction';

const genesis = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';
const block = 'b'.repeat(64);
const env = {
  MAPYOURSATS_CHAIN_SOURCE: 'electrum',
  FULCRUM_HOST: 'electrum.invalid',
  FULCRUM_TLS: 'true',
  FULCRUM_PORT: '50002',
  MAPYOURSATS_MEMPOOL_URL: 'https://mempool.invalid/local/',
};
const tx = new Transaction();
tx.addInput(new Uint8Array(32).fill(1), 0);
tx.addOutput(new Uint8Array([0, 20, ...new Uint8Array(20).fill(2)]), 100000n);
const id = tx.getId();
const placement = {
  confirmed: true,
  block_hash: block,
  block_height: 850000,
  block_time: 1720000000,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fixture(overrides: Record<string, string | object> = {}, publicPrices = false) {
  const bodies: Record<string, string | object> = {
    'block-height/0': genesis,
    'blocks/tip/height': '850001',
    ['tx/' + id + '/status']: placement,
    'block-height/850000': block,
    ['block/' + block + '/status']: { in_best_chain: true },
    ['block/' + block]: { id: block, height: 850000, timestamp: placement.block_time },
    'v1/historical-price': { prices: [{ time: 1720000000, EUR: 50000 }] },
    ...overrides,
  };
  const upstream = vi.fn(async (url: URL, options: RequestInit) => {
    expect(options.redirect).toBe('error');
    expect(options.signal).toBeInstanceOf(AbortSignal);
    if (publicPrices) {
      expect(url.href).toBe('https://mempool.space/api/v1/historical-price?currency=EUR');
      expect(options.headers).toEqual({ accept: 'application/json' });
      return Response.json({ prices: [{ time: 1720000000, EUR: 50000 }] });
    }
    expect(url.origin).toBe('https://mempool.invalid');
    const value = bodies[url.pathname.replace(/^\/local\/api\//, '')];
    if (value === undefined) return new Response('', { status: 404 });
    return new Response(typeof value === 'string' ? value : JSON.stringify(value));
  });
  vi.stubGlobal('fetch', upstream);
  const calls = vi
    .spyOn(ElectrumClient.prototype, 'call')
    .mockImplementation(async (method, params, expectedGenesis) => {
      expect(expectedGenesis).toBe(genesis);
      if (method === 'server.version') return ['fixture', '1.4'];
      if (method === 'server.ping') return null;
      if (method === 'blockchain.headers.subscribe')
        return { height: 850001, hex: 'ab'.repeat(80) };
      if (method === 'blockchain.scripthash.get_balance')
        return { confirmed: 1000, unconfirmed: -250 };
      if (method === 'blockchain.transaction.get') {
        expect(params).toEqual([id, false]);
        return tx.toHex();
      }
      return [];
    });
  const { app, close } = createApp(
    loadConfig(
      {},
      {
        mainnet: loadNetworkConfig(
          'mainnet',
          publicPrices ? { ...env, MAPYOURSATS_PRICE_PROVIDER: 'mempool.space' } : env,
        ),
      },
    ),
    {
      staticDirectory: false,
    },
  );
  type Body = { result?: unknown; connected?: boolean; height?: number; error?: string };
  const headers = new Headers();
  async function route(path: string, body?: unknown, query = {}) {
    const layer = app.router.stack.find(
      (entry: { route?: { path?: string } }) => entry.route?.path === path,
    )?.route;
    if (!layer) throw new Error('Missing route');
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      body: undefined as Body | undefined,
      setHeader: (name: string, value: string) => {
        headers.set(name, value);
      },
      status: () => res,
      type: () => res,
      json: (body: Body) => {
        res.body = body;
        res.headersSent = true;
        res.emit('close');
      },
      send: (raw: string) => {
        res.body = JSON.parse(raw);
        res.headersSent = true;
        res.emit('close');
      },
    });
    await layer.stack[0].handle(
      { query: { network: 'mainnet', ...query }, body, is: () => true } as unknown as Request,
      res as unknown as ExpressResponse,
      () => {
        throw new Error('Unexpected middleware fallback');
      },
    );
    return res.body!;
  }
  const rpc = (method: string, params: unknown[], target = 'electrum') =>
    route('/api/rpc', { network: 'mainnet', target, method, params });
  return { route, rpc, close, calls, upstream, headers };
}

describe('explicit Electrum mainnet backend', () => {
  it('requires explicit own mainnet TLS services, and leaves Core authentication required for the default', () => {
    expect(loadNetworkConfig('mainnet', env).coreUrl).toBeUndefined();
    for (const change of [
      { MAPYOURSATS_CHAIN_SOURCE: 'other' },
      { MAPYOURSATS_CHAIN_SOURCE: 'core' },
      { FULCRUM_TLS: 'false' },
      { MAPYOURSATS_MEMPOOL_URL: 'http://local.invalid/' },
      { MAPYOURSATS_USE_TXOSPENDERINDEX: 'true' },
    ])
      expect(() => loadNetworkConfig('mainnet', { ...env, ...change })).toThrow();
    expect(() => loadNetworkConfig('testnet4', env)).toThrow();
  });
  it('distinguishes a missing historical price route from an offline mempool', async () => {
    const f = fixture();
    const previous = globalThis.fetch;
    vi.stubGlobal('fetch', (url: URL, init: RequestInit) =>
      url.pathname.endsWith('/historical-price')
        ? Promise.resolve(new Response('', { status: 404 }))
        : previous(url, init),
    );
    try {
      expect(await f.route('/api/prices', undefined, { currency: 'EUR' })).toMatchObject({
        code: 'price_history_missing',
      });
    } finally {
      f.close();
    }
  });
  it('loads the public market history without contacting chain services or forwarding workspace parameters', async () => {
    const f = fixture({}, true);
    try {
      const body = await f.route('/api/prices', undefined, {
        currency: 'EUR',
        timestamp: 123,
        address: 'unused',
      });
      expect(body).toMatchObject({ prices: [{ EUR: 50000 }] });
      expect(f.headers.get('X-Price-Source')).toBe('mempool.space');
      expect(f.upstream).toHaveBeenCalledTimes(1);
      expect(f.calls).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  });
  it('keeps status and balance checks available when the private mempool service is down', async () => {
    const f = fixture();
    f.upstream.mockImplementation(async () => new Response('', { status: 503 }));
    try {
      const balance = await f.rpc('blockchain.scripthash.get_balance', ['e'.repeat(64)]);
      const status = await f.route('/api/status');
      expect({ status, balance }).toEqual({
        status: { network: 'mainnet', connected: true, height: 850001 },
        balance: { result: { confirmed: 1000, unconfirmed: -250 } },
      });
      expect(f.upstream).not.toHaveBeenCalled();
      expect((await f.rpc('blockchain.transaction.get', [id])).result).toBe(tx.toHex());
    } finally {
      f.close();
    }
  });
  it('loads verified mainnet prices independently of Electrum availability', async () => {
    const f = fixture();
    f.calls.mockRejectedValue(new Error('Synthetic Electrum offline'));
    try {
      expect(await f.route('/api/status')).toMatchObject({ connected: false });
      f.calls.mockClear();
      expect(await f.route('/api/prices', undefined, { currency: 'EUR' })).toMatchObject({
        prices: [{ time: 1720000000, EUR: 50000 }],
      });
      expect(f.calls).not.toHaveBeenCalled();
      const paths = f.upstream.mock.calls.map(([url]) => url.pathname);
      expect(paths.slice(-2)).toEqual([
        '/local/api/block-height/0',
        '/local/api/v1/historical-price',
      ]);
    } finally {
      f.close();
    }
  });

  it('rejects prices from a mempool instance serving the wrong genesis', async () => {
    const f = fixture({ 'block-height/0': '0'.repeat(64) });
    try {
      expect(await f.route('/api/prices', undefined, { currency: 'EUR' })).toHaveProperty('error');
      expect(f.upstream.mock.calls.map(([url]) => url.pathname)).toEqual([
        '/local/api/block-height/0',
      ]);
      expect(f.calls).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  });

  it('serves the status, address lookup, validated raw transaction, block height and price routes without Core credentials', async () => {
    const f = fixture();
    try {
      expect(await f.route('/api/status')).toMatchObject({ connected: true, height: 850001 });
      expect(await f.rpc('blockchain.scripthash.get_history', ['e'.repeat(64)])).toEqual({
        result: [],
      });
      expect(await f.rpc('getrawtransaction', [id, 2], 'core')).toMatchObject({
        error: expect.any(String),
      });
      const { result } = await f.rpc('blockchain.transaction.get', [id, true]);
      expect(result).toMatchObject({
        confirmed: true,
        blockheight: 850000,
        blocktime: 1720000000,
        confirmations: 2,
        txid: id,
      });
      expect(parseVerboseTransaction(result)).toMatchObject({
        vin: [{ txid: '01'.repeat(32), vout: 0 }],
        vout: [{ n: 0, value: 0.001 }],
        status: { kind: 'confirmed', blocktime: 1720000000 },
      });
      expect(await f.rpc('getblockheader', [block, true], 'core')).toEqual({
        result: { hash: block, height: 850000, confirmations: 2 },
      });
      expect(await f.route('/api/prices', undefined, { currency: 'EUR' })).toMatchObject({
        prices: [{ EUR: 50000 }],
      });
    } finally {
      f.close();
    }
  });
  it.each([true, false])(
    'checks canonical block membership before correcting a mismatched transaction height (included %s)',
    async (included) => {
      const f = fixture({
        ['tx/' + id + '/status']: { ...placement, block_height: 849999, block_time: 1 },
        'block-height/849999': 'c'.repeat(64),
        ['block/' + block + '/txids']: included ? [id] : ['d'.repeat(64)],
      });
      try {
        const response = await f.rpc('blockchain.transaction.get', [id, true]);
        if (included)
          expect(response.result).toMatchObject({
            txid: id,
            blockheight: 850000,
            blocktime: placement.block_time,
            confirmations: 2,
          });
        else expect(response).toHaveProperty('error');
      } finally {
        f.close();
      }
    },
  );
  it('checks both network identities before a lookup that uses mempool', async () => {
    const f = fixture({ 'block-height/0': 'f'.repeat(64) });
    try {
      expect(await f.rpc('blockchain.transaction.get', [id, true])).toHaveProperty('error');
      expect(f.calls).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  });
  it('serves a verbose transaction from the verified mempool instance while Electrum is down', async () => {
    const f = fixture({ ['tx/' + id + '/hex']: tx.toHex() });
    f.calls.mockRejectedValue(new Error('synthetic-private-data'));
    try {
      const body = await f.rpc('blockchain.transaction.get', [id, true]);
      expect(body.result).toMatchObject({ txid: id, confirmed: true, blockheight: 850000 });
      expect(JSON.stringify(body)).not.toContain('synthetic-private-data');
    } finally {
      f.close();
    }
  });
  it('holds a verified mempool identity briefly, never the lookups themselves', async () => {
    const f = fixture();
    try {
      for (let i = 0; i < 2; i++)
        expect((await f.rpc('blockchain.transaction.get', [id, true])).result).toMatchObject({
          txid: id,
        });
      const paths = f.upstream.mock.calls.map(([url]) => url.pathname);
      expect(paths.filter((path) => path.endsWith('/block-height/0'))).toHaveLength(1);
      expect(paths.filter((path) => path.endsWith(id + '/status'))).toHaveLength(2);
      expect(
        f.calls.mock.calls.filter(([method]) => method === 'blockchain.transaction.get'),
      ).toHaveLength(2);
    } finally {
      f.close();
    }
  });
  it('recovers the address history, verified bytes and active placement using the configured mempool after a rejected read', async () => {
    const endpoint = address.fromOutputScript(tx.outs[0].script);
    const script = addressToScriptHash(endpoint, 'mainnet');
    const f = fixture({
      ['address/' + endpoint]: { chain_stats: { tx_count: 1 }, mempool_stats: { tx_count: 0 } },
      ['address/' + endpoint + '/txs']: [{ txid: id, status: placement }],
      ['tx/' + id + '/hex']: tx.toHex(),
      ['tx/' + id]: { txid: id, status: placement },
    });
    const original = global.fetch;
    vi.stubGlobal('fetch', (url: URL, init: RequestInit) =>
      url.pathname.endsWith(id + '/status')
        ? Promise.resolve(new Response('', { status: 404 }))
        : original(url, init),
    );
    f.calls.mockImplementation(async (method) => {
      if (method === 'server.version') return ['fixture', '1.4'];
      throw new Error('synthetic transport failure');
    });
    try {
      expect(
        (await f.rpc('blockchain.scripthash.get_history', ['0'.repeat(64), endpoint])).error,
      ).toBeTruthy();
      expect(f.upstream).not.toHaveBeenCalled();
      expect((await f.rpc('blockchain.scripthash.get_history', [script, endpoint])).result).toEqual(
        [{ height: 850000, tx_hash: id }],
      );
      const loaded = await f.rpc('blockchain.transaction.get', [id, true]);
      expect(parseVerboseTransaction(loaded.result)).toMatchObject({
        txid: id,
        status: { kind: 'confirmed', blocktime: placement.block_time },
      });
    } finally {
      f.close();
    }
  });
  it('never confirms an unconfirmed transaction or a stale/inconsistent block', async () => {
    for (const [status, activeHash, ok] of [
      [{ confirmed: false }, block, true],
      [placement, 'a'.repeat(64), false],
      [{ ...placement, confirmed: false }, block, false],
    ] as const) {
      const f = fixture({ ['tx/' + id + '/status']: status, 'block-height/850000': activeHash });
      try {
        const response = await f.rpc('blockchain.transaction.get', [id, true]);
        if (ok) {
          expect(response.result).toMatchObject({ confirmed: false, confirmations: 0 });
          expect(response.result).not.toHaveProperty('blockhash');
        } else expect(response).toHaveProperty('error');
      } finally {
        f.close();
      }
    }
  });
  it('rejects substituted raw bytes before sending a transaction ID to mempool', async () => {
    const f = fixture();
    const other = tx.clone();
    other.locktime++;
    f.calls.mockImplementation(async (method) =>
      method === 'server.version' ? ['fixture', '1.4'] : other.toHex(),
    );
    try {
      expect(await f.rpc('blockchain.transaction.get', [id, true])).toEqual({
        error: 'Electrum returned a different transaction',
      });
      expect(f.upstream).toHaveBeenCalledTimes(1);
    } finally {
      f.close();
    }
  });
  it('bounds mempool response bodies, disables redirects and keeps upstream transport details out of logs', async () => {
    const f = fixture();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('x', { headers: { 'content-length': '20000' } })),
      );
      expect(await f.rpc('getblockheader', [block, true], 'core')).toMatchObject({
        error: 'Mempool response exceeds the size limit',
      });
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixture-private-server')));
      expect(await f.rpc('getblockheader', [block, true], 'core')).toMatchObject({
        error: 'Mempool chain lookup failed',
      });
      expect(JSON.stringify(log.mock.calls)).not.toContain('fixture-private-server');
      expect(f.calls).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  });
});

describe('mempool transport failure categories', () => {
  it.each([
    ['CERT_HAS_EXPIRED', 'upstream_tls_failed'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'upstream_tls_failed'],
    ['ECONNREFUSED', 'upstream_unreachable'],
    ['ENOTFOUND', 'upstream_unreachable'],
    ['UND_ERR_CONNECT_TIMEOUT', 'upstream_timeout'],
  ])('reports %s as %s without upstream text', async (cause, code) => {
    const f = fixture();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('mempool.invalid private detail'), { code: cause }),
        }),
      ),
    );
    try {
      const body = await f.rpc('getblockheader', [block, true], 'core');
      expect(body).toMatchObject({ code });
      expect(JSON.stringify(body)).not.toContain('private detail');
      expect(JSON.stringify(body)).not.toContain('mempool.invalid');
    } finally {
      f.close();
    }
  });
});

describe('exact-output spender lookup in Electrum mode', () => {
  const script = new Uint8Array([0, 20, ...new Uint8Array(20).fill(4)]);
  const funding = new Transaction();
  funding.addInput(new Uint8Array(32).fill(3), 0);
  funding.addOutput(script, 5000n);
  funding.addOutput(script, 6000n);
  const fid = funding.getId();
  const reference = (txid: string) => Buffer.from(txid, 'hex').reverse();
  const spender = new Transaction();
  spender.addInput(reference(fid), 0);
  spender.addOutput(new Uint8Array([0, 20, ...new Uint8Array(20).fill(5)]), 4000n);
  const sid = spender.getId();
  // A later payment to the same script that spends something else.
  const unrelated = new Transaction();
  unrelated.addInput(new Uint8Array(32).fill(6), 1);
  unrelated.addOutput(script, 7000n);
  const uid = unrelated.getId();
  const scripthash = addressToScriptHash(address.fromOutputScript(script), 'mainnet');
  const header = 'cd'.repeat(80);
  const headerHash = Buffer.from(
    createHash('sha256')
      .update(createHash('sha256').update(Buffer.from(header, 'hex')).digest())
      .digest(),
  )
    .reverse()
    .toString('hex');
  const both = [
    { txid: fid, vout: 0 },
    { txid: fid, vout: 1 },
  ];
  const options = { mempool_only: false, return_spending_tx: false };
  type Fixture = ReturnType<typeof fixture>;
  const lookup = (f: Fixture, outputs = both) =>
    f.rpc('gettxspendingprevout', [outputs, options], 'core');
  function electrum(
    f: Fixture,
    history: { tx_hash: string; height: number }[],
    unspent: { tx_hash: string; tx_pos: number }[],
  ) {
    const bytes: Record<string, string> = {
      [fid]: funding.toHex(),
      [sid]: spender.toHex(),
      [uid]: unrelated.toHex(),
    };
    f.calls.mockImplementation(async (method, params, expectedGenesis) => {
      expect(expectedGenesis).toBe(genesis);
      if (method === 'blockchain.transaction.get') {
        expect(params[1]).toBe(false);
        return bytes[params[0] as string];
      }
      if (method === 'blockchain.scripthash.get_history') {
        expect(params).toEqual([scripthash]);
        return history;
      }
      if (method === 'blockchain.scripthash.listunspent') {
        expect(params).toEqual([scripthash]);
        return unspent.map((utxo) => ({ ...utxo, height: 850000, value: 6000 }));
      }
      if (method === 'blockchain.block.header') {
        expect(params).toEqual([850002]);
        return header;
      }
      throw new Error('unexpected ' + method);
    });
    return (method: string) => f.calls.mock.calls.filter(([name]) => name === method);
  }

  it('advertises the lookup and answers from the verified mempool outspends, including an unspent output', async () => {
    const f = fixture({
      ['tx/' + fid + '/outspends']: [
        { spent: true, txid: sid, vin: 0, status: { ...placement, block_hash: block } },
        { spent: false },
      ],
    });
    try {
      expect(await f.route('/api/networks')).toMatchObject({
        spenderIndexNetworks: ['mainnet'],
        electrumSourceNetworks: ['mainnet'],
      });
      expect(await lookup(f)).toEqual({
        result: [
          { txid: fid, vout: 0, spendingtxid: sid, blockhash: block },
          { txid: fid, vout: 1 },
        ],
      });
      expect(f.calls).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  });
  it('reports a mempool spender without a block', async () => {
    const f = fixture({
      ['tx/' + fid + '/outspends']: [
        { spent: true, txid: sid, vin: 0, status: { confirmed: false } },
        { spent: false },
      ],
    });
    try {
      expect((await lookup(f, [{ txid: fid, vout: 0 }])).result).toEqual([
        { txid: fid, vout: 0, spendingtxid: sid },
      ]);
    } finally {
      f.close();
    }
  });
  it.each([
    ['the mempool instance is down', 'down'],
    ['mempool does not know the transaction', 'unknown'],
    ['mempool returns too few outspends', 'short'],
  ] as const)('searches Electrum history when %s', async (_name, mode) => {
    const f = fixture(mode === 'short' ? { ['tx/' + fid + '/outspends']: [{ spent: false }] } : {});
    if (mode === 'down')
      f.upstream.mockImplementation(async () => new Response('', { status: 503 }));
    const calls = electrum(
      f,
      [
        { tx_hash: fid, height: 850000 },
        { tx_hash: uid, height: 850001 },
        { tx_hash: sid, height: 850002 },
      ],
      [{ tx_hash: fid, tx_pos: 1 }],
    );
    try {
      expect(await lookup(f)).toEqual({
        result: [
          { txid: fid, vout: 0, spendingtxid: sid, blockhash: headerHash },
          { txid: fid, vout: 1 },
        ],
      });
      expect(calls('blockchain.transaction.get').map(([, params]) => params[0])).toEqual([
        fid,
        uid,
        sid,
      ]);
    } finally {
      f.close();
    }
  });
  it('proves an unspent output from Electrum by reading only mempool candidates', async () => {
    const f = fixture();
    const calls = electrum(
      f,
      [
        { tx_hash: fid, height: 850000 },
        { tx_hash: uid, height: 850001 },
        { tx_hash: sid, height: 0 },
      ],
      [{ tx_hash: fid, tx_pos: 1 }],
    );
    try {
      expect((await lookup(f, [{ txid: fid, vout: 1 }])).result).toEqual([{ txid: fid, vout: 1 }]);
      expect(calls('blockchain.transaction.get').map(([, params]) => params[0])).toEqual([
        fid,
        sid,
      ]);
      expect(calls('blockchain.block.header')).toEqual([]);
    } finally {
      f.close();
    }
  });
  it('never reports an unlisted output as unspent when no spender is found', async () => {
    const f = fixture();
    electrum(f, [{ tx_hash: fid, height: 850000 }], []);
    try {
      const body = await lookup(f, [{ txid: fid, vout: 0 }]);
      expect(body).not.toHaveProperty('result');
      expect(body).toHaveProperty('error');
    } finally {
      f.close();
    }
  });
  it('reports an oversized search instead of scanning without bound', async () => {
    const f = fixture();
    const many = Array.from({ length: 101 }, (_, n) => ({
      tx_hash: n.toString(16).padStart(64, '0'),
      height: 0,
    }));
    const calls = electrum(
      f,
      [{ tx_hash: fid, height: 850000 }, ...many],
      [{ tx_hash: fid, tx_pos: 1 }],
    );
    try {
      expect(await lookup(f, [{ txid: fid, vout: 1 }])).toMatchObject({
        code: 'spender_search_limit',
      });
      expect(calls('blockchain.transaction.get')).toHaveLength(1);
      const outputs = Array.from({ length: 51 }, (_, n) => ({
        txid: n.toString(16).padStart(64, 'a'),
        vout: 0,
      }));
      f.calls.mockClear();
      expect(await lookup(f, outputs)).toMatchObject({ code: 'spender_search_limit' });
      expect(f.calls).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  });
  it('does not charge the candidate budget again for transactions another script already downloaded', async () => {
    const other = new Uint8Array([0, 20, ...new Uint8Array(20).fill(7)]);
    const pair = new Transaction();
    pair.addInput(new Uint8Array(32).fill(8), 0);
    pair.addOutput(script, 5000n);
    pair.addOutput(other, 6000n);
    const pid = pair.getId();
    // 60 pending payments to both scripts, none spending either output: 60 + 60 > 100.
    const pending = Array.from({ length: 60 }, (_, n) => {
      const payment = new Transaction();
      payment.addInput(new Uint8Array(32).fill(9), n);
      payment.addOutput(script, 1000n);
      payment.addOutput(other, 1000n);
      return payment;
    });
    const bytes = new Map([pair, ...pending].map((value) => [value.getId(), value.toHex()]));
    const history = [
      { tx_hash: pid, height: 850000 },
      ...pending.map((value) => ({ tx_hash: value.getId(), height: 0 })),
    ];
    const f = fixture();
    f.calls.mockImplementation(async (method, params) => {
      if (method === 'blockchain.transaction.get') return bytes.get(params[0] as string);
      if (method === 'blockchain.scripthash.get_history') return history;
      if (method === 'blockchain.scripthash.listunspent')
        return [0, 1].map((tx_pos) => ({ tx_hash: pid, tx_pos, height: 850000, value: 1 }));
      throw new Error('unexpected ' + method);
    });
    try {
      expect(
        await lookup(f, [
          { txid: pid, vout: 0 },
          { txid: pid, vout: 1 },
        ]),
      ).toEqual({
        result: [
          { txid: pid, vout: 0 },
          { txid: pid, vout: 1 },
        ],
      });
      expect(
        f.calls.mock.calls.filter(([method]) => method === 'blockchain.transaction.get'),
      ).toHaveLength(61);
    } finally {
      f.close();
    }
  });
});
