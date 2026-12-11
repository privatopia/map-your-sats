import { describe, expect, it } from 'vitest';
import type { LiquidNetwork } from '../../Liquid/network';
import { classifyLiquidRpcFailure } from '../liquidApi';
import {
  confirmedAt,
  FakeLiquidEsplora as FakeEsplora,
  h,
  txidOf,
  type FakeEsploraReply as Reply,
} from '../../../../tests/fixtures/fakeLiquidEsplora';
import {
  ESPLORA_CONFIRMED_PAGE_SIZE,
  esploraScriptHashFromElectrum,
  PUBLIC_CHAIN_GENESIS,
  type EsploraScriptHash,
} from './contract';
import { liquidChainSource, LiquidEsploraReader } from './liquid';

// Synthetic Esplora replies only; no request leaves the test.

const TXID = 'f'.repeat(64);
const SCRIPT_HASH = h('a') as EsploraScriptHash;

describe('network check', () => {
  it.each(['liquid', 'liquidtestnet'] as const)(
    'accepts %s only with its own genesis hash and checks it once',
    async (network) => {
      const server = new FakeEsplora(network);
      server.routes.set('/blocks/tip/height', '3000000');
      const reader = server.reader();
      await expect(Promise.all([reader.tipHeight(), reader.tipHeight()])).resolves.toEqual([
        3_000_000, 3_000_000,
      ]);
      expect(server.paths()).toEqual([
        '/block-height/0',
        '/blocks/tip/height',
        '/blocks/tip/height',
      ]);
    },
  );

  it.each([
    ['liquid', 'liquidtestnet'],
    ['liquidtestnet', 'liquid'],
  ] as const)('refuses a %s reader whose server answers for %s', async (network, other) => {
    const server = new FakeEsplora(network);
    server.routes.set('/block-height/0', PUBLIC_CHAIN_GENESIS[other]);
    server.routes.set('/blocks/tip/height', '3000000');
    const reader = server.reader();
    const error = await reader.tipHeight().catch((e: unknown) => e);
    expect(classifyLiquidRpcFailure(error)).toBe('backend-unavailable');
    // Once refused, the reader asks nothing more, not even the genesis again.
    await expect(reader.scriptHashHistory(SCRIPT_HASH)).rejects.toThrow('different network');
    expect(server.paths()).toEqual(['/block-height/0']);
  });

  it('retries the check after a transport failure', async () => {
    const server = new FakeEsplora('liquid');
    server.routes.set('/block-height/0', { status: 503 });
    server.routes.set('/blocks/tip/height', '5');
    const reader = server.reader();
    expect(classifyLiquidRpcFailure(await reader.tipHeight().catch((e: unknown) => e))).toBe(
      'backend-unavailable',
    );
    server.routes.set('/block-height/0', PUBLIC_CHAIN_GENESIS.liquid);
    await expect(reader.tipHeight()).resolves.toBe(5);
  });

  it('serves Liquid networks only', () => {
    expect(
      () =>
        new LiquidEsploraReader({
          provider: 'blockstream',
          network: 'mainnet' as LiquidNetwork,
          get: async () => '',
        }),
    ).toThrow('Liquid networks only');
  });
});

describe('requests', () => {
  it('sends plain GETs without cookies, referrer, cache or body', async () => {
    const server = new FakeEsplora('liquidtestnet');
    server.json(`/scripthash/${SCRIPT_HASH}/txs`, []);
    await server.reader().scriptHashHistory(SCRIPT_HASH);
    expect(server.requests.map((request) => request.url)).toEqual([
      'https://blockstream.info/liquidtestnet/api/block-height/0',
      `https://blockstream.info/liquidtestnet/api/scripthash/${SCRIPT_HASH}/txs`,
    ]);
    for (const { init } of server.requests) {
      expect(init).toMatchObject({
        method: 'GET',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        redirect: 'error',
      });
      expect(init.body).toBeUndefined();
      expect(init.headers).toBeUndefined();
    }
  });

  it('maps failures to the chain layer kinds without upstream text', async () => {
    const cases: [Reply, string][] = [
      [{ status: 429 }, 'rate-limited'],
      [{ status: 503 }, 'backend-unavailable'],
      [{ status: 504 }, 'timeout'],
      [{ status: 400 }, 'lookup-failed'],
      [new Error('socket hang up at https://blockstream.info'), 'backend-unavailable'],
      ['{"not":"a page"}', 'invalid-response'],
      ['not json', 'invalid-response'],
    ];
    for (const [reply, kind] of cases) {
      const server = new FakeEsplora('liquid');
      server.routes.set(`/scripthash/${SCRIPT_HASH}/txs`, reply);
      const error = await server
        .reader()
        .scriptHashHistory(SCRIPT_HASH)
        .catch((e: unknown) => e);
      expect(classifyLiquidRpcFailure(error)).toBe(kind);
      expect(String(error)).not.toMatch(/upstream said no|socket|blockstream/);
    }
  });

  it('stops at once when cancelled', async () => {
    const server = new FakeEsplora('liquid');
    const controller = new AbortController();
    controller.abort();
    await expect(server.reader().tipHeight(controller.signal)).rejects.toThrow();
    expect(server.requests).toEqual([]);
  });

  it('refuses outputs by value and Bitcoin-style transaction JSON', async () => {
    const server = new FakeEsplora('liquid');
    const reader = server.reader();
    expect(
      classifyLiquidRpcFailure(await reader.scriptHashUtxos(SCRIPT_HASH).catch((e: unknown) => e)),
    ).toBe('lookup-failed');
    expect(classifyLiquidRpcFailure(await reader.transaction(TXID).catch((e: unknown) => e))).toBe(
      'lookup-failed',
    );
    expect(server.requests).toEqual([]);
  });
});

describe('script history', () => {
  const page = (from: number, count: number, height = 100) =>
    Array.from({ length: count }, (_, i) => ({
      txid: txidOf(from + i),
      status: confirmedAt(height - i),
      // Esplora sends the whole transaction; the reader keeps only id and placement.
      vin: [],
      vout: [{ valuecommitment: '08' + 'ab'.repeat(32) }],
    }));

  it('reads every page, mempool first, and returns Electrum-shaped history', async () => {
    const server = new FakeEsplora('liquid');
    const electrum = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join('');
    const esplora = esploraScriptHashFromElectrum(electrum);
    const first = page(1, ESPLORA_CONFIRMED_PAGE_SIZE, 200);
    const second = page(101, ESPLORA_CONFIRMED_PAGE_SIZE, 150);
    const third = page(201, 3, 100);
    server.json(`/scripthash/${esplora}/txs`, [
      { txid: txidOf(900), status: { confirmed: false } },
      { txid: txidOf(901), status: { confirmed: false } },
      ...first,
    ]);
    server.json(`/scripthash/${esplora}/txs/chain/${first.at(-1)!.txid}`, second);
    // A transaction repeated across pages counts once.
    server.json(`/scripthash/${esplora}/txs/chain/${second.at(-1)!.txid}`, [second[24], ...third]);
    const history = await liquidChainSource(server.reader()).history(electrum);
    expect(history).toHaveLength(2 + 25 + 25 + 3);
    expect(history.slice(0, 3)).toEqual([
      { tx_hash: txidOf(203), height: 98 },
      { tx_hash: txidOf(202), height: 99 },
      { tx_hash: txidOf(201), height: 100 },
    ]);
    expect(history.slice(-2)).toEqual([
      { tx_hash: txidOf(900), height: 0 },
      { tx_hash: txidOf(901), height: 0 },
    ]);
    // Only the plain-order script hash is sent, never the Electrum order.
    expect(server.paths().slice(1)).toEqual([
      `/scripthash/${esplora}/txs`,
      `/scripthash/${esplora}/txs/chain/${first.at(-1)!.txid}`,
      `/scripthash/${esplora}/txs/chain/${second.at(-1)!.txid}`,
    ]);
  });

  it('stops with history-limit past the hosted cap', async () => {
    const server = new FakeEsplora('liquid');
    let last: string | undefined;
    for (let n = 0; n < 50; n++) {
      const entries = page(n * 100, ESPLORA_CONFIRMED_PAGE_SIZE, 10_000 - n * 30);
      server.json(
        last ? `/scripthash/${SCRIPT_HASH}/txs/chain/${last}` : `/scripthash/${SCRIPT_HASH}/txs`,
        entries,
      );
      last = entries.at(-1)!.txid;
    }
    const error = await server
      .reader()
      .scriptHashHistory(SCRIPT_HASH)
      .catch((e: unknown) => e);
    expect(classifyLiquidRpcFailure(error)).toBe('history-limit');
    expect(server.requests.length).toBeLessThanOrEqual(1 + 41);
  });

  it('treats a full mempool list as more history than the server shows', async () => {
    const server = new FakeEsplora('liquid');
    server.json(
      `/scripthash/${SCRIPT_HASH}/txs`,
      Array.from({ length: 50 }, (_, i) => ({ txid: txidOf(i), status: { confirmed: false } })),
    );
    const error = await server
      .reader()
      .scriptHashHistory(SCRIPT_HASH)
      .catch((e: unknown) => e);
    expect(classifyLiquidRpcFailure(error)).toBe('history-limit');
  });

  it('rejects pages in the wrong order and pages that repeat themselves', async () => {
    const mixed = new FakeEsplora('liquid');
    mixed.json(`/scripthash/${SCRIPT_HASH}/txs`, [
      { txid: txidOf(1), status: confirmedAt(5) },
      { txid: txidOf(2), status: { confirmed: false } },
    ]);
    expect(
      classifyLiquidRpcFailure(
        await mixed
          .reader()
          .scriptHashHistory(SCRIPT_HASH)
          .catch((e: unknown) => e),
      ),
    ).toBe('invalid-response');

    const looping = new FakeEsplora('liquid');
    const entries = page(1, ESPLORA_CONFIRMED_PAGE_SIZE);
    looping.json(`/scripthash/${SCRIPT_HASH}/txs`, entries);
    looping.json(`/scripthash/${SCRIPT_HASH}/txs/chain/${entries.at(-1)!.txid}`, entries);
    expect(
      classifyLiquidRpcFailure(
        await looping
          .reader()
          .scriptHashHistory(SCRIPT_HASH)
          .catch((e: unknown) => e),
      ),
    ).toBe('invalid-response');
  });

  it('refuses script hashes that are not 32-byte hex before any request', async () => {
    const server = new FakeEsplora('liquid');
    const source = liquidChainSource(server.reader());
    for (const bad of ['ab', h('A'), `${h('a')}/../address`, 'lq1qq...'])
      await expect(source.history(bad)).rejects.toThrow('only script hashes');
    expect(server.requests).toEqual([]);
  });
});

describe('block time', () => {
  it('takes block times from history pages without block requests', async () => {
    const server = new FakeEsplora('liquid');
    server.json(`/scripthash/${SCRIPT_HASH}/txs`, [
      { txid: txidOf(1), status: confirmedAt(42, 1_750_000_000) },
    ]);
    const reader = server.reader();
    await reader.scriptHashHistory(SCRIPT_HASH);
    await expect(reader.blockTimeAt(42)).resolves.toBe(1_750_000_000);
    expect(server.paths()).toEqual(['/block-height/0', `/scripthash/${SCRIPT_HASH}/txs`]);
  });

  it('asks the block otherwise and trusts it only at the requested height', async () => {
    const server = new FakeEsplora('liquid');
    const hash = confirmedAt(77).block_hash;
    server.routes.set('/block-height/77', hash);
    server.json(`/block/${hash}`, {
      id: hash,
      height: 77,
      timestamp: 1_760_000_000,
      tx_count: 2,
      merkle_root: h('d'),
    });
    await expect(server.reader().blockTimeAt(77)).resolves.toBe(1_760_000_000);
    server.json(`/block/${hash}`, {
      id: hash,
      height: 78,
      timestamp: 1_760_000_000,
      tx_count: 2,
      merkle_root: h('d'),
    });
    await expect(server.reader().blockTimeAt(77)).resolves.toBeUndefined();
    server.routes.set('/block-height/77', { status: 503 });
    await expect(server.reader().blockTimeAt(77)).resolves.toBeUndefined();
    await expect(server.reader().blockTimeAt(0)).resolves.toBeUndefined();
  });
});
