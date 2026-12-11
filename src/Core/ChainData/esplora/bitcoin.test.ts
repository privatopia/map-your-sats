import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { Transaction as BitcoinTransaction } from 'bitcoinjs-lib';
import { describe, expect, it } from 'vitest';
import {
  fakeServer,
  instantThrottle,
  type FakeRoutes,
} from '../../../../tests/fixtures/esploraServer';
import { scriptHashHex } from '../../Bitcoin/scripts';
import { bitcoinTransactionFromEsplora, EsploraBitcoinReader } from './bitcoin';
import { publicChainFailure } from './client';
import {
  esploraScriptHashFromElectrum,
  HOSTED_MAX_HISTORY_PER_SCRIPT,
  PUBLIC_CHAIN_GENESIS,
  type EsploraBitcoinTransaction,
  type EsploraHistoryEntry,
  type EsploraScriptHash,
} from './contract';

// Synthetic transactions, hashes and heights only; no real network.
const BASE = 'https://blockstream.info/testnet4/api';
const GENESIS = { '/block-height/0': `${PUBLIC_CHAIN_GENESIS.testnet4}\n` };
const SCRIPT_HASH = 'c'.repeat(64) as EsploraScriptHash;
const P2WPKH = `0014${'11'.repeat(20)}`;
const P2WPKH_OTHER = `0014${'22'.repeat(20)}`;

const id = (n: number) => n.toString(16).padStart(64, '0');
const blockHash = (height: number) => `b${height.toString(16).padStart(63, '0')}`;
const mempool = (n: number): EsploraHistoryEntry => ({ txid: id(n), status: { confirmed: false } });
const confirmedAt = (n: number, height: number): EsploraHistoryEntry => ({
  txid: id(n),
  status: {
    confirmed: true,
    block_height: height,
    block_hash: blockHash(height),
    block_time: 1_700_000_000 + height,
  },
});

function reader(routes: FakeRoutes) {
  const server = fakeServer(BASE, { ...GENESIS, ...routes });
  return {
    server,
    reader: new EsploraBitcoinReader('blockstream', 'testnet4', {
      fetch: server.fetch,
      throttle: instantThrottle(),
    }),
  };
}

async function failureOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeDefined();
  return publicChainFailure(error);
}

const firstPage = `/scripthash/${SCRIPT_HASH}/txs`;
const chainPage = (last: number) => `/scripthash/${SCRIPT_HASH}/txs/chain/${id(last)}`;

describe('network check', () => {
  it('checks the genesis block once and then serves requests', async () => {
    const { reader: esplora, server } = reader({ '/blocks/tip/height': '120' });
    await expect(esplora.tipHeight()).resolves.toBe(120);
    await expect(esplora.tipHeight()).resolves.toBe(120);
    expect(server.paths()).toEqual(['/block-height/0', '/blocks/tip/height', '/blocks/tip/height']);
  });

  it('refuses a server whose genesis block belongs to another network', async () => {
    const { reader: esplora, server } = reader({
      '/block-height/0': PUBLIC_CHAIN_GENESIS.mainnet,
      '/blocks/tip/height': '120',
    });
    expect(await failureOf(esplora.tipHeight())).toBe('conflicting-evidence');
    expect(server.paths()).toEqual(['/block-height/0']);
    // A failed check is not cached as a pass.
    expect(await failureOf(esplora.scriptHashHistory(SCRIPT_HASH))).toBe('conflicting-evidence');
    expect(server.paths()).toEqual(['/block-height/0', '/block-height/0']);
  });

  it('accepts only Bitcoin networks', () => {
    expect(() => new EsploraBitcoinReader('blockstream', 'liquid' as 'mainnet')).toThrow();
  });
});

describe('script hash byte order', () => {
  it('asks for the plain SHA256 of the script, not the reversed Electrum hash', async () => {
    // Synthetic P2WPKH script; the expected value is SHA256 over its bytes, as Esplora indexes it.
    const plain = '82d2c7b9ded542f3024bfe1babe73021e1a4894db8b8be6215f96be6737c975b';
    expect(bytesToHex(sha256(hexToBytes(P2WPKH)))).toBe(plain);
    const electrum = scriptHashHex(P2WPKH);
    expect(electrum).toBe(
      hexToBytes(plain)
        .reverse()
        .reduce((s, b) => s + b.toString(16).padStart(2, '0'), ''),
    );
    const esploraHash = esploraScriptHashFromElectrum(electrum);
    expect(esploraHash).toBe(plain);

    const { reader: esplora, server } = reader({ [`/scripthash/${plain}/txs`]: [] });
    await expect(esplora.scriptHashHistory(esploraHash)).resolves.toEqual([]);
    expect(server.paths()).toContain(`/scripthash/${plain}/txs`);
    expect(server.paths().some((path) => path.includes(electrum))).toBe(false);
  });
});

describe('script hash history', () => {
  it('pages through confirmed history, keeps mempool first and drops repeats at page edges', async () => {
    // Page 1: two mempool entries, then 25 confirmed from height 200 down; the last three share
    // block 150. Page 2 repeats the last two of block 150 (same placement) before going on.
    const page1 = [
      mempool(1),
      mempool(2),
      ...Array.from({ length: 22 }, (_, i) => confirmedAt(100 + i, 200 - i)),
      confirmedAt(122, 150),
      confirmedAt(123, 150),
      confirmedAt(124, 150),
    ];
    const page2 = [
      confirmedAt(123, 150),
      confirmedAt(124, 150),
      confirmedAt(125, 150),
      ...Array.from({ length: 22 }, (_, i) => confirmedAt(126 + i, 149 - i)),
    ];
    const page3 = [confirmedAt(148, 120), confirmedAt(149, 120), confirmedAt(150, 7)];
    const { reader: esplora, server } = reader({
      [firstPage]: page1,
      [chainPage(124)]: page2,
      [chainPage(147)]: page3,
    });
    const history = await esplora.scriptHashHistory(SCRIPT_HASH);
    expect(server.paths()).toEqual(['/block-height/0', firstPage, chainPage(124), chainPage(147)]);
    expect(history.map((entry) => entry.txid)).toEqual([
      id(1),
      id(2),
      ...Array.from({ length: 49 }, (_, i) => id(100 + i)),
      id(149),
      id(150),
    ]);
    expect(new Set(history.map((entry) => entry.txid)).size).toBe(history.length);
    expect(history[0].status).toEqual({ confirmed: false });
    expect(history.at(-1)?.status).toMatchObject({ confirmed: true, block_height: 7 });
  });

  it('stops after a short first page and returns mempool-only history', async () => {
    const { reader: esplora, server } = reader({ [firstPage]: [mempool(9)] });
    await expect(esplora.scriptHashHistory(SCRIPT_HASH)).resolves.toEqual([mempool(9)]);
    expect(server.paths()).toEqual(['/block-height/0', firstPage]);
  });

  it('rejects a repeated txid with a different block', async () => {
    const page1 = Array.from({ length: 25 }, (_, i) => confirmedAt(i + 1, 300 - i));
    const moved = {
      ...confirmedAt(25, 276),
      status: { ...confirmedAt(25, 276).status, block_hash: 'e'.repeat(64) },
    };
    const { reader: esplora } = reader({ [firstPage]: page1, [chainPage(25)]: [moved] });
    expect(await failureOf(esplora.scriptHashHistory(SCRIPT_HASH))).toBe('conflicting-evidence');
  });

  it('rejects a later page that goes back up the chain', async () => {
    const page1 = Array.from({ length: 25 }, (_, i) => confirmedAt(i + 1, 300 - i));
    const { reader: esplora } = reader({
      [firstPage]: page1,
      [chainPage(25)]: [confirmedAt(99, 290)],
    });
    expect(await failureOf(esplora.scriptHashHistory(SCRIPT_HASH))).toBe('conflicting-evidence');
  });

  it('rejects a full page that adds nothing instead of looping', async () => {
    const page1 = Array.from({ length: 25 }, (_, i) => confirmedAt(i + 1, 100));
    const { reader: esplora } = reader({ [firstPage]: page1, [chainPage(25)]: page1 });
    expect(await failureOf(esplora.scriptHashHistory(SCRIPT_HASH))).toBe('invalid-response');
  });

  it('rejects mempool entries on a confirmed page and mempool after confirmed entries', async () => {
    const page1 = Array.from({ length: 25 }, (_, i) => confirmedAt(i + 1, 300 - i));
    const one = reader({ [firstPage]: page1, [chainPage(25)]: [mempool(77)] });
    expect(await failureOf(one.reader.scriptHashHistory(SCRIPT_HASH))).toBe('invalid-response');
    const two = reader({ [firstPage]: [confirmedAt(1, 10), mempool(2)] });
    expect(await failureOf(two.reader.scriptHashHistory(SCRIPT_HASH))).toBe('invalid-response');
  });

  it('reports a full mempool part as a history limit, since the server may have cut it', async () => {
    const page1 = Array.from({ length: 50 }, (_, i) => mempool(i + 1));
    const { reader: esplora } = reader({ [firstPage]: page1 });
    expect(await failureOf(esplora.scriptHashHistory(SCRIPT_HASH))).toBe('history-limit');
  });

  it(`stops with history-limit beyond ${HOSTED_MAX_HISTORY_PER_SCRIPT} entries`, async () => {
    const routes: FakeRoutes = {};
    const page = (start: number) =>
      Array.from({ length: 25 }, (_, i) => confirmedAt(start + i, 1_000_000 - start - i));
    routes[firstPage] = page(1);
    for (let start = 26; start < 1_200; start += 25) routes[chainPage(start - 1)] = page(start);
    const { reader: esplora, server } = reader(routes);
    expect(await failureOf(esplora.scriptHashHistory(SCRIPT_HASH))).toBe('history-limit');
    expect(server.paths().length).toBeLessThanOrEqual(
      2 + Math.ceil(HOSTED_MAX_HISTORY_PER_SCRIPT / 25),
    );
  });
});

function syntheticTransaction(seed: number, values = [50_000n, 1_234n]) {
  const tx = new BitcoinTransaction();
  tx.version = 2;
  tx.addInput(new Uint8Array(32).fill(seed), 1, 0xfffffffd);
  tx.addOutput(hexToBytes(P2WPKH), values[0]);
  tx.addOutput(hexToBytes(P2WPKH_OTHER), values[1]);
  return tx;
}

function esploraJson(
  tx: BitcoinTransaction,
  status: EsploraBitcoinTransaction['status'],
): EsploraBitcoinTransaction {
  return {
    txid: tx.getId(),
    version: tx.version,
    locktime: tx.locktime,
    vin: tx.ins.map((input) => ({
      txid: bytesToHex(Uint8Array.from(input.hash).reverse()),
      vout: input.index,
      is_coinbase: false,
      prevout: { scriptpubkey: P2WPKH_OTHER, value: 60_000 },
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

describe('transaction bytes', () => {
  const tx = syntheticTransaction(7);
  const txid = tx.getId();
  const other = syntheticTransaction(8);

  it('returns hex whose local txid matches the request', async () => {
    const { reader: esplora } = reader({ [`/tx/${txid}/hex`]: `${tx.toHex()}\n` });
    await expect(esplora.transactionHex(txid)).resolves.toBe(tx.toHex());
  });

  it('rejects hex of a different transaction', async () => {
    const { reader: esplora } = reader({ [`/tx/${txid}/hex`]: other.toHex() });
    expect(await failureOf(esplora.transactionHex(txid))).toBe('conflicting-evidence');
  });

  it('rejects hex that does not decode', async () => {
    const { reader: esplora } = reader({ [`/tx/${txid}/hex`]: 'deadbeef' });
    expect(await failureOf(esplora.transactionHex(txid))).toBe('invalid-response');
  });

  it('refuses malformed txids before any request', async () => {
    const { reader: esplora, server } = reader({});
    await expect(esplora.transactionHex('ABC')).rejects.toThrow();
    expect(server.calls).toHaveLength(0);
  });

  it('rejects transaction JSON for another txid', async () => {
    const { reader: esplora } = reader({
      [`/tx/${txid}`]: esploraJson(other, { confirmed: false }),
    });
    expect(await failureOf(esplora.transaction(txid))).toBe('conflicting-evidence');
  });
});

describe('verified transactions', () => {
  const tx = syntheticTransaction(7);
  const txid = tx.getId();
  const observation = {
    source: 'esplora' as const,
    provider: 'blockstream',
    observedAt: '2026-12-11T12:00:00.000Z',
  };

  it('builds the app model from bytes, with prevout and placement from JSON, in BTC', async () => {
    const status = {
      confirmed: true as const,
      block_height: 88,
      block_hash: blockHash(88),
      block_time: 1_733_000_000,
    };
    const { reader: esplora } = reader({
      [`/tx/${txid}/hex`]: tx.toHex(),
      [`/tx/${txid}`]: esploraJson(tx, status),
    });
    const result = await esplora.verifiedTransaction(txid);
    expect(result.txid).toBe(txid);
    expect(result.vin).toEqual([
      {
        txid: '07'.repeat(32),
        vout: 1,
        sequence: 0xfffffffd,
        prevout: {
          value: 0.0006,
          scriptPubKey: { hex: P2WPKH_OTHER, address: expect.stringMatching(/^tb1q/) },
        },
      },
    ]);
    expect(result.vout.map((output) => [output.n, output.value, output.scriptPubKey.hex])).toEqual([
      [0, 0.0005, P2WPKH],
      [1, 0.00001234, P2WPKH_OTHER],
    ]);
    expect(result.status).toMatchObject({
      kind: 'confirmed',
      blockHeight: 88,
      blockhash: blockHash(88),
      blocktime: 1_733_000_000,
      observation: { source: 'esplora', provider: 'blockstream' },
    });
  });

  it('marks unconfirmed transactions as mempool observations', () => {
    const result = bitcoinTransactionFromEsplora(
      tx.toHex(),
      esploraJson(tx, { confirmed: false }),
      'testnet4',
      observation,
    );
    expect(result.status).toEqual({ kind: 'mempool', confirmations: 0, observation });
  });

  it('rejects JSON whose outputs or outpoints differ from the bytes', () => {
    const json = esploraJson(tx, { confirmed: false });
    const inflated = { ...json, vout: [{ ...json.vout[0], value: 50_001 }, json.vout[1]] };
    const moved = { ...json, vin: [{ ...json.vin[0], vout: 2 }] };
    const fewer = { ...json, vout: [json.vout[0]] };
    for (const claim of [inflated, moved, fewer])
      expect(
        publicChainFailure(
          (() => {
            try {
              bitcoinTransactionFromEsplora(tx.toHex(), claim, 'testnet4', observation);
            } catch (error) {
              return error;
            }
          })(),
        ),
      ).toBe('conflicting-evidence');
  });
});

describe('blocks, status and balances', () => {
  const hash = blockHash(88);

  it('reads a block time after the block id matched', async () => {
    const block = {
      id: hash,
      height: 88,
      timestamp: 1_733_000_000,
      tx_count: 3,
      merkle_root: 'd'.repeat(64),
    };
    const { reader: esplora } = reader({ [`/block/${hash}`]: block });
    await expect(esplora.blockTime(hash)).resolves.toBe(1_733_000_000);
  });

  it('rejects a block answered for another hash', async () => {
    const block = {
      id: blockHash(89),
      height: 89,
      timestamp: 1,
      tx_count: 1,
      merkle_root: 'd'.repeat(64),
    };
    const { reader: esplora } = reader({ [`/block/${hash}`]: block });
    expect(await failureOf(esplora.blockTime(hash))).toBe('conflicting-evidence');
  });

  it('reads transaction status, mempool included', async () => {
    const txid = id(5);
    const { reader: esplora } = reader({ [`/tx/${txid}/status`]: { confirmed: false } });
    await expect(esplora.transactionStatus(txid)).resolves.toEqual({ confirmed: false });
  });

  it('reads UTXOs including mempool ones', async () => {
    const utxos = [
      { txid: id(1), vout: 0, value: 1000, status: { confirmed: false } },
      { txid: id(2), vout: 3, value: 5, status: confirmedAt(2, 50).status },
    ];
    const { reader: esplora } = reader({ [`/scripthash/${SCRIPT_HASH}/utxo`]: utxos });
    await expect(esplora.scriptHashUtxos(SCRIPT_HASH)).resolves.toEqual(utxos);
  });
});
