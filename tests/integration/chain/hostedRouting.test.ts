import { readFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { Transaction as BitcoinTransaction } from 'bitcoinjs-lib';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// The hosted build: set before any app module reads the compile-time flag.
vi.hoisted(() => {
  (globalThis as { __HOSTED_MODE__?: boolean }).__HOSTED_MODE__ = true;
});

import { BUILD_MODE } from '../../../src/buildMode';
import {
  backendNetworks,
  backendStatus,
  classifyRpcFailure,
  fetchAddressBalance,
  fetchAddressUtxos,
  fetchHistory,
  fetchTransaction,
} from '../../../src/Core/ChainData/api';
import { createPublicChainConsent } from '../../../src/Core/ChainData/esplora/consent';
import {
  esploraScriptHashFromElectrum,
  PUBLIC_CHAIN_GENESIS,
  PUBLIC_CHAIN_PROVIDERS,
} from '../../../src/Core/ChainData/esplora/contract';
import { resetPublicChainReaders } from '../../../src/Core/ChainData/esplora/routing';
import { backendLiquidNetworkModes } from '../../../src/Core/ChainData/liquidApi';
import {
  closePublicChainGate,
  syncPublicChainGate,
} from '../../../src/Core/ChainData/publicChainGate';
import { fetchCurrentUtxo } from '../../../src/Core/ChainData/utxoStatus';
import { LBTC_ASSET_ID } from '../../../src/Core/Liquid/assets';
import { loadLiquidPrimitives } from '../../../src/Core/Liquid/liquidPrimitivesImplementation';
import type { LiquidPrimitives } from '../../../src/Core/Liquid/primitives';
import { createWorkspace } from '../../../src/Core/Workspace/createWorkspace';
import { parseWorkspace } from '../../../src/Core/Workspace/Persistence';
import {
  createLiquidWallet,
  liquidWalletDescriptor,
} from '../../../src/Core/Workspace/Wallets/liquidWallets';
import { scanLiquidWallet } from '../../../src/Core/Workspace/Wallets/liquidScanning';
import { scanWallet } from '../../../src/Core/Workspace/Wallets/scanning';
import { applyWalletScan } from '../../../src/Core/Workspace/Wallets/walletActivity';
import { deriveUncheckedWalletAddresses } from '../../../src/Core/Workspace/Wallets/walletDerivation';
import type { Wallet } from '../../../src/Core/Workspace/Wallets/wallets';
import { PUBLIC_ZPUB, RECEIVE_ADDRESS, SECOND_ADDRESS } from '../../fixtures/bitcoin';
import { confirmedAt, esploraHash, FakeLiquidEsplora } from '../../fixtures/fakeLiquidEsplora';

/*
 * Routing of the hosted build's chain reads to a public Esplora server, against synthetic
 * servers only (no request leaves the test). The key is the public BIP84 test vector zpub and
 * the Liquid transaction is the public LWK testnet vector; every Bitcoin transaction, height and
 * block hash is synthetic.
 */

const MAINNET = PUBLIC_CHAIN_PROVIDERS.blockstream.baseUrls.mainnet;
const SECOND_SCRIPT = '00149c90f934ea51fa0f6504177043e0908da6929983';
const OTHER_SCRIPT = `0014${'22'.repeat(20)}`;
const HEIGHT = 800_000;
const blockHash = (height: number) => `b${height.toString(16).padStart(63, '0')}`;

type Reply = string | unknown[] | Record<string, unknown> | undefined;
interface Call {
  url: string;
  init: RequestInit;
}

/** A synthetic Esplora server at one base URL, installed as the browser's fetch. */
function serve(base: string, reply: (path: string) => Reply) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      init.signal?.throwIfAborted();
      if (!url.startsWith(base)) throw new TypeError('Unexpected origin.');
      const body = reply(url.slice(base.length));
      if (body === undefined) return new Response('not found', { status: 404 });
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
    }),
  );
  return { calls, paths: () => calls.map((call) => call.url.slice(base.length)) };
}

function syntheticTransaction(seed: number, script = SECOND_SCRIPT, value = 50_000n) {
  const tx = new BitcoinTransaction();
  tx.version = 2;
  tx.addInput(new Uint8Array(32).fill(seed), 0, 0xfffffffd);
  tx.addOutput(hexToBytes(script), value);
  tx.addOutput(hexToBytes(OTHER_SCRIPT), 1_234n);
  return tx;
}

const confirmed = (height = HEIGHT) => ({
  confirmed: true,
  block_height: height,
  block_hash: blockHash(height),
  block_time: 1_700_000_000,
});

function transactionJson(tx: BitcoinTransaction, status: Record<string, unknown>) {
  return {
    txid: tx.getId(),
    version: tx.version,
    locktime: tx.locktime,
    vin: tx.ins.map((input) => ({
      txid: bytesToHex(Uint8Array.from(input.hash).reverse()),
      vout: input.index,
      is_coinbase: false,
      prevout: { scriptpubkey: OTHER_SCRIPT, value: 60_000 },
      scriptsig: '',
      sequence: input.sequence,
    })),
    vout: tx.outs.map((output) => ({
      scriptpubkey: bytesToHex(output.script),
      value: Number(output.value),
    })),
    size: tx.byteLength(),
    weight: tx.weight(),
    status,
  };
}

/** Plain-SHA256 Esplora script hash of an output script. */
const scriptHashOf = (script: string) => bytesToHex(sha256(hexToBytes(script)));

const WORKSPACE_ID = '0d6c7a6e-5f7e-4c8e-9a51-6d8f8b0c1a01';
let connection: AbortController | undefined;

function connect(network: 'mainnet' | 'testnet4' = 'mainnet') {
  const workspace = {
    ...createWorkspace('Hosted routing fixture', network),
    id: WORKSPACE_ID,
    publicChainAccess: createPublicChainConsent('blockstream'),
  };
  connection = new AbortController();
  const route = syncPublicChainGate(workspace, connection.signal);
  expect(route).toMatchObject({ workspaceId: WORKSPACE_ID, provider: 'blockstream' });
  return workspace;
}

function disconnect() {
  // Closing the gate alone leaves already admitted requests waiting on the shared throttle.
  connection?.abort();
  connection = undefined;
  closePublicChainGate();
  resetPublicChainReaders();
}

function expectOnlyPlainGets(calls: Call[], base: string) {
  expect(calls.length).toBeGreaterThan(0);
  for (const { url, init } of calls) {
    expect(url.startsWith(`${base}/`)).toBe(true);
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
}

afterEach(() => {
  disconnect();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

afterAll(() => {
  delete (globalThis as { __HOSTED_MODE__?: boolean }).__HOSTED_MODE__;
});

describe('hosted Bitcoin reads after consent', () => {
  it('is the hosted build with public servers', () => {
    expect(BUILD_MODE).toEqual({ hosted: true, chainAccess: 'public-esplora' });
  });

  it('reports both Bitcoin networks and the tip height after the genesis check', async () => {
    connect();
    const server = serve(MAINNET, (path) =>
      path === '/block-height/0'
        ? PUBLIC_CHAIN_GENESIS.mainnet
        : path === '/blocks/tip/height'
          ? '800123'
          : undefined,
    );
    expect(await backendNetworks()).toEqual(['mainnet', 'testnet4']);
    expect(await backendStatus('mainnet')).toEqual({
      network: 'mainnet',
      connected: true,
      height: 800_123,
    });
    expect(server.paths()).toEqual(['/block-height/0', '/blocks/tip/height']);
    expectOnlyPlainGets(server.calls, MAINNET);
  });

  it('reports a server on another network as not connected, with a fixed message', async () => {
    connect();
    serve(MAINNET, (path) => (path === '/block-height/0' ? PUBLIC_CHAIN_GENESIS.testnet4 : '1'));
    const status = await backendStatus('mainnet');
    expect(status).toMatchObject({ network: 'mainnet', connected: false });
    expect(status.error).toMatch(/public server/i);
  });

  it('maps history, transactions, balances and coins to the chain layer shapes', async () => {
    connect();
    const tx = syntheticTransaction(7);
    const mempoolTx = syntheticTransaction(8);
    const txid = tx.getId();
    const electrumHash = esploraScriptHashFromElectrum(scriptHashOf(SECOND_SCRIPT));
    const hash = scriptHashOf(SECOND_SCRIPT);
    const server = serve(MAINNET, (path) => {
      switch (path) {
        case '/block-height/0':
          return PUBLIC_CHAIN_GENESIS.mainnet;
        case `/scripthash/${hash}/txs`:
          return [
            { txid: mempoolTx.getId(), status: { confirmed: false } },
            { txid, status: confirmed() },
          ];
        case `/tx/${txid}/hex`:
          return `${tx.toHex()}\n`;
        case `/tx/${txid}`:
          return transactionJson(tx, confirmed());
        case `/scripthash/${hash}`:
          return {
            chain_stats: stats(80_000, 30_000),
            mempool_stats: stats(5_000, 7_000),
          };
        case `/scripthash/${hash}/utxo`:
          return [
            { txid, vout: 0, status: confirmed(), value: 50_000 },
            { txid: mempoolTx.getId(), vout: 0, status: { confirmed: false }, value: 50_000 },
          ];
        default:
          return undefined;
      }
    });

    // History takes the Electrum-order hash the scanner uses and asks with the plain order.
    expect(await fetchHistory('mainnet', electrumHash)).toEqual([
      { tx_hash: txid, height: HEIGHT },
      { tx_hash: mempoolTx.getId(), height: 0 },
    ]);
    const loaded = await fetchTransaction('mainnet', txid);
    expect(loaded.txid).toBe(txid);
    expect(loaded.vout[0]).toMatchObject({ n: 0, value: 0.0005 });
    expect(loaded.vout[0].scriptPubKey.address).toBe(SECOND_ADDRESS);
    expect(loaded.status).toMatchObject({
      kind: 'confirmed',
      blockHeight: HEIGHT,
      blockhash: blockHash(HEIGHT),
      observation: { source: 'esplora', provider: 'blockstream' },
    });
    expect(await fetchAddressBalance('mainnet', SECOND_ADDRESS)).toMatchObject({
      network: 'mainnet',
      confirmedSats: 50_000,
      unconfirmedSats: -2_000,
    });
    expect((await fetchAddressUtxos('mainnet', SECOND_ADDRESS)).utxos).toEqual([
      { txid, vout: 0, valueSats: 50_000, height: HEIGHT },
      { txid: mempoolTx.getId(), vout: 0, valueSats: 50_000, height: 0 },
    ]);
    expect(server.paths()).toContain(`/scripthash/${hash}/txs`);
    expect(server.paths().some((path) => path.includes(electrumHash))).toBe(false);
    expectOnlyPlainGets(server.calls, MAINNET);
  });

  it('rejects mismatched bytes and cancels the queued JSON request on disconnect', async () => {
    vi.useFakeTimers();
    connect();
    const tx = syntheticTransaction(7);
    const other = syntheticTransaction(9);
    serve(MAINNET, (path) =>
      path === '/block-height/0'
        ? PUBLIC_CHAIN_GENESIS.mainnet
        : path === `/tx/${tx.getId()}/hex`
          ? other.toHex()
          : path === `/tx/${tx.getId()}`
            ? transactionJson(tx, confirmed())
            : undefined,
    );
    // The hex request fails while its parallel JSON request is still waiting for a slot.
    const nextFetch = vi.fn(async () => new Response(null, { status: 404 }));
    const failure = fetchTransaction('mainnet', tx.getId()).catch((error: unknown) => {
      disconnect();
      vi.stubGlobal('fetch', nextFetch);
      return error;
    });
    await vi.runAllTimersAsync();
    expect(classifyRpcFailure(await failure)).toBe('conflicting-evidence');
    expect(nextFetch).not.toHaveBeenCalled();
  });

  it('classifies public server failures like backend failures', async () => {
    connect();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('busy', { status: 503 })),
    );
    const unavailable = await fetchHistory('mainnet', 'a'.repeat(64)).catch((e: unknown) => e);
    expect(classifyRpcFailure(unavailable)).toBe('backend-unavailable');
    expect(String(unavailable)).not.toMatch(/busy|blockstream/i);
  });

  it('reads the spend state of one output from the transaction bytes and its outspends', async () => {
    connect();
    const tx = syntheticTransaction(7);
    const txid = tx.getId();
    let spent = false;
    serve(MAINNET, (path) => {
      if (path === '/block-height/0') return PUBLIC_CHAIN_GENESIS.mainnet;
      if (path === '/blocks/tip/height') return String(HEIGHT + 9);
      if (path === `/tx/${txid}/hex`) return tx.toHex();
      if (path === `/tx/${txid}/status`) return confirmed();
      if (path === `/tx/${txid}/outspends`)
        return [
          spent
            ? { spent: true, txid: 'd'.repeat(64), vin: 0, status: { confirmed: false } }
            : { spent: false },
          { spent: false },
        ];
      return undefined;
    });
    const expected = { value: 0.0005, scriptPubKey: { hex: SECOND_SCRIPT } };
    expect(await fetchCurrentUtxo('mainnet', txid, 0, expected)).toMatchObject({
      status: 'unspent',
      confirmations: 10,
    });
    await expect(
      fetchCurrentUtxo('mainnet', txid, 0, { ...expected, value: 0.0004 }),
    ).rejects.toThrow(/disagrees/);
    spent = true;
    expect(await fetchCurrentUtxo('mainnet', txid, 0, expected)).toMatchObject({
      status: 'absent',
    });
    expect(await fetchCurrentUtxo('mainnet', txid, 5)).toMatchObject({ status: 'absent' });
  });
});

describe('a wallet added on the hosted site before it could connect', () => {
  it('is scanned as a normal unchecked wallet on its first public scan', async () => {
    // Current hosted workspace: the wallet holds the first gap-limit addresses, none checked.
    const base: Wallet = {
      id: 'f27b07a5-afbe-4fa9-b390-fe4444d5bec6',
      name: 'Added offline',
      key: PUBLIC_ZPUB,
      scriptType: 'p2wpkh',
      color: '#aabbcc',
      addresses: [],
    };
    const unchecked: Wallet = {
      ...base,
      addresses: deriveUncheckedWalletAddresses(base, 'mainnet', 20),
    };
    expect(unchecked.addresses).toHaveLength(40);
    expect(unchecked.addresses.every((address) => address.history === undefined)).toBe(true);
    expect(unchecked.addresses[0].address).toBe(RECEIVE_ADDRESS);
    const workspace = connect();
    const saved = parseWorkspace({
      ...workspace,
      wallets: { ...workspace.wallets, definitions: [unchecked] },
    });
    const wallet = saved.wallets.definitions[0];

    const tx = syntheticTransaction(7);
    const txid = tx.getId();
    const funded = scriptHashOf(SECOND_SCRIPT);
    const server = serve(MAINNET, (path) => {
      if (path === '/block-height/0') return PUBLIC_CHAIN_GENESIS.mainnet;
      if (path === `/scripthash/${funded}/txs`) return [{ txid, status: confirmed() }];
      if (/^\/scripthash\/[0-9a-f]{64}\/txs$/.test(path)) return [];
      if (path === `/tx/${txid}/hex`) return tx.toHex();
      if (path === `/tx/${txid}`) return transactionJson(tx, confirmed());
      return undefined;
    });

    const result = await scanWallet(wallet, 'mainnet', saved.chainData.transactions, {
      gap: 20,
      maxIndex: 40,
    });
    // Every address the offline workspace held was asked for, by its plain script hash.
    const asked = new Set(server.paths());
    for (const address of unchecked.addresses)
      expect(
        asked.has(`/scripthash/${esploraScriptHashFromElectrum(address.scripthash)}/txs`),
      ).toBe(true);
    expect(result.wallet.scanComplete).toBe(true);
    expect(result.wallet.addresses.every((address) => Array.isArray(address.history))).toBe(true);
    expect(result.wallet.addresses.find((a) => a.address === SECOND_ADDRESS)?.history).toEqual([
      { tx_hash: txid, height: HEIGHT },
    ]);
    expect(result.transactions.map((t) => t.txid)).toEqual([txid]);
    expect(result.transactions[0].status?.observation).toMatchObject({
      source: 'esplora',
      provider: 'blockstream',
    });
    // The scan result fits the saved workspace format, esplora observation included.
    const updated = parseWorkspace(applyWalletScan(saved, result.wallet, result.transactions));
    expect(updated.chainData.transactions[txid].status?.observation).toMatchObject({
      source: 'esplora',
      provider: 'blockstream',
    });

    // A later scan keeps the loaded transaction and records its placement from the same source.
    const before = server.calls.length;
    const again = await scanWallet(
      updated.wallets.definitions[0],
      'mainnet',
      updated.chainData.transactions,
      { gap: 20, maxIndex: 40, activeOnly: true },
    );
    const rescanPaths = server.paths().slice(before);
    expect(rescanPaths).toContain(`/scripthash/${funded}/txs`);
    expect(rescanPaths.filter((path) => path.startsWith('/tx/'))).toEqual([]);
    expect(again.wallet.lastActivity?.refreshedTransactionCount).toBe(0);
    expect(again.transactions.find((t) => t.txid === txid)?.status?.observation).toMatchObject({
      source: 'esplora',
      provider: 'blockstream',
    });
    expectOnlyPlainGets(server.calls, MAINNET);
  }, 60_000);
});

describe('hosted Liquid reads after consent', () => {
  let primitives: LiquidPrimitives;
  beforeAll(async () => {
    primitives = await loadLiquidPrimitives();
  });

  it('offers the paired Liquid network as indexer only, without a request', async () => {
    connect('testnet4');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await backendLiquidNetworkModes(undefined, 'testnet4')).toEqual([
      { network: 'liquidtestnet', indexerOnly: true },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('scans through the one Esplora transport and records the provider', async () => {
    connect('testnet4');
    const descriptorText =
      "ct(slip77(b1ec7bea2eb2bb601a30988faaf573b6c6ff1675230448a368410260f0d164c4),elwpkh([5abf90c6/84'/1'/0']tpubDCizYVR8XSRjeBEhzmb1jY66pZrrR5y1jXtibzLv57y4HdqBPDzfEsDKA7cfaKJLqrU4g9Ps1ayWhTekCnde9bYENsFFugYHR7Ded9GEfEh/<0;1>/*))#0eyzu7yr";
    const hex = readFileSync(
      new URL('../../../src/Core/Liquid/testVectors/lwk-testnet-56f3dd52.hex', import.meta.url),
      'utf8',
    ).trim();
    const txid = primitives.decodeTransaction(hex, 'liquidtestnet').txid;
    const wallet = createLiquidWallet(
      { id: 'liquid-lwk', name: 'LWK', color: '#336699', descriptor: descriptorText },
      { network: 'testnet4', wallets: { definitions: [] } },
      primitives,
    );
    const descriptor = liquidWalletDescriptor(wallet, 'testnet4', primitives);
    const own = primitives.deriveScript(descriptor, 0, 0).scriptPubKey;
    const server = new FakeLiquidEsplora('liquidtestnet');
    for (const branch of [0, 1] as const)
      for (let index = 0; index < 20; index++)
        server.json(
          `/scripthash/${esploraHash(primitives.deriveScript(descriptor, branch, index).scriptPubKey)}/txs`,
          [],
        );
    server.json(`/scripthash/${esploraHash(own)}/txs`, [
      { txid, status: confirmedAt(1_234_567, 1_710_000_000) },
    ]);
    server.routes.set(`/tx/${txid}/hex`, hex);
    vi.stubGlobal('fetch', server.fetch);

    const result = await scanLiquidWallet(wallet, 'testnet4', undefined, {
      primitives,
      gap: 3,
      maxIndex: 20,
    });
    expect(result.unreadableTransactionCount).toBe(0);
    const [observed] = result.transactions;
    expect(observed.vout[0]).toMatchObject({
      kind: 'unblinded',
      asset: LBTC_ASSET_ID.liquidtestnet,
      amount: 100_000,
    });
    expect(observed.status).toMatchObject({
      kind: 'confirmed',
      blockHeight: 1_234_567,
      blocktime: 1_710_000_000,
      observation: { source: 'esplora', provider: 'blockstream' },
    });
    expectOnlyPlainGets(server.requests, PUBLIC_CHAIN_PROVIDERS.blockstream.baseUrls.liquidtestnet);
  });
});

function stats(funded: number, spent: number) {
  return {
    funded_txo_count: 1,
    funded_txo_sum: funded,
    spent_txo_count: 1,
    spent_txo_sum: spent,
    tx_count: 2,
  };
}
