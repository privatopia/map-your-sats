import { readFileSync } from 'node:fs';
import path from 'node:path';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import type { Page } from '@playwright/test';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { buildGraph } from '../../src/App/Workspace/GraphState/graphEvidence';
import { deriveAddresses } from '../../src/Core/Workspace/Wallets/walletDerivation';
import type { Workspace } from '../../src/Core/Workspace/workspace';
import { PUBLIC_ZPUB } from './bitcoin';
import { EURX_ASSET_ID, LBTC_ASSET_ID, USDT_ASSET_ID } from '../../src/Core/Liquid/assets';
import { deriveScript, parseCtDescriptor } from '../../src/Core/Liquid/ctDescriptor';
import { decodeElementsTransaction } from '../../src/Core/Liquid/elementsTransaction';

/**
 * Blockstream LWK's public mainnet test wallet (see src/Core/Liquid/liquidPrimitivesImplementation
 * .test.ts and docs/references.md). Its transaction b93dbfb3 pays the wallet 5000 L-BTC sats in a
 * confidential output the descriptor's blinding key opens. Public test vector, no real funds.
 */
export const LWK_MAINNET_DESCRIPTOR =
  "ct(slip77(0371e66dde8ab9f3cb19d2c20c8fa2d7bd1ddc73454e6b7ef15f0c5f624d4a86),elsh(wpkh([75ea4a43/49'/1776'/0']xpub6D3Y5EKNsmegjE7azkF2foAYFivHrV5u7tcnN2TXELxv1djNtabCHtp3jMvxqEhTU737mYSUqHD1sA5MdZXQ8DWJLNft1gwtpzXZDsRnrZd/<0;1>/*)))#efvhq75f";

const vector = (name: string) =>
  readFileSync(path.join(process.cwd(), 'src/Core/Liquid/testVectors', `${name}.hex`), 'utf8')
    .trim()
    .toLowerCase();

const le32 = (value: number) =>
  [0, 8, 16, 24].map((shift) => ((value >>> shift) & 0xff).toString(16).padStart(2, '0')).join('');
const varint = (value: number) => {
  if (value >= 0xfd) throw new Error('Synthetic transactions stay small.');
  return value.toString(16).padStart(2, '0');
};
const internal = (displayHex: string) => bytesToHex(hexToBytes(displayHex).reverse());
const be64 = (value: bigint) => value.toString(16).padStart(16, '0');

type SyntheticOutput =
  | { kind: 'explicit'; asset: string; amount: bigint; script: string }
  | { kind: 'fee'; amount: bigint }
  /** Confidential on chain with commitments no key of the wallet opens. */
  | { kind: 'hidden'; script: string };

/** A serialized Elements transaction without witness data: real encoding, made-up content. */
export function syntheticElementsTransaction(
  inputs: { txid: string; vout: number }[],
  outputs: SyntheticOutput[],
): string {
  const ins = inputs.map(
    (input) => internal(input.txid) + le32(input.vout) + '00' /* scriptSig */ + 'ffffffff',
  );
  const outs = outputs.map((output) => {
    if (output.kind === 'hidden')
      return (
        '0a' +
        '11'.repeat(32) + // asset generator commitment
        '08' +
        '22'.repeat(32) + // value commitment
        // Nonce: the secp256k1 generator, a valid point that is nobody's blinding key.
        '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798' +
        varint(output.script.length / 2) +
        output.script
      );
    const asset = output.kind === 'fee' ? LBTC_ASSET_ID.liquid : output.asset;
    const script = output.kind === 'fee' ? '' : output.script;
    return (
      '01' +
      internal(asset) +
      '01' +
      be64(output.amount) +
      '00' +
      varint(script.length / 2) +
      script
    );
  });
  return (
    le32(2) +
    '00' +
    varint(ins.length) +
    ins.join('') +
    varint(outs.length) +
    outs.join('') +
    le32(0)
  );
}

export interface LiquidChain {
  raw: Map<string, string>;
  histories: Map<string, { tx_hash: string; height: number }[]>;
  heights: Map<string, number>;
}

/** EURx and USDt amounts the synthetic transactions pay the LWK wallet, in base units. */
export const LIQUID_EURX_UNITS = 12_500_000_000n; // 125.00 EURx
export const LIQUID_USDT_UNITS = 4_000_000_000n; // 40.00 USDt

/**
 * The LWK wallet's Liquid chain: the public vector b93dbfb3 (5000 L-BTC sats, unblinded with the
 * wallet's key), a synthetic transaction paying explicit EURx and USDt, and a synthetic one whose
 * confidential output to the wallet no key opens.
 */
export function lwkWalletChain(): LiquidChain {
  const descriptor = parseCtDescriptor(LWK_MAINNET_DESCRIPTOR, 'liquid');
  const receive = (index: number) => deriveScript(descriptor, 0, index).scriptPubKey;
  const chain: LiquidChain = { raw: new Map(), histories: new Map(), heights: new Map() };
  const scriptHashes = new Map<string, string>();
  for (const branch of [0, 1] as const)
    for (let index = 0; index < 25; index++) {
      const derived = deriveScript(descriptor, branch, index);
      scriptHashes.set(derived.scriptPubKey, derived.scripthash);
    }
  const add = (hex: string, height: number) => {
    const decoded = decodeElementsTransaction(hex);
    chain.raw.set(decoded.txid, hex);
    chain.heights.set(decoded.txid, height);
    for (const output of decoded.outputs) {
      const hash = scriptHashes.get(bytesToHex(output.script));
      if (!hash) continue;
      const history = chain.histories.get(hash) ?? [];
      if (!history.some((entry) => entry.tx_hash === decoded.txid))
        history.push({ tx_hash: decoded.txid, height });
      chain.histories.set(hash, history);
    }
    return decoded.txid;
  };
  add(vector('lwk-mainnet-b93dbfb3'), 3_100_000);
  add(
    syntheticElementsTransaction(
      [{ txid: 'ab'.repeat(32), vout: 0 }],
      [
        { kind: 'explicit', asset: EURX_ASSET_ID, amount: LIQUID_EURX_UNITS, script: receive(1) },
        { kind: 'explicit', asset: USDT_ASSET_ID, amount: LIQUID_USDT_UNITS, script: receive(2) },
        { kind: 'fee', amount: 120n },
      ],
    ),
    3_100_100,
  );
  add(
    syntheticElementsTransaction(
      [{ txid: 'cd'.repeat(32), vout: 1 }],
      [
        { kind: 'hidden', script: receive(3) },
        { kind: 'fee', amount: 45n },
      ],
    ),
    3_100_200,
  );
  if (chain.histories.size < 3)
    throw new Error('The LWK vector does not pay a derived script of its wallet.');
  return chain;
}

export interface BackendRecord {
  /** RPC calls the mock had no answer for. */
  unexpected: string[];
  liquidCalls: number;
}

/**
 * Intercepts the proxy endpoints: Bitcoin mainnet connected with no history, Liquid mainnet
 * served by an indexer-only backend with `chain`. Nothing leaves the browser.
 */
export async function mockBackend(page: Page, chain?: LiquidChain): Promise<BackendRecord> {
  const record: BackendRecord = { unexpected: [], liquidCalls: 0 };
  await page.route('**/api/networks', (route) =>
    route.fulfill({
      json: {
        networks: ['mainnet'],
        electrumSourceNetworks: ['mainnet'],
        liquidNetworks: [{ network: 'liquid', bitcoinNetwork: 'mainnet', indexerOnly: true }],
      },
    }),
  );
  await page.route('**/api/status?*', (route) =>
    route.fulfill({ json: { network: 'mainnet', connected: true, height: 900_000 } }),
  );
  // Made-up daily EUR prices, 2024 to 2026, in the shape of mempool's historical-price body.
  const start = Date.UTC(2024, 0, 1) / 1000;
  const prices = Array.from({ length: 3 * 366 }, (_, day) => ({
    time: start + day * 86_400,
    EUR: Math.round(60_000 + 25_000 * Math.sin(day / 90) + day * 20),
  }));
  await page.route('**/api/prices?*', (route) => route.fulfill({ json: { prices } }));
  await page.route('**/api/rpc', (route) => {
    const call = route.request().postDataJSON() as {
      network: string;
      target: string;
      method: string;
      params: (string | number)[];
    };
    const reply = (result: unknown) => route.fulfill({ json: { result } });
    if (call.network === 'liquid') {
      record.liquidCalls++;
      if (call.method === 'blockchain.scripthash.get_history')
        return reply(chain?.histories.get(String(call.params[0])) ?? []);
      if (call.method === 'blockchain.transaction.get') {
        const hex = chain?.raw.get(String(call.params[0]));
        if (hex) return reply(hex);
      }
      if (call.method === 'blockchain.block.header') {
        const height = Number(call.params[0]);
        return reply(
          '00'.repeat(68) +
            le32(1_765_000_000 + (height - 3_100_000) * 60) +
            le32(height) +
            '00'.repeat(40),
        );
      }
    } else if (call.method === 'blockchain.scripthash.get_history') return reply([]);
    record.unexpected.push(`${call.network} ${call.target} ${call.method}`);
    return route.fulfill({
      status: 400,
      json: { error: 'Unsupported synthetic fixture request' },
    });
  });
  return record;
}

/**
 * Give the keyless Bitcoin wallets of a unit-test fixture the public BIP84 test key (see
 * bitcoin.ts), so the workspace passes the export validation the browser runs before saving.
 * Each address moves to the derived receive address of the same index, and every output paying
 * an old address pays the new one.
 */
export function withPublicTestKey(workspace: Workspace): Workspace {
  const scripts = new Map<string, string>();
  for (const wallet of workspace.wallets.definitions) {
    if (wallet.key) continue;
    const derived = deriveAddresses(
      PUBLIC_ZPUB,
      'mainnet',
      'p2wpkh',
      0,
      0,
      wallet.addresses.length,
    );
    wallet.key = PUBLIC_ZPUB;
    wallet.scriptType = 'p2wpkh';
    // Scanned already: opening the workspace does not refresh it against the mocked backend.
    wallet.scannedAt = wallet.refreshedAt = '2026-12-01T10:00:00.000Z';
    wallet.scanComplete = true;
    wallet.scanGap = 20;
    wallet.addresses = wallet.addresses.map((entry, index) => {
      const next = derived[index];
      scripts.set(
        bytesToHex(bitcoinAddress.toOutputScript(entry.address)),
        bytesToHex(bitcoinAddress.toOutputScript(next.address)),
      );
      return { ...entry, ...next, branch: 0, index };
    });
  }
  for (const transaction of Object.values(workspace.chainData.transactions)) {
    for (const output of transaction.vout) {
      const hex = output.scriptPubKey?.hex;
      if (hex && scripts.has(hex))
        output.scriptPubKey = { ...output.scriptPubKey, hex: scripts.get(hex)! };
    }
    for (const input of transaction.vin) {
      const hex = input.prevout?.scriptPubKey?.hex;
      if (input.prevout && hex && scripts.has(hex))
        input.prevout = {
          ...input.prevout,
          scriptPubKey: { ...input.prevout.scriptPubKey, hex: scripts.get(hex)! },
        };
    }
  }
  workspace.view.automaticWalletRefresh = false;
  workspace.view.graphNodeIds = buildGraph(workspace).nodes.map((node) => node.id);
  return workspace;
}
