import { address } from 'bitcoinjs-lib';
import { expect, it, vi } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { searchStatementPaths } from './statementPaths';
import type { Transaction } from '../../ChainData';
import { TransactionFetchScope } from '../../ChainData/transactionScheduler';
import { runConnectionScan } from '../ConnectionScan/connectionScan';
import { createConnectionScanFetch } from '../ConnectionScan/connectionScanFetch';
import type { ConnectionScanRunnerOptions } from '../ConnectionScan/connectionScanRunner';

const id = (n: number) => n.toString(16).padStart(64, '0');
const endpoint = (n: number) => address.toBech32(new Uint8Array(20).fill(n), 0, 'tb');
const at = '2024-03-01T08:00:00Z';
function chain(n: number): Transaction {
  return {
    txid: id(n),
    status: { kind: 'confirmed', blocktime: Date.parse(at) / 1000 + n * 600, blockHeight: 100 + n },
    vin: n === 1 ? [{ coinbase: '00' }] : [{ txid: id(n - 1), vout: 0 }],
    vout: [
      {
        n: 0,
        value: (100000 - n * 100) / 1e8,
        scriptPubKey: {
          address: endpoint(n),
          hex: '0014' + n.toString(16).padStart(2, '0').repeat(20),
        },
      },
    ],
  };
}
function fixture() {
  let w = createWorkspace('Path fixture', 'testnet4');
  w = {
    ...w,
    trades: {
      entries: [
        {
          id: crypto.randomUUID(),
          kind: 'withdrawal',
          source: 'bitcoin-de',
          sats: 99900,
          address: endpoint(1),
          occurredAt: at,
        },
        {
          id: crypto.randomUUID(),
          kind: 'deposit',
          source: 'bitvavo',
          sats: 99400,
          address: endpoint(6),
          occurredAt: at,
        },
      ],
    },
  };
  const read = {
    addressHistory: vi.fn(async (a: string) => ({
      history: [{ height: 1, tx_hash: a === endpoint(1) ? id(1) : id(6) }],
      truncated: false,
    })),
    transaction: vi.fn(async (hash: string) => chain(parseInt(hash, 16))),
  };
  const scope = new TransactionFetchScope('testnet4');
  return { w, read, scope };
}
it('matches two CSV outputs and traces five actual spends, with different received amounts and no loaded wallet', async () => {
  const { w, read, scope } = fixture();
  // The exchange debited 100,000 sats including its recorded 100-sat fee.
  w.trades!.entries[0] = {
    ...w.trades!.entries[0],
    source: 'bitvavo',
    sats: 100000,
    feeAmount: 100,
    feeCurrency: 'BTC',
  };
  const scan = async (options: ConnectionScanRunnerOptions) => {
    const adapter = createConnectionScanFetch(
      { ...options, signal: options.signal! },
      {
        fetchTransaction: async (_network, hash) => chain(parseInt(hash, 16)),
        fetchIndexedSpenders: async () => undefined,
        fetchHistory: async () => [],
      },
    );
    const run = await runConnectionScan({
      ...options.request,
      resolveNeighbors: adapter.resolveNeighbors,
    });
    return { run, evidence: adapter.evidence };
  };
  const report = await searchStatementPaths(
    w,
    read,
    scope,
    new AbortController().signal,
    () => {},
    scan,
  );
  expect(report.issues).toEqual([]);
  expect(report.paths.map((p) => p.transactions.map((tx) => tx.txid))).toEqual([
    Array.from({ length: 6 }, (_, i) => id(i + 1)),
  ]);
  expect(w.chainData.transactions).toEqual({});
});
it('distinguishes ambiguous, invalid and incomplete endpoint data and never searches a guessed path', async () => {
  const { w, read, scope } = fixture();
  w.trades!.entries.push(
    { ...w.trades!.entries[0], id: crypto.randomUUID() },
    { ...w.trades!.entries[0], id: crypto.randomUUID(), address: 'not a bitcoin address' },
  );
  read.addressHistory.mockImplementation(async (a) => ({
    history: [{ height: 1, tx_hash: a === endpoint(1) ? id(1) : id(6) }],
    truncated: a === endpoint(6),
  }));
  const scan = vi.fn();
  const report = await searchStatementPaths(
    w,
    read,
    scope,
    new AbortController().signal,
    () => {},
    scan,
  );
  expect(report.issues.map((i) => i.reason).sort()).toEqual([
    'address',
    'ambiguous',
    'ambiguous',
    'history',
  ]);
  expect(scan).not.toHaveBeenCalled();
});

it('distinguishes observed mempool placement, missing block time and an unreadable transaction', async () => {
  const { w, scope } = fixture();
  const rows = w.trades!.entries;
  rows.push({ ...rows[0], id: crypto.randomUUID(), sats: 88, reportedTxid: id(3) });
  const read = {
    addressHistory: async (a: string) => ({
      history: [
        { height: a === endpoint(1) ? 0 : 106, tx_hash: a === endpoint(1) ? id(1) : id(6) },
      ],
      truncated: false,
    }),
    transaction: async (txid: string): Promise<Transaction> => {
      if (txid === id(3)) throw new Error('Synthetic rejected lookup');
      const tx = chain(parseInt(txid, 16));
      return {
        ...tx,
        status: txid === id(1) ? { kind: 'unknown' } : { kind: 'confirmed', blockHeight: 106 },
      };
    },
  };
  const scan = vi.fn();
  const result = await searchStatementPaths(w, read, scope, scope.signal, vi.fn(), scan);
  expect(result.issues.map((i) => i.reason).sort()).toEqual([
    'blocktime',
    'unavailable',
    'unconfirmed',
  ]);
  expect(result.traced).toBe(false);
  expect(scan).not.toHaveBeenCalled();
});

it('does not assign an output claimed by another booking with multiple candidates', async () => {
  const { w, read, scope } = fixture();
  const first = w.trades!.entries[0];
  w.trades!.entries.push({ ...first, id: 'named', reportedTxid: id(1) });
  read.addressHistory.mockImplementation(async (address) => ({
    history: (address === endpoint(1) ? [1, 7] : [6]).map((n) => ({ tx_hash: id(n), height: n })),
    truncated: false,
  }));
  read.transaction.mockImplementation(async (txid) => ({
    ...chain(txid === id(7) ? 1 : parseInt(txid, 16)),
    txid,
  }));
  const scan = vi.fn();
  const report = await searchStatementPaths(w, read, scope, scope.signal, vi.fn(), scan);
  expect(
    report.issues
      .filter((i) => i.reason === 'ambiguous')
      .map((i) => i.booking.id)
      .sort(),
  ).toEqual([first.id, 'named'].sort());
  expect(scan).not.toHaveBeenCalled();
});

it('uses a Bitcoin.de reference found in address history and checks the amount and date before accepting it', async () => {
  const { w, read, scope } = fixture();
  w.trades!.entries[0].externalRef = 'withdrawal:' + id(1);
  w.trades!.entries[1] = {
    ...w.trades!.entries[0],
    id: crypto.randomUUID(),
    kind: 'deposit',
    externalRef: 'deposit:' + id(1),
  };
  read.addressHistory.mockResolvedValue({
    history: [
      { tx_hash: id(1), height: 1 },
      { tx_hash: id(3), height: 3 },
    ],
    truncated: false,
  });
  const result = await searchStatementPaths(w, read, scope, scope.signal, vi.fn(), vi.fn());
  expect(result.paths).toHaveLength(1);
  expect(read.transaction.mock.calls.map(([txid]) => txid)).toEqual([id(1)]);
  w.trades!.entries[1].occurredAt = '2020-01-01';
  expect(
    (await searchStatementPaths(w, read, scope, scope.signal, vi.fn(), vi.fn())).paths,
  ).toHaveLength(0);
});
