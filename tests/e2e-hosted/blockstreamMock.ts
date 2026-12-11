import { readFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import type { Page } from '@playwright/test';
import { Transaction as BitcoinTransaction } from 'bitcoinjs-lib';
import { decodeElementsTransaction } from '../../src/Core/Liquid/elementsTransaction';
import { PUBLIC_CHAIN_GENESIS } from '../../src/Core/ChainData/esplora/contract';

/*
 * The hosted site's browser tests never reach a real server. Requests to Blockstream are answered
 * here from synthetic data: the public BIP84 test vector wallet (one synthetic payment to its
 * second receive address) and the public LWK mainnet vector b93dbfb3 (output 0 pays the LWK
 * elsh(wpkh) test wallet). Heights, block hashes and times are synthetic. Every other outside
 * request, and every path the mock does not know, fails the test.
 */

export const PROVIDER_ORIGIN = 'https://blockstream.info';
const STATIC_PATH =
  /^\/(?:|index\.html|assets\/[\w.-]+|brand\/[\w.-]+|demo\/test-workspace\.chaingraph|favicon[\w.-]*|apple-touch-icon\.png|android-chrome-[\w.-]+|site\.webmanifest)$/;

/** Public BIP84 test vector (CC0), mainnet; its receive address 1 gets the synthetic payment. */
export const BIP84_ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
const PAID_SCRIPT = '00149c90f934ea51fa0f6504177043e0908da6929983';
const OTHER_SCRIPT = `0014${'22'.repeat(20)}`;
/** Public LWK mainnet test descriptor (watch-only), paired with the b93dbfb3 vector. */
export const LWK_MAINNET_DESCRIPTOR =
  "ct(slip77(0371e66dde8ab9f3cb19d2c20c8fa2d7bd1ddc73454e6b7ef15f0c5f624d4a86),elsh(wpkh([75ea4a43/49'/1776'/0']xpub6D3Y5EKNsmegjE7azkF2foAYFivHrV5u7tcnN2TXELxv1djNtabCHtp3jMvxqEhTU737mYSUqHD1sA5MdZXQ8DWJLNft1gwtpzXZDsRnrZd/<0;1>/*)))#efvhq75f";

const BITCOIN_HEIGHT = 800_000;
const LIQUID_HEIGHT = 3_000_000;
const blockHash = (height: number) => `b${height.toString(16).padStart(63, '0')}`;
const confirmed = (height: number) => ({
  confirmed: true,
  block_height: height,
  block_hash: blockHash(height),
  block_time: 1_700_000_000 + (height % 100_000),
});
const scriptHash = (script: string) => bytesToHex(sha256(hexToBytes(script)));

function bitcoinPayment() {
  const tx = new BitcoinTransaction();
  tx.version = 2;
  tx.addInput(new Uint8Array(32).fill(7), 0, 0xfffffffd);
  tx.addOutput(hexToBytes(PAID_SCRIPT), 50_000n);
  tx.addOutput(hexToBytes(OTHER_SCRIPT), 1_234n);
  const status = confirmed(BITCOIN_HEIGHT);
  const json = {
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
    fee: 8_766,
    status,
  };
  return { txid: tx.getId(), hex: tx.toHex(), json, status };
}

/** The synthetic Bitcoin payment the mock serves; its txid can be looked up. */
export const BITCOIN_PAYMENT = bitcoinPayment();

function liquidPayment() {
  const hex = readFileSync(
    new URL('../../src/Core/Liquid/testVectors/lwk-mainnet-b93dbfb3.hex', import.meta.url),
    'utf8',
  ).trim();
  const decoded = decodeElementsTransaction(hex);
  return {
    txid: decoded.txid,
    hex,
    ownScriptHash: bytesToHex(sha256(decoded.outputs[0].script)),
    status: confirmed(LIQUID_HEIGHT),
  };
}
const LIQUID_PAYMENT = liquidPayment();

type Reply = { json: unknown } | { text: string } | undefined;

function bitcoinReply(path: string, genesis: string, withPayment: boolean): Reply {
  const payment = BITCOIN_PAYMENT;
  if (path === '/block-height/0') return { text: genesis };
  if (path === '/blocks/tip/height') return { text: String(BITCOIN_HEIGHT + 100) };
  if (path === '/blocks/tip/hash') return { text: blockHash(BITCOIN_HEIGHT + 100) };
  let match = /^\/block-height\/(\d+)$/.exec(path);
  if (match) return { text: blockHash(Number(match[1])) };
  match = /^\/block\/([0-9a-f]{64})(\/status)?$/.exec(path);
  if (match && match[1] === blockHash(BITCOIN_HEIGHT))
    return match[2]
      ? { json: { in_best_chain: true, height: BITCOIN_HEIGHT } }
      : {
          json: {
            id: match[1],
            height: BITCOIN_HEIGHT,
            timestamp: payment.status.block_time,
            tx_count: 1,
            merkle_root: payment.txid,
          },
        };
  const paid = withPayment ? scriptHash(PAID_SCRIPT) : undefined;
  match = /^\/scripthash\/([0-9a-f]{64})(\/txs(?:\/chain\/[0-9a-f]{64})?|\/utxo)?$/.exec(path);
  if (match) {
    const own = match[1] === paid;
    if (match[2] === '/utxo')
      return {
        json: own ? [{ txid: payment.txid, vout: 0, status: payment.status, value: 50_000 }] : [],
      };
    if (match[2]?.startsWith('/txs/chain/')) return { json: [] };
    if (match[2] === '/txs') return { json: own ? [payment.json] : [] };
    const stats = (funded: number) => ({
      funded_txo_count: funded ? 1 : 0,
      funded_txo_sum: funded,
      spent_txo_count: 0,
      spent_txo_sum: 0,
      tx_count: funded ? 1 : 0,
    });
    return { json: { chain_stats: stats(own ? 50_000 : 0), mempool_stats: stats(0) } };
  }
  if (!withPayment) return undefined;
  if (path === `/tx/${payment.txid}/hex`) return { text: payment.hex };
  if (path === `/tx/${payment.txid}`) return { json: payment.json };
  if (path === `/tx/${payment.txid}/status`) return { json: payment.status };
  if (path === `/tx/${payment.txid}/outspends`)
    return { json: [{ spent: false }, { spent: false }] };
  return undefined;
}

function liquidReply(path: string, genesis: string, withPayment: boolean): Reply {
  const payment = LIQUID_PAYMENT;
  if (path === '/block-height/0') return { text: genesis };
  if (path === '/blocks/tip/height') return { text: String(LIQUID_HEIGHT + 100) };
  const match = /^\/scripthash\/([0-9a-f]{64})\/txs$/.exec(path);
  if (match)
    return {
      json:
        withPayment && match[1] === payment.ownScriptHash
          ? [{ txid: payment.txid, status: payment.status }]
          : [],
    };
  if (withPayment && path === `/tx/${payment.txid}/hex`) return { text: payment.hex };
  return undefined;
}

/** Answers one Blockstream path, or undefined for a path the mock does not know. */
function blockstreamReply(pathname: string): Reply {
  const bases: Array<[string, (path: string) => Reply]> = [
    ['/liquidtestnet/api', (path) => liquidReply(path, PUBLIC_CHAIN_GENESIS.liquidtestnet, false)],
    ['/liquid/api', (path) => liquidReply(path, PUBLIC_CHAIN_GENESIS.liquid, true)],
    ['/testnet4/api', (path) => bitcoinReply(path, PUBLIC_CHAIN_GENESIS.testnet4, false)],
    ['/api', (path) => bitcoinReply(path, PUBLIC_CHAIN_GENESIS.mainnet, true)],
  ];
  for (const [base, reply] of bases)
    if (pathname.startsWith(`${base}/`)) return reply(pathname.slice(base.length));
  return undefined;
}

/**
 * Serves the site's own files, answers Blockstream from the mock and aborts everything else.
 * `violations`: requests to any other host or path; `unknown`: Blockstream paths the mock does
 * not know (answered 404); `problems`: page errors, console errors (CSP violations are console
 * errors) and failed responses.
 */
export function guardRequests(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const violations: string[] = [];
  const problems: string[] = [];
  const providerRequests: string[] = [];
  const unknown: string[] = [];
  const wasmDataFetches: string[] = [];
  void page.context().route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    if (url.origin === PROVIDER_ORIGIN && request.method() === 'GET' && !url.search) {
      providerRequests.push(url.pathname);
      const reply = blockstreamReply(url.pathname);
      const cors = { 'access-control-allow-origin': '*' };
      if (!reply) {
        unknown.push(url.pathname);
        return route.fulfill({ status: 404, headers: cors, body: 'not in the mock' });
      }
      return 'json' in reply
        ? route.fulfill({
            status: 200,
            headers: { ...cors, 'content-type': 'application/json' },
            body: JSON.stringify(reply.json),
          })
        : route.fulfill({
            status: 200,
            headers: { ...cors, 'content-type': 'text/plain' },
            body: reply.text,
          });
    }
    if (url.origin !== origin || request.method() !== 'GET' || !STATIC_PATH.test(url.pathname)) {
      violations.push(`${request.method()} ${request.url()}`);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // Known and tracked separately: the Liquid library's loader first tries fetch() on its own
    // embedded WebAssembly data: URI, which connect-src refuses, then decodes it directly. The
    // load still succeeds. Only that exact attempt is tolerated; any other error fails.
    if (
      /^(?:Connecting to |Fetch API cannot load )'?data:application\/octet-stream;base64,AGFzbQ/.test(
        text,
      )
    )
      return void wasmDataFetches.push(text.slice(0, 40));
    problems.push(text);
  });
  return { violations, problems, providerRequests, unknown, wasmDataFetches };
}
