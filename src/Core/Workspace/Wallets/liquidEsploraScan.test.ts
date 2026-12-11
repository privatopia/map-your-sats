import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Network } from '../../Bitcoin/network';
import { PUBLIC_CHAIN_PROVIDERS } from '../../ChainData/esplora/contract';
import { liquidChainSource, type LiquidChainSource } from '../../ChainData/esplora/liquid';
import { LBTC_ASSET_ID } from '../../Liquid/assets';
import { loadLiquidPrimitives } from '../../Liquid/liquidPrimitivesImplementation';
import { liquidNetworkFor } from '../../Liquid/network';
import type { LiquidPrimitives } from '../../Liquid/primitives';
import {
  confirmedAt,
  esploraHash,
  FakeLiquidEsplora,
  h,
} from '../../../../tests/fixtures/fakeLiquidEsplora';
import { createLiquidWallet, liquidWalletDescriptor } from './liquidWallets';
import { scanLiquidWallet } from './liquidScanning';

/*
 * A Liquid wallet scan whose chain reads go to the public Esplora adapter, with fixtures only.
 * Transactions are the public LWK vectors of the Liquid primitives tests (docs/references.md):
 * testnet 56f3dd52 (output 0 pays the LWK testnet wallet 100000 tL-BTC, output 1 pays someone
 * else) and mainnet b93dbfb3 (output 0 pays the LWK elsh(wpkh) wallet 5000 L-BTC). Block
 * heights, hashes and times are synthetic.
 */

const routing = vi.hoisted(() => ({
  source: undefined as LiquidChainSource | undefined,
  network: undefined as string | undefined,
}));

// The scan reads through these three functions; here they go to the Esplora adapter.
vi.mock('../../ChainData/liquidApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../ChainData/liquidApi')>();
  const source = (network: string) => {
    if (!routing.source || network !== routing.network) throw new Error('Unexpected network.');
    return routing.source;
  };
  return {
    ...actual,
    fetchLiquidHistory: (network: string, scripthash: string, signal?: AbortSignal) =>
      source(network).history(scripthash, signal),
    fetchLiquidTransactionHex: (network: string, txid: string, signal?: AbortSignal) =>
      source(network).transactionHex(txid, signal),
    fetchLiquidBlockTime: (network: string, height: number, signal?: AbortSignal) =>
      source(network).blockTime(height, signal),
  };
});

const vector = (name: string) =>
  readFileSync(new URL(`../../Liquid/testVectors/${name}.hex`, import.meta.url), 'utf8').trim();

const TESTNET_DESCRIPTOR =
  "ct(slip77(b1ec7bea2eb2bb601a30988faaf573b6c6ff1675230448a368410260f0d164c4),elwpkh([5abf90c6/84'/1'/0']tpubDCizYVR8XSRjeBEhzmb1jY66pZrrR5y1jXtibzLv57y4HdqBPDzfEsDKA7cfaKJLqrU4g9Ps1ayWhTekCnde9bYENsFFugYHR7Ded9GEfEh/<0;1>/*))#0eyzu7yr";
const MAINNET_DESCRIPTOR =
  "ct(slip77(0371e66dde8ab9f3cb19d2c20c8fa2d7bd1ddc73454e6b7ef15f0c5f624d4a86),elsh(wpkh([75ea4a43/49'/1776'/0']xpub6D3Y5EKNsmegjE7azkF2foAYFivHrV5u7tcnN2TXELxv1djNtabCHtp3jMvxqEhTU737mYSUqHD1sA5MdZXQ8DWJLNft1gwtpzXZDsRnrZd/<0;1>/*)))#efvhq75f";
const TESTNET_TXID = '56f3dd5212b35ccf079b2d71aeb2af61b2779df8a20f2f400a0a9f35bcffc896';

afterEach(() => {
  routing.source = undefined;
  routing.network = undefined;
});

describe('Liquid wallet scan through a public server', () => {
  let primitives: LiquidPrimitives;
  beforeAll(async () => {
    primitives = await loadLiquidPrimitives();
  });

  const cases = [
    {
      network: 'testnet4' as Network,
      descriptor: TESTNET_DESCRIPTOR,
      vector: 'lwk-testnet-56f3dd52',
      txid: TESTNET_TXID,
      amount: 100_000,
      outputs: 3,
    },
    {
      network: 'mainnet' as Network,
      descriptor: MAINNET_DESCRIPTOR,
      vector: 'lwk-mainnet-b93dbfb3',
      txid: undefined,
      amount: 5000,
      outputs: undefined,
    },
  ];

  it.each(cases)(
    'loads, checks and unblinds $vector end to end on the paired Liquid network',
    async (fixture) => {
      const network = liquidNetworkFor(fixture.network);
      const hex = vector(fixture.vector);
      const decoded = primitives.decodeTransaction(hex, network);
      const txid = decoded.txid;
      if (fixture.txid) expect(txid).toBe(fixture.txid);
      const wallet = createLiquidWallet(
        { id: 'liquid-lwk', name: 'LWK', color: '#336699', descriptor: fixture.descriptor },
        { network: fixture.network, wallets: { definitions: [] } },
        primitives,
      );
      const descriptor = liquidWalletDescriptor(wallet, fixture.network, primitives);
      const own = decoded.outputs[0].scriptPubKey;
      expect(own).toBe(primitives.deriveScript(descriptor, 0, 0).scriptPubKey);

      const server = new FakeLiquidEsplora(network);
      // Every script the scan derives has an empty history except the one the vector pays.
      for (const branch of [0, 1] as const)
        for (let index = 0; index < 20; index++)
          server.json(
            `/scripthash/${esploraHash(primitives.deriveScript(descriptor, branch, index).scriptPubKey)}/txs`,
            [],
          );
      server.json(`/scripthash/${esploraHash(own)}/txs`, [
        { txid, status: confirmedAt(1_234_567, 1_710_000_000), vout: [], fee: 35 },
      ]);
      server.routes.set(`/tx/${txid}/hex`, hex.toUpperCase());

      routing.source = liquidChainSource(server.reader());
      routing.network = network;
      const result = await scanLiquidWallet(wallet, fixture.network, undefined, {
        primitives,
        gap: 3,
        maxIndex: 20,
      });

      expect(result.unreadableTransactionCount).toBe(0);
      expect(result.transactions).toHaveLength(1);
      const [observed] = result.transactions;
      expect(observed.txid).toBe(txid);
      expect(observed.vout[0]).toEqual({
        n: 0,
        kind: 'unblinded',
        scriptPubKey: own,
        asset: LBTC_ASSET_ID[network],
        amount: fixture.amount,
      });
      // Block time came from the history page: no block or header request was made.
      expect(observed.status).toMatchObject({
        kind: 'confirmed',
        blockHeight: 1_234_567,
        blocktime: 1_710_000_000,
      });
      expect(server.paths().filter((path) => path.startsWith('/block'))).toEqual([
        '/block-height/0',
      ]);
      if (fixture.outputs) {
        expect(observed.vout).toHaveLength(fixture.outputs);
        // Someone else's confidential output stays hidden: no asset, no amount, never zero.
        expect(observed.vout[1]).toEqual({
          n: 1,
          kind: 'blinded',
          scriptPubKey: '001482d12658d4548b73fde9c17c95dd3644de2b654c',
        });
        expect(observed.vout[1]).not.toHaveProperty('amount');
        expect(observed.vout[2]).toEqual({
          n: 2,
          kind: 'fee',
          asset: LBTC_ASSET_ID[network],
          amount: 35,
        });
      }

      // No request carries a descriptor, blinding key, extended key or address.
      const secrets = [
        fixture.descriptor,
        fixture.descriptor.replace(/#.*$/, ''),
        descriptor.masterBlindingKey!,
        descriptor.key,
        ...[0, 1].flatMap((branch) =>
          Array.from({ length: 20 }, (_, index) => {
            const script = primitives.deriveScript(descriptor, branch as 0 | 1, index);
            return [
              primitives.blindingKeyFor(descriptor, script.scriptPubKey),
              script.address,
              script.unconfidentialAddress,
              script.scriptPubKey,
              script.scripthash,
            ];
          }).flat(),
        ),
      ];
      expect(server.requests.length).toBeGreaterThan(20);
      const base = PUBLIC_CHAIN_PROVIDERS.blockstream.baseUrls[network].replaceAll('/', '\\/');
      const allowed = new RegExp(
        `^${base}/(block-height/0|scripthash/[0-9a-f]{64}/txs|tx/[0-9a-f]{64}/hex)$`,
      );
      for (const { url, init } of server.requests) {
        expect(url).toMatch(allowed);
        expect(init.method).toBe('GET');
        expect(init.body).toBeUndefined();
        const sent = `${url} ${JSON.stringify(init)}`.toLowerCase();
        for (const secret of secrets) expect(sent).not.toContain(secret.toLowerCase());
      }
    },
  );

  it('skips a transaction whose hex does not hash to the listed txid', async () => {
    const wallet = createLiquidWallet(
      { id: 'liquid-lwk', name: 'LWK', color: '#336699', descriptor: TESTNET_DESCRIPTOR },
      { network: 'testnet4', wallets: { definitions: [] } },
      primitives,
    );
    const descriptor = liquidWalletDescriptor(wallet, 'testnet4', primitives);
    const server = new FakeLiquidEsplora('liquidtestnet');
    for (const branch of [0, 1] as const)
      for (let index = 0; index < 20; index++)
        server.json(
          `/scripthash/${esploraHash(primitives.deriveScript(descriptor, branch, index).scriptPubKey)}/txs`,
          [],
        );
    const claimed = h('e');
    server.json(
      `/scripthash/${esploraHash(primitives.deriveScript(descriptor, 0, 0).scriptPubKey)}/txs`,
      [{ txid: claimed, status: confirmedAt(10) }],
    );
    // The server hands out a real transaction, but not the one it listed.
    server.routes.set(`/tx/${claimed}/hex`, vector('lwk-testnet-56f3dd52'));
    routing.source = liquidChainSource(server.reader());
    routing.network = 'liquidtestnet';
    const result = await scanLiquidWallet(wallet, 'testnet4', undefined, {
      primitives,
      gap: 3,
      maxIndex: 20,
    });
    expect(result.transactions).toEqual([]);
    expect(result.unreadableTransactionCount).toBe(1);
    expect(result.wallet.scanComplete).toBe(false);
  });

  it('refuses a transaction of the other Liquid network', async () => {
    const wallet = createLiquidWallet(
      { id: 'liquid-lwk', name: 'LWK', color: '#336699', descriptor: TESTNET_DESCRIPTOR },
      { network: 'testnet4', wallets: { definitions: [] } },
      primitives,
    );
    const descriptor = liquidWalletDescriptor(wallet, 'testnet4', primitives);
    const server = new FakeLiquidEsplora('liquidtestnet');
    for (const branch of [0, 1] as const)
      for (let index = 0; index < 20; index++)
        server.json(
          `/scripthash/${esploraHash(primitives.deriveScript(descriptor, branch, index).scriptPubKey)}/txs`,
          [],
        );
    const mainnetHex = vector('lwk-mainnet-b93dbfb3');
    const mainnetTxid = primitives.decodeTransaction(mainnetHex, 'liquid').txid;
    server.json(
      `/scripthash/${esploraHash(primitives.deriveScript(descriptor, 0, 0).scriptPubKey)}/txs`,
      [{ txid: mainnetTxid, status: confirmedAt(10) }],
    );
    server.routes.set(`/tx/${mainnetTxid}/hex`, mainnetHex);
    routing.source = liquidChainSource(server.reader());
    routing.network = 'liquidtestnet';
    const result = await scanLiquidWallet(wallet, 'testnet4', undefined, {
      primitives,
      gap: 3,
      maxIndex: 20,
    });
    expect(result.transactions).toEqual([]);
    expect(result.unreadableTransactionCount).toBe(1);
  });
});
