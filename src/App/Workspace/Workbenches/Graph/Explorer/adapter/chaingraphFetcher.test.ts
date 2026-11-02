import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Transaction } from '../../../../../../Core/ChainData';
import type { SpendingLoadResult } from '../../../../../../Core/ChainData/api';
import {
  fetchCurrentUtxo,
  type UtxoObservation,
} from '../../../../../../Core/ChainData/utxoStatus';
import { createWorkspace } from '../../../../../../Core/Workspace/createWorkspace';
import { createWorkspacePersistence } from '../../../../../../Core/Workspace/Persistence';
import { WorkspaceStore } from '../../../../../../Core/Workspace/Session/WorkspaceStore';
import { createChainDataAcquisition } from '../../../../../../Core/Workspace/Session/chainDataAcquisition';
import {
  createChaingraphFetcher,
  ExplorerTransactionCache,
  type ExplorerReads,
  type ExplorerWorkspace,
} from './chaingraphFetcher';

const id = (n: number) => n.toString(16).padStart(64, '0');
const P2WPKH = `0014${'11'.repeat(20)}`;

const parent: Transaction = {
  txid: id(1),
  vin: [{ txid: id(100), vout: 0, prevout: { value: 1, scriptPubKey: { hex: P2WPKH } } }],
  vout: [
    { n: 0, value: 0.4, scriptPubKey: { hex: P2WPKH } },
    { n: 1, value: 0.3, scriptPubKey: { hex: P2WPKH } },
    { n: 2, value: 0, scriptPubKey: { hex: '6a0568656c6c6f' } },
  ],
  status: { kind: 'confirmed', blockHeight: 100 },
};
const spender = (n: number, vout: number, extraInputs = 0): Transaction => ({
  txid: id(n),
  vin: [
    ...Array.from({ length: extraInputs }, (_, i) => ({ txid: id(500 + i), vout: 0 })),
    { txid: parent.txid, vout },
  ],
  vout: [{ n: 0, value: 0.1, scriptPubKey: { hex: P2WPKH } }],
  status: { kind: 'confirmed', blockHeight: 101 + n },
});

function workspaceOf(transactions: Transaction[]): ExplorerWorkspace {
  return {
    network: 'mainnet',
    chainData: { transactions: Object.fromEntries(transactions.map((tx) => [tx.txid, tx])) },
  };
}

function spendingResult(
  transactions: Transaction[],
  provenance: SpendingLoadResult['provenance'],
): SpendingLoadResult {
  return { transactions, truncated: provenance.fallback === 'partial', provenance };
}

function setup(transactions: Transaction[], reads: Partial<ExplorerReads> = {}, limit?: number) {
  const workspace = workspaceOf(transactions);
  const transaction = vi.fn<ExplorerReads['transaction']>(async (txid) => {
    throw new Error(`unexpected read ${txid}`);
  });
  const allReads: ExplorerReads = { transaction, ...reads };
  const fetcher = createChaingraphFetcher({
    network: 'mainnet',
    getWorkspace: () => workspace,
    reads: allReads,
    cache: new ExplorerTransactionCache('mainnet', limit),
  });
  return { workspace, fetcher, reads: allReads };
}

const unspent = (txid: string, vout: number): UtxoObservation => ({
  network: 'mainnet',
  txid,
  vout,
  checkedAt: '2026-01-01T00:00:00.000Z',
  includeMempool: true,
  status: 'unspent',
});

describe('getTransaction', () => {
  it('serves workspace transactions without a node read', async () => {
    const { fetcher, reads } = setup([parent]);
    const graph = await fetcher.getTransaction(parent.txid.toUpperCase());
    expect(graph.txid).toBe(parent.txid);
    expect(graph.vout.map((output) => output.value)).toEqual([40_000_000, 30_000_000, 0]);
    expect(reads.transaction).not.toHaveBeenCalled();
  });

  it('reads once from the node at visible priority and caches the result', async () => {
    const remote = spender(9, 0);
    const transaction = vi.fn<ExplorerReads['transaction']>(async () => remote);
    const { fetcher } = setup([parent], { transaction });
    const first = await fetcher.getTransaction(remote.txid);
    const second = await fetcher.getTransaction(remote.txid);
    expect(second).toEqual(first);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction.mock.calls[0][2]).toBe('visible');
    // The prevout comes from the workspace parent, so the fee is derivable.
    expect(first.feeKnown).toBe(true);
    expect(first.fee).toBe(30_000_000);
  });

  it('bounds the session cache', async () => {
    const transaction = vi.fn<ExplorerReads['transaction']>(async (txid) => ({
      ...spender(0, 0),
      txid,
    }));
    const { fetcher } = setup([parent], { transaction }, 2);
    for (const n of [11, 12, 13]) await fetcher.getTransaction(id(n));
    await fetcher.getTransaction(id(13));
    expect(transaction).toHaveBeenCalledTimes(3);
    await fetcher.getTransaction(id(11));
    expect(transaction).toHaveBeenCalledTimes(4);
  });

  it('rejects a different network, a mismatched reply and malformed IDs', async () => {
    const cache = new ExplorerTransactionCache('mainnet');
    expect(() =>
      createChaingraphFetcher({
        network: 'testnet4',
        getWorkspace: () => workspaceOf([]),
        cache,
      }),
    ).toThrow(/different network/);
    const wrongNetwork = createChaingraphFetcher({
      network: 'testnet4',
      getWorkspace: () => workspaceOf([parent]),
      cache: new ExplorerTransactionCache('testnet4'),
    });
    await expect(wrongNetwork.getTransaction(parent.txid)).rejects.toThrow(/different network/);
    const { fetcher } = setup([], { transaction: async () => parent });
    await expect(fetcher.getTransaction(id(2))).rejects.toThrow(/different transaction/);
    await expect(fetcher.getTransaction('not-a-txid')).rejects.toThrow();
  });
});

describe('getTxOutspends', () => {
  it('uses loaded spends without searching when every output is settled locally', async () => {
    const single: Transaction = { ...parent, vout: [parent.vout[0]] };
    const spending = vi.fn<NonNullable<ExplorerReads['spending']>>();
    const { fetcher } = setup([single, spender(5, 0, 2)], { spending });
    expect(await fetcher.getTxOutspends(single.txid)).toEqual([
      { spent: true, txid: id(5), vin: 2, status: { confirmed: true, block_height: 106 } },
    ]);
    expect(spending).not.toHaveBeenCalled();
  });

  it('returns one index-aligned entry per output from an exact lookup', async () => {
    const spending = vi.fn<NonNullable<ExplorerReads['spending']>>(async () =>
      spendingResult([spender(6, 1)], { exact: 'complete' }),
    );
    const currentUtxo = vi.fn<NonNullable<ExplorerReads['currentUtxo']>>(async () =>
      unspent(parent.txid, 0),
    );
    const { fetcher } = setup([parent, spender(5, 0)], { spending, currentUtxo });
    const outspends = await fetcher.getTxOutspends(parent.txid);
    expect(outspends).toEqual([
      { spent: true, txid: id(5), vin: 0, status: { confirmed: true, block_height: 106 } },
      { spent: true, txid: id(6), vin: 0, status: { confirmed: true, block_height: 107 } },
      { spent: false },
    ]);
    // Only the output still open after the search is checked; OP_RETURN is never spendable.
    expect(currentUtxo).not.toHaveBeenCalled();
    expect(spending.mock.calls[0][1]).toBe(1);
  });

  it('marks an exact miss unspent only with a current UTXO check', async () => {
    const result = spendingResult([], { exact: 'complete' });
    const withoutCheck = setup([parent], { spending: async () => result });
    expect(await withoutCheck.fetcher.getTxOutspends(parent.txid)).toEqual([
      { spent: false, unknown: true },
      { spent: false, unknown: true },
      { spent: false },
    ]);
    const currentUtxo = vi.fn<NonNullable<ExplorerReads['currentUtxo']>>(async (txid, vout) =>
      vout === 0 ? unspent(txid, vout) : { ...unspent(txid, vout), status: 'absent' },
    );
    const withCheck = setup([parent], { spending: async () => result, currentUtxo });
    expect(await withCheck.fetcher.getTxOutspends(parent.txid)).toEqual([
      { spent: false },
      { spent: true, unknown: true },
      { spent: false },
    ]);
  });

  it('keeps an output of an unconfirmed transaction unknown when it is absent from the UTXO set', async () => {
    const pending: Transaction = { ...parent, status: { kind: 'mempool' } };
    const currentUtxo = vi.fn<NonNullable<ExplorerReads['currentUtxo']>>(async (txid, vout) => ({
      ...unspent(txid, vout),
      status: 'absent',
    }));
    const { fetcher } = setup([pending], {
      spending: async () => spendingResult([], { exact: 'complete' }),
      currentUtxo,
    });
    expect((await fetcher.getTxOutspends(pending.txid)).slice(0, 2)).toEqual([
      { spent: false, unknown: true },
      { spent: false, unknown: true },
    ]);
    expect(currentUtxo).toHaveBeenCalledTimes(2);
  });

  it('keeps a partial Electrum fallback unknown', async () => {
    const spending = vi.fn<NonNullable<ExplorerReads['spending']>>(async () =>
      spendingResult([spender(6, 1)], { exact: 'not-configured', fallback: 'partial' }),
    );
    const currentUtxo = vi.fn<NonNullable<ExplorerReads['currentUtxo']>>(async () => {
      throw new Error('node unavailable');
    });
    const { fetcher } = setup([parent], { spending, currentUtxo });
    expect(await fetcher.getTxOutspends(parent.txid)).toEqual([
      { spent: false, unknown: true },
      { spent: true, txid: id(6), vin: 0, status: { confirmed: true, block_height: 107 } },
      { spent: false },
    ]);
  });

  it('keeps saved links only when offline, without asking for UTXO status', async () => {
    const currentUtxo = vi.fn<NonNullable<ExplorerReads['currentUtxo']>>();
    const { fetcher } = setup([parent], {
      spending: async () => spendingResult([], { exact: 'not-attempted' }),
      currentUtxo,
    });
    expect((await fetcher.getTxOutspends(parent.txid)).slice(0, 2)).toEqual([
      { spent: false, unknown: true },
      { spent: false, unknown: true },
    ]);
    expect(currentUtxo).not.toHaveBeenCalled();
  });

  it('treats a failed search as unknown and several active spends as unresolved', async () => {
    const { fetcher } = setup([parent, spender(5, 0), spender(6, 0)], {
      spending: async () => {
        throw new Error('history unavailable');
      },
    });
    expect((await fetcher.getTxOutspends(parent.txid)).slice(0, 2)).toEqual([
      { spent: false, unknown: true },
      { spent: false, unknown: true },
    ]);
  });

  it('propagates cancellation', async () => {
    const controller = new AbortController();
    const spending = vi.fn<NonNullable<ExplorerReads['spending']>>(
      (_tx, _vout, signal) =>
        new Promise((_, reject) =>
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
    );
    const { fetcher } = setup([parent], { spending });
    const pending = fetcher.getTxOutspends(parent.txid, controller.signal);
    await vi.waitFor(() => expect(spending).toHaveBeenCalled());
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(fetcher.getTxOutspends(parent.txid, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(spending).toHaveBeenCalledTimes(1);
  });
});

describe('getAddressTxs', () => {
  it('loads a bounded page of history, mempool first, at background priority', async () => {
    const history = Array.from({ length: 30 }, (_, i) => ({ tx_hash: id(200 + i), height: i }));
    const transaction = vi.fn<ExplorerReads['transaction']>(async (txid) => ({
      ...spender(0, 0),
      txid,
    }));
    const { fetcher } = setup([parent], {
      transaction,
      addressHistory: async () => ({ history, truncated: false, scannedAt: '' }),
    });
    const page = await fetcher.getAddressTxs!('bc1qexample');
    expect(page).toHaveLength(25);
    expect(page[0].txid).toBe(id(200));
    expect(page[1].txid).toBe(id(229));
    expect(new Set(transaction.mock.calls.map((call) => call[2]))).toEqual(new Set(['background']));
  });

  it('passes cancellation to the history and transaction reads', async () => {
    const controller = new AbortController();
    const addressHistory = vi.fn<NonNullable<ExplorerReads['addressHistory']>>(async () => ({
      history: [{ tx_hash: id(300), height: 1 }],
      truncated: false,
      scannedAt: '',
    }));
    const transaction = vi.fn<ExplorerReads['transaction']>(async (txid, signal) => {
      controller.abort();
      signal?.throwIfAborted();
      return { ...spender(0, 0), txid };
    });
    const { fetcher } = setup([parent], { transaction, addressHistory });
    await expect(fetcher.getAddressTxs!('bc1qexample', 1, controller.signal)).rejects.toMatchObject(
      { name: 'AbortError' },
    );
    expect(addressHistory.mock.calls[0][1]).toBe(controller.signal);
    expect(transaction.mock.calls[0][1]).toBe(controller.signal);
  });
});

describe('workspace isolation', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads transactions, spenders and UTXO status without changing the workspace', async () => {
    const store = new WorkspaceStore(createWorkspacePersistence());
    const workspace = createWorkspace('Explorer isolation fixture', 'mainnet');
    workspace.chainData.transactions[parent.txid] = parent;
    store.open(workspace, 'public fixture password');
    const session = store.getUnlocked(workspace.id)!;
    const before = session.data;
    const remote = { ...spender(7, 1), status: undefined };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
        const { method, params } = JSON.parse(String(options?.body));
        const result =
          method === 'getrawtransaction'
            ? { ...(params[0] === remote.txid ? remote : spender(8, 0)), confirmations: 0 }
            : method === 'blockchain.scripthash.get_history'
              ? [{ tx_hash: remote.txid, height: 0 }]
              : method === 'gettxout'
                ? null
                : undefined;
        return new Response(JSON.stringify({ result }));
      }),
    );
    const acquisition = createChainDataAcquisition({
      activeWorkspace: workspace,
      getUnlocked: store.getUnlocked,
      fetchScope: session.fetchScope,
    });
    const fetcher = createChaingraphFetcher({
      network: 'mainnet',
      getWorkspace: () => store.getUnlocked(workspace.id)?.data,
      reads: {
        transaction: acquisition.read.transaction,
        spending: acquisition.read.spending,
        currentUtxo: (txid, vout, expected, signal) =>
          fetchCurrentUtxo('mainnet', txid, vout, expected, signal),
      },
      cache: new ExplorerTransactionCache('mainnet'),
    });
    const outspends = await fetcher.getTxOutspends(parent.txid);
    expect(outspends[1]).toMatchObject({ spent: true, txid: remote.txid, vin: 0 });
    // Gone from the UTXO set with no spender found: spent, spender unknown
    expect(outspends[0]).toEqual({ spent: true, unknown: true });
    expect((await fetcher.getTransaction(id(8))).txid).toBe(id(8));
    const after = store.getUnlocked(workspace.id)!.data;
    expect(after).toBe(before);
    expect(Object.keys(after.chainData.transactions)).toEqual([parent.txid]);
  });
});
