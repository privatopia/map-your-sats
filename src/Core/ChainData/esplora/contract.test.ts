import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { scriptHashHex } from '../../Bitcoin/scripts';
import { LIQUID_NETWORKS } from '../../Liquid/network';
import { transactionStatusSchema } from '../transactionValidation';
import { PUBLIC_CHAIN_PROVIDER_IDS } from './consent';
import {
  ESPLORA_CONFIRMED_PAGE_SIZE,
  ESPLORA_MEMPOOL_PAGE_MAX,
  esploraBitcoinTransactionSchema,
  esploraBlockSchema,
  esploraBlockStatusSchema,
  esploraHashTextSchema,
  esploraHeightTextSchema,
  esploraHistoryPageSchema,
  esploraOutspendsSchema,
  esploraScriptHashFromElectrum,
  esploraScriptHashStatsSchema,
  esploraTransactionHexSchema,
  esploraTxStatusSchema,
  esploraUrl,
  esploraUtxosSchema,
  PUBLIC_CHAIN_GENESIS,
  PUBLIC_CHAIN_NETWORKS,
  PUBLIC_CHAIN_ORIGINS,
  PUBLIC_CHAIN_PROVIDERS,
  type EsploraRoute,
  type EsploraScriptHash,
} from './contract';

// Synthetic values only, shaped like Esplora responses.
const h = (digit: string) => digit.repeat(64);
const SCRIPT_HASH = h('a') as EsploraScriptHash;
const confirmed = {
  confirmed: true,
  block_height: 120,
  block_hash: h('b'),
  block_time: 1733000000,
};

describe('provider table', () => {
  it('covers every Bitcoin and Liquid network the app knows', () => {
    expect([...PUBLIC_CHAIN_NETWORKS].sort()).toEqual(
      ['mainnet', 'testnet4', ...LIQUID_NETWORKS].sort(),
    );
    for (const id of PUBLIC_CHAIN_PROVIDER_IDS)
      expect(Object.keys(PUBLIC_CHAIN_PROVIDERS[id].baseUrls).sort()).toEqual(
        [...PUBLIC_CHAIN_NETWORKS].sort(),
      );
  });

  it('has Blockstream as the only provider with fixed https base URLs under its origin', () => {
    expect(PUBLIC_CHAIN_ORIGINS).toEqual(['https://blockstream.info']);
    const blockstream = PUBLIC_CHAIN_PROVIDERS.blockstream;
    expect(blockstream).toMatchObject({ id: 'blockstream', name: 'Blockstream' });
    expect(blockstream.baseUrls).toEqual({
      mainnet: 'https://blockstream.info/api',
      testnet4: 'https://blockstream.info/testnet4/api',
      liquid: 'https://blockstream.info/liquid/api',
      liquidtestnet: 'https://blockstream.info/liquidtestnet/api',
    });
    for (const id of PUBLIC_CHAIN_PROVIDER_IDS) {
      const provider = PUBLIC_CHAIN_PROVIDERS[id];
      expect(provider.id).toBe(id);
      expect(new URL(provider.origin).origin).toBe(provider.origin);
      for (const base of Object.values(provider.baseUrls)) {
        expect(new URL(base).origin).toBe(provider.origin);
        expect(base.endsWith('/')).toBe(false);
      }
    }
    expect(Object.isFrozen(PUBLIC_CHAIN_PROVIDERS.blockstream.baseUrls)).toBe(true);
  });

  it('pins the genesis hash of each network', () => {
    expect(PUBLIC_CHAIN_GENESIS).toEqual({
      mainnet: '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f',
      testnet4: '00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043',
      liquid: '1466275836220db2944ca059a3a10ef6fd2ea684b0688d2c379296888a206003',
      liquidtestnet: 'a771da8e52ee6ad581ed1e9a99825e5b3b7992225534eaa2ae23244fe26ab1c1',
    });
  });
});

describe('routes', () => {
  it('builds every allowed request from the fixed base', () => {
    const url = (route: EsploraRoute, network = 'mainnet' as const) =>
      esploraUrl('blockstream', network, route);
    const base = 'https://blockstream.info/api';
    expect(url({ kind: 'tip-height' })).toBe(`${base}/blocks/tip/height`);
    expect(url({ kind: 'block-hash-at-height', height: 0 })).toBe(`${base}/block-height/0`);
    expect(url({ kind: 'block', blockHash: h('b') })).toBe(`${base}/block/${h('b')}`);
    expect(url({ kind: 'block-status', blockHash: h('b') })).toBe(`${base}/block/${h('b')}/status`);
    expect(url({ kind: 'tx', txid: h('1') })).toBe(`${base}/tx/${h('1')}`);
    expect(url({ kind: 'tx-hex', txid: h('1') })).toBe(`${base}/tx/${h('1')}/hex`);
    expect(url({ kind: 'tx-status', txid: h('1') })).toBe(`${base}/tx/${h('1')}/status`);
    expect(url({ kind: 'tx-outspends', txid: h('1') })).toBe(`${base}/tx/${h('1')}/outspends`);
    expect(url({ kind: 'scripthash', scriptHash: SCRIPT_HASH })).toBe(
      `${base}/scripthash/${SCRIPT_HASH}`,
    );
    expect(url({ kind: 'scripthash-txs', scriptHash: SCRIPT_HASH })).toBe(
      `${base}/scripthash/${SCRIPT_HASH}/txs`,
    );
    expect(
      url({ kind: 'scripthash-txs-chain', scriptHash: SCRIPT_HASH, lastSeenTxid: h('2') }),
    ).toBe(`${base}/scripthash/${SCRIPT_HASH}/txs/chain/${h('2')}`);
    expect(url({ kind: 'scripthash-utxo', scriptHash: SCRIPT_HASH })).toBe(
      `${base}/scripthash/${SCRIPT_HASH}/utxo`,
    );
    expect(esploraUrl('blockstream', 'liquidtestnet', { kind: 'tip-height' })).toBe(
      'https://blockstream.info/liquidtestnet/api/blocks/tip/height',
    );
  });

  it('refuses anything that is not a checked value', () => {
    for (const route of [
      { kind: 'tx', txid: h('A') },
      { kind: 'tx', txid: '1'.repeat(63) },
      { kind: 'tx', txid: `../${'1'.repeat(61)}` },
      { kind: 'tx', txid: `${h('1')}?x=1` },
      { kind: 'block', blockHash: 'tip' },
      { kind: 'scripthash', scriptHash: 'bc1qexample' },
      { kind: 'scripthash-txs-chain', scriptHash: SCRIPT_HASH, lastSeenTxid: '' },
      { kind: 'block-hash-at-height', height: -1 },
      { kind: 'block-hash-at-height', height: 1.5 },
      { kind: 'block-hash-at-height', height: 2 ** 31 },
    ] as EsploraRoute[])
      expect(() => esploraUrl('blockstream', 'mainnet', route)).toThrow();
    expect(() =>
      esploraUrl('mempool' as 'blockstream', 'mainnet', { kind: 'tip-height' }),
    ).toThrow();
    expect(() =>
      esploraUrl('blockstream', 'regtest' as 'mainnet', { kind: 'tip-height' }),
    ).toThrow();
  });

  it('turns an Electrum script hash into the plain SHA256 order Esplora uses', () => {
    const script = '0014' + 'ab'.repeat(20);
    const electrum = scriptHashHex(script);
    const esplora = esploraScriptHashFromElectrum(electrum);
    expect(esplora).toBe(bytesToHex(sha256(hexToBytes(script))));
    expect(esplora).not.toBe(electrum);
    expect(esploraScriptHashFromElectrum(esplora)).toBe(electrum);
    expect(() => esploraScriptHashFromElectrum('AB'.repeat(32))).toThrow();
  });
});

describe('response schemas', () => {
  it('reads text bodies strictly', () => {
    expect(esploraHeightTextSchema.parse('979671\n')).toBe(979671);
    expect(esploraHashTextSchema.parse(`${h('c')}\n`)).toBe(h('c'));
    expect(esploraTransactionHexSchema.parse('0200')).toBe('0200');
    for (const bad of ['', '-1', '1e6', '12345678901', 'tip'])
      expect(() => esploraHeightTextSchema.parse(bad)).toThrow();
    for (const bad of [h('C'), 'ab', '<html>'])
      expect(() => esploraHashTextSchema.parse(bad)).toThrow();
    for (const bad of ['', '0', 'zz', '0200 '.repeat(2)])
      expect(() => esploraTransactionHexSchema.parse(bad)).toThrow();
  });

  it('accepts confirmed and mempool placements and nothing half-way', () => {
    expect(esploraTxStatusSchema.parse({ ...confirmed, extra: 1 })).toEqual(confirmed);
    expect(esploraTxStatusSchema.parse({ confirmed: false })).toEqual({ confirmed: false });
    for (const bad of [
      { confirmed: true },
      { ...confirmed, block_height: -1 },
      { ...confirmed, block_hash: 'x' },
      { confirmed: 'yes' },
    ])
      expect(() => esploraTxStatusSchema.parse(bad)).toThrow();
  });

  it('keeps only id and placement of history entries and bounds the page', () => {
    const entry = { txid: h('1'), version: 2, vin: [], vout: [], status: confirmed };
    expect(esploraHistoryPageSchema.parse([entry])).toEqual([{ txid: h('1'), status: confirmed }]);
    const full = Array.from(
      { length: ESPLORA_CONFIRMED_PAGE_SIZE + ESPLORA_MEMPOOL_PAGE_MAX },
      () => entry,
    );
    expect(esploraHistoryPageSchema.parse(full)).toHaveLength(full.length);
    expect(() => esploraHistoryPageSchema.parse([...full, entry])).toThrow();
  });

  it('reads a Bitcoin transaction with prevouts and a coinbase', () => {
    const output = {
      scriptpubkey: '0014' + 'cd'.repeat(20),
      scriptpubkey_type: 'v0_p2wpkh',
      value: 50_000,
    };
    const spend = {
      txid: h('3'),
      version: 2,
      locktime: 0,
      vin: [
        {
          txid: h('4'),
          vout: 1,
          is_coinbase: false,
          prevout: output,
          scriptsig: '',
          witness: ['30', '02'],
          sequence: 0xfffffffd,
        },
      ],
      vout: [{ ...output, value: 49_000 }],
      size: 191,
      weight: 437,
      fee: 1_000,
      status: { confirmed: false },
    };
    expect(esploraBitcoinTransactionSchema.parse(spend)).toEqual(spend);
    const coinbase = {
      ...spend,
      vin: [
        {
          txid: h('0'),
          vout: 0xffffffff,
          is_coinbase: true,
          prevout: null,
          scriptsig: '0101',
          sequence: 0xffffffff,
        },
      ],
      status: confirmed,
    };
    expect(esploraBitcoinTransactionSchema.parse(coinbase).vin[0].prevout).toBeNull();
    for (const bad of [
      { ...spend, vin: [{ ...spend.vin[0], prevout: null }] },
      { ...coinbase, vin: [{ ...coinbase.vin[0], prevout: output }] },
      { ...spend, vout: [{ ...output, value: 2_100_000_000_000_001 }] },
      { ...spend, vout: [{ ...output, value: 0.5 }] },
      { ...spend, vout: [] },
      { ...spend, txid: 'x' },
    ])
      expect(() => esploraBitcoinTransactionSchema.parse(bad)).toThrow();
  });

  it('reads outspends, UTXOs, script hash stats and blocks', () => {
    const outspends = [{ spent: true, txid: h('5'), vin: 0, status: confirmed }, { spent: false }];
    expect(esploraOutspendsSchema.parse(outspends)).toEqual(outspends);
    expect(() => esploraOutspendsSchema.parse([{ spent: true }])).toThrow();

    const utxos = [{ txid: h('6'), vout: 1, status: confirmed, value: 1_800 }];
    expect(esploraUtxosSchema.parse(utxos)).toEqual(utxos);
    expect(() => esploraUtxosSchema.parse([{ ...utxos[0], value: -1 }])).toThrow();

    const stats = {
      funded_txo_count: 6,
      funded_txo_sum: 19_500,
      spent_txo_count: 5,
      spent_txo_sum: 17_700,
      tx_count: 6,
    };
    const zero = {
      ...stats,
      funded_txo_count: 0,
      funded_txo_sum: 0,
      spent_txo_count: 0,
      spent_txo_sum: 0,
      tx_count: 0,
    };
    expect(
      esploraScriptHashStatsSchema.parse({
        chain_stats: stats,
        mempool_stats: zero,
        scripthash: h('a'),
      }),
    ).toEqual({ chain_stats: stats, mempool_stats: zero });

    const block = {
      id: h('b'),
      height: 170,
      version: 1,
      timestamp: 1231731025,
      tx_count: 2,
      size: 490,
      merkle_root: h('d'),
      previousblockhash: h('e'),
    };
    const { version: _version, size: _size, ...kept } = block;
    expect(esploraBlockSchema.parse(block)).toEqual(kept);
    // Liquid blocks carry an `ext` object and no difficulty; genesis has no previous block.
    const { previousblockhash: _previous, ...genesis } = kept;
    expect(esploraBlockSchema.parse({ ...genesis, height: 0, ext: {} })).toEqual({
      ...genesis,
      height: 0,
    });

    expect(
      esploraBlockStatusSchema.parse({ in_best_chain: true, height: 170, next_best: h('f') }),
    ).toEqual({
      in_best_chain: true,
      height: 170,
      next_best: h('f'),
    });
    expect(esploraBlockStatusSchema.parse({ in_best_chain: false })).toEqual({
      in_best_chain: false,
    });
    expect(() => esploraBlockStatusSchema.parse({ in_best_chain: true })).toThrow();
  });
});

describe('esplora observations', () => {
  const observedAt = '2026-12-11T09:00:00.000Z';
  it('records the provider with every public-server observation', () => {
    const status = {
      kind: 'confirmed',
      blockHeight: 120,
      observation: { source: 'esplora', provider: 'blockstream', observedAt },
    };
    expect(transactionStatusSchema.parse(status)).toEqual(status);
    expect(() =>
      transactionStatusSchema.parse({ ...status, observation: { source: 'esplora', observedAt } }),
    ).toThrow();
    expect(() =>
      transactionStatusSchema.parse({
        ...status,
        observation: { source: 'esplora', provider: 'https://example.org', observedAt },
      }),
    ).toThrow();
  });

  it('keeps Core and Electrum observations as before', () => {
    for (const source of ['core', 'electrum'])
      expect(
        transactionStatusSchema.parse({ kind: 'mempool', observation: { source, observedAt } }),
      ).toEqual({ kind: 'mempool', observation: { source, observedAt } });
    expect(() =>
      transactionStatusSchema.parse({
        kind: 'mempool',
        observation: { source: 'mempool', observedAt },
      }),
    ).toThrow();
  });
});
