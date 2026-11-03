import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../ChainData';
import {
  hiddenTransfer,
  id,
  input,
  output,
  tx,
  workspaceWith,
  X,
  Y,
} from '../../../../tests/fixtures/deep-search-chain';
import { createWorkspace } from '../createWorkspace';
import { validateWorkspace } from '../workspace';
import { findPossibleOwnWallets } from './possibleOwnWallets';
import {
  PossibleOwnWalletDeepSearch,
  type DeepSearchTransport,
} from './possibleOwnWalletsDeepSearch';
import {
  deepSearchContext,
  mergeDeepSearchRecords,
  MAX_DEEP_SEARCH_TRANSACTIONS,
  type DeepSearchOptions,
} from './possibleOwnWalletsDeepSearchRecords';

const OPTIONS: DeepSearchOptions = { depth: 3, budget: 3_000, forward: false };

/** A node holding `chain`; `spenderIndex` answers spender lookups from the same chain. */
function fakeNode(chain: Transaction[], spenderIndex = false) {
  const byId = new Map(chain.map((transaction) => [transaction.txid, transaction]));
  const requested: string[] = [];
  const spenderCalls: number[] = [];
  const transport: DeepSearchTransport = {
    transaction: async (txid, signal) => {
      signal.throwIfAborted();
      requested.push(txid);
      const transaction = byId.get(txid);
      if (!transaction) throw new Error('No such transaction.');
      return structuredClone(transaction);
    },
    spenders: async (points, signal, wanted) => {
      signal.throwIfAborted();
      spenderCalls.push(points.length);
      if (!spenderIndex) return { available: false, transactions: [] };
      const transactions: Transaction[] = [];
      for (const candidate of chain)
        if (
          candidate.vin.some((entry) =>
            points.some((point) => point.txid === entry.txid && point.vout === entry.vout),
          ) &&
          wanted(candidate.txid)
        ) {
          requested.push(candidate.txid);
          transactions.push(structuredClone(candidate));
        }
      return { available: true, transactions };
    },
  };
  return { transport, requested, spenderCalls };
}

const run = (search: PossibleOwnWalletDeepSearch, transport: DeepSearchTransport) =>
  search.run(transport, { signal: new AbortController().signal });

describe('possible own wallets deep search', () => {
  it('finds wallet 1 to X to Y to wallet 3 at depth 2 without loading the hidden transaction', async () => {
    const chain = hiddenTransfer();
    const workspace = workspaceWith(chain.loaded);
    expect(findPossibleOwnWallets(workspace).clusters).toEqual([]);
    const node = fakeNode([...chain.loaded, ...chain.hidden]);
    const before = structuredClone(workspace);

    const search = PossibleOwnWalletDeepSearch.start(workspace, { ...OPTIONS, depth: 2 });
    const result = await run(search, node.transport);

    expect(result.outcome).toBe('complete');
    expect(Object.keys(result.context)).toEqual([chain.b.txid]);
    expect(result.candidates).toBe(1);
    // Only the hidden transaction is fetched; loaded ones are read locally.
    expect(node.requested).toEqual([chain.b.txid]);
    expect(result.counters.fetched).toBe(1);
    expect(workspace).toEqual(before);

    const found = findPossibleOwnWallets(workspace, {
      context: result.context,
      maxContextHops: result.maxContextHops,
    });
    expect(found.clusters).toHaveLength(1);
    const [cluster] = found.clusters;
    expect(cluster.foundByDeepSearch).toBe(true);
    expect(cluster.paths[0].transactionIds).toEqual([chain.a.txid, chain.b.txid, chain.c.txid]);
    expect(cluster.paths[0].contextTransactionIds).toEqual([chain.b.txid]);
    expect(cluster.paths[0].hops).toHaveLength(2);
    // Scored exactly as if the hidden transaction were loaded.
    const loaded = findPossibleOwnWallets(workspaceWith([...chain.loaded, ...chain.hidden]));
    expect(loaded.clusters[0].foundByDeepSearch).toBe(false);
    expect(cluster.factors).toEqual(loaded.clusters[0].factors);
    expect(cluster.score).toBe(loaded.clusters[0].score);
  });

  it('does not reach the transfer at depth 1 and stops at the configured depth', async () => {
    // A three-hop chain: wallet 1 -> X -> Y -> Z -> wallet 3, two hidden transactions.
    const chain = hiddenTransfer();
    const b2 = tx(10, [input(chain.b.txid, 0, Y, 0.5999)], [output(0, 72, 0.5998)], 103);
    const c = tx(11, [input(b2.txid, 0, 72, 0.5998)], [output(0, 5, 0.5997)], 104);
    const workspace = workspaceWith([chain.funding, chain.a, c]);
    const node = fakeNode([chain.funding, chain.a, chain.b, b2, c]);
    const shallow = await run(
      PossibleOwnWalletDeepSearch.start(workspace, { ...OPTIONS, depth: 1 }),
      node.transport,
    );
    expect(shallow.candidates).toBe(0);
    expect(node.requested).toEqual([b2.txid]);
    const deep = await run(
      PossibleOwnWalletDeepSearch.start(workspace, { ...OPTIONS, depth: 2 }),
      node.transport,
    );
    expect(deep.candidates).toBe(1);
    expect(Object.keys(deep.context).sort()).toEqual([chain.b.txid, b2.txid].sort());
  });

  it('stops at a CoinJoin, a large transaction and a coinbase', async () => {
    const chain = hiddenTransfer();
    // Five equal outputs and five inputs: a generic CoinJoin between X and Y.
    const coinJoin = tx(
      3,
      [
        input(chain.a.txid, 0, X, 0.6),
        ...[1, 2, 3, 4].map((n) => input(id(950 + n), 0, 80 + n, 0.11)),
      ],
      [0, 1, 2, 3, 4].map((n) => output(n, n === 0 ? Y : 90 + n, 0.1)),
      102,
    );
    const viaCoinJoin = tx(4, [input(coinJoin.txid, 0, Y, 0.1)], [output(0, 5, 0.0999)], 103);
    const coinJoinResult = await run(
      PossibleOwnWalletDeepSearch.start(
        workspaceWith([chain.funding, chain.a, viaCoinJoin]),
        OPTIONS,
      ),
      fakeNode([coinJoin]).transport,
    );
    expect(coinJoinResult.counters.coinjoin).toBe(1);
    expect(coinJoinResult.candidates).toBe(0);
    expect(coinJoinResult.stops).toEqual({ [coinJoin.txid]: 'coinjoin' });

    const large = tx(
      3,
      [input(chain.a.txid, 0, X, 0.6)],
      Array.from({ length: 11 }, (_, n) => output(n, n === 0 ? Y : 100 + n, 0.05)),
      102,
    );
    const viaLarge = tx(4, [input(large.txid, 0, Y, 0.05)], [output(0, 5, 0.0499)], 103);
    const largeResult = await run(
      PossibleOwnWalletDeepSearch.start(workspaceWith([chain.funding, chain.a, viaLarge]), OPTIONS),
      fakeNode([large]).transport,
    );
    expect(largeResult.counters.large).toBe(1);
    expect(largeResult.candidates).toBe(0);

    const coinbase: Transaction = {
      ...tx(30, [], [output(0, Y, 3.125)], 50),
      vin: [{ coinbase: '03a0bb0d' }],
    };
    const mined = tx(31, [input(coinbase.txid, 0, Y, 3.125)], [output(0, 5, 3.1249)], 200);
    const coinbaseResult = await run(
      PossibleOwnWalletDeepSearch.start(workspaceWith([chain.funding, mined]), OPTIONS),
      fakeNode([coinbase]).transport,
    );
    expect(coinbaseResult.counters.coinbase).toBe(1);

    // A cached stop is not fetched again.
    const node = fakeNode([coinJoin]);
    const again = await run(
      PossibleOwnWalletDeepSearch.start(
        workspaceWith([chain.funding, chain.a, viaCoinJoin]),
        OPTIONS,
        {
          stops: coinJoinResult.stops,
        },
      ),
      node.transport,
    );
    expect(node.requested).toEqual([]);
    expect(again.counters.coinjoin).toBe(1);
  });

  it('stops at the transaction budget and caps the fan-out per depth', async () => {
    // Wallet 3 receives from 40 outside transactions, each with its own outside parent.
    const grandparents = Array.from({ length: 40 }, (_, n) =>
      tx(600 + n, [input(id(700 + n), 0, 500 + n, 0.03)], [output(0, 300 + n, 0.02)], 80),
    );
    const parents = grandparents.map((grandparent, n) =>
      tx(200 + n, [input(grandparent.txid, 0, 300 + n, 0.02)], [output(0, 400 + n, 0.0199)], 90),
    );
    const inflows = parents.map((parent, n) =>
      tx(1000 + n, [input(parent.txid, 0, 400 + n, 0.0199)], [output(0, 5, 0.0198)], 100),
    );
    const workspace = workspaceWith(inflows);

    const node = fakeNode([...parents, ...grandparents]);
    const budget = await run(
      PossibleOwnWalletDeepSearch.start(workspace, { ...OPTIONS, budget: 12 }),
      node.transport,
    );
    expect(budget.outcome).toBe('budget');
    expect(budget.counters.fetched).toBe(12);
    expect(node.requested).toHaveLength(12);

    const capped = fakeNode([...parents, ...grandparents]);
    const fanOut = await run(
      PossibleOwnWalletDeepSearch.start(workspace, { ...OPTIONS, depth: 2 }, {}, 10),
      capped.transport,
    );
    expect(fanOut.outcome).toBe('complete');
    expect(fanOut.counters.fanOut).toBe(30);
    expect(fanOut.counters.fetched).toBe(20);
  });

  it('pauses without losing work and resumes from memory or a checkpoint', async () => {
    const chain = hiddenTransfer();
    const b2 = tx(10, [input(chain.b.txid, 0, Y, 0.5999)], [output(0, 72, 0.5998)], 103);
    const c = tx(11, [input(b2.txid, 0, 72, 0.5998)], [output(0, 5, 0.5997)], 104);
    const workspace = workspaceWith([chain.funding, chain.a, c]);
    const node = fakeNode([chain.b, b2]);
    const search = PossibleOwnWalletDeepSearch.start(workspace, OPTIONS);
    const controller = new AbortController();
    // Pause as soon as the first transaction arrives.
    const paused = search.run(
      {
        transaction: async (txid, signal) => {
          const transaction = await node.transport.transaction(txid, signal);
          controller.abort();
          return transaction;
        },
      },
      { signal: controller.signal },
    );
    await expect(paused).rejects.toMatchObject({ name: 'AbortError' });
    const checkpoint = search.checkpoint()!;
    expect(checkpoint.pending).toEqual([b2.txid]);
    expect(search.progress().counters.fetched).toBe(0);

    const resumed = await run(search, node.transport);
    expect(resumed.candidates).toBe(1);

    // A fresh instance from the checkpoint reaches the same result.
    const fromCheckpoint = PossibleOwnWalletDeepSearch.resume(workspace, checkpoint)!;
    const again = await run(fromCheckpoint, fakeNode([chain.b, b2]).transport);
    expect(Object.keys(again.context).sort()).toEqual(Object.keys(resumed.context).sort());
    // A wallet change invalidates the checkpoint.
    expect(
      PossibleOwnWalletDeepSearch.resume(
        workspaceWith([], [workspace.wallets.definitions[0]]),
        checkpoint,
      ),
    ).toBeUndefined();
  });

  it('meets in the middle one hop forward when the node has a spender index', async () => {
    // Wallet 1 -> X (B) -> Y (D) -> Z -> wallet 3, depth 1 reaches only D backward.
    const chain = hiddenTransfer();
    const d = tx(10, [input(chain.b.txid, 0, Y, 0.5999)], [output(0, 72, 0.5998)], 103);
    const c = tx(11, [input(d.txid, 0, 72, 0.5998)], [output(0, 5, 0.5997)], 104);
    const workspace = workspaceWith([chain.funding, chain.a, c]);
    const withIndex = fakeNode([chain.b, d], true);
    const found = await run(
      PossibleOwnWalletDeepSearch.start(workspace, { ...OPTIONS, depth: 1, forward: true }),
      withIndex.transport,
    );
    expect(found.forward).toBe('done');
    expect(found.candidates).toBe(1);
    expect(Object.keys(found.context).sort()).toEqual([chain.b.txid, d.txid].sort());
    const [cluster] = findPossibleOwnWallets(workspace, {
      context: found.context,
      maxContextHops: found.maxContextHops,
    }).clusters;
    expect(cluster.paths[0].transactionIds).toEqual([chain.a.txid, chain.b.txid, d.txid, c.txid]);

    const withoutIndex = fakeNode([chain.b, d], false);
    const skipped = await run(
      PossibleOwnWalletDeepSearch.start(workspace, { ...OPTIONS, depth: 1, forward: true }),
      withoutIndex.transport,
    );
    expect(skipped.forward).toBe('unavailable');
    expect(skipped.outcome).toBe('complete');
    expect(skipped.candidates).toBe(0);
    expect(withoutIndex.requested).toEqual([d.txid]);
  });

  it('keeps paths and immutable transactions within the cache limits', () => {
    const chain = hiddenTransfer();
    const fresh = {
      ...chain.b,
      txid: id(77),
      status: { kind: 'confirmed' as const, confirmations: 2 },
    };
    const records = mergeDeepSearchRecords(undefined, {
      transactions: [chain.b, fresh],
      pathTransactionIds: [fresh.txid],
    });
    // The recent path transaction is kept although it could still change; others need 6+.
    expect(Object.keys(records.transactions).sort()).toEqual([chain.b.txid, fresh.txid].sort());
    expect(deepSearchContext(records).context).toEqual({ [fresh.txid]: fresh });

    const many = Array.from({ length: MAX_DEEP_SEARCH_TRANSACTIONS + 10 }, (_, n) => ({
      ...chain.b,
      txid: id(100_000 + n),
    }));
    const capped = mergeDeepSearchRecords(records, { transactions: many });
    expect(Object.keys(capped.transactions)).toHaveLength(MAX_DEEP_SEARCH_TRANSACTIONS);
    // The path transaction survives eviction; the oldest entries go first.
    expect(capped.transactions[fresh.txid]).toBeDefined();
    expect(capped.transactions[id(100_000)]).toBeUndefined();

    // The records are part of the validated workspace document, not stripped by it.
    const document = { ...createWorkspace('Kept records', 'mainnet'), deepSearch: records };
    expect(validateWorkspace(JSON.parse(JSON.stringify(document))).deepSearch).toEqual(records);
  });
});

describe('possible own wallets deep search performance', () => {
  it('searches 1,000 hidden transfers and derives suggestions over 3,000 context transactions quickly', async () => {
    const loaded: Transaction[] = [];
    const hidden: Transaction[] = [];
    for (let n = 0; n < 1_000; n++) {
      const base = 10_000 + n * 10;
      const address = 1_000 + n * 4;
      const funding: Transaction = {
        ...tx(base, [], [output(0, 1, 1)], 100),
        vin: [{ coinbase: '03a0' }],
      };
      const a = tx(base + 1, [input(funding.txid, 0, 1, 1)], [output(0, address, 0.9)], 101);
      let previous = a;
      for (let hop = 1; hop <= 3; hop++) {
        const value = Number((0.9 - hop * 0.0001).toFixed(8));
        const next = tx(
          base + 1 + hop,
          [input(previous.txid, 0, address + hop - 1, Number((value + 0.0001).toFixed(8)))],
          [output(0, address + hop, value)],
          101 + hop,
        );
        hidden.push(next);
        previous = next;
      }
      const c = tx(
        base + 5,
        [input(previous.txid, 0, address + 3, 0.8997)],
        [output(0, 5, 0.8996)],
        105,
      );
      loaded.push(funding, a, c);
    }
    const workspace = workspaceWith(loaded);
    const node = fakeNode(hidden);
    const searchStarted = performance.now();
    const result = await run(
      PossibleOwnWalletDeepSearch.start(workspace, { ...OPTIONS, depth: 3, budget: 3_000 }),
      node.transport,
    );
    const searchElapsed = performance.now() - searchStarted;
    expect(result.counters.fetched).toBe(3_000);
    expect(result.candidates).toBe(1_000);
    expect(Object.keys(result.context)).toHaveLength(3_000);

    const options = { context: result.context, maxContextHops: result.maxContextHops };
    findPossibleOwnWallets(workspace, options); // warm up the JIT
    const started = performance.now();
    const found = findPossibleOwnWallets(workspace, options);
    const elapsed = performance.now() - started;
    console.info(
      `deep search: ${result.counters.fetched} fetched, ${result.candidates} candidates in ${searchElapsed.toFixed(0)} ms; findPossibleOwnWallets with ${Object.keys(result.context).length} context transactions: ${found.clusters.length} clusters in ${elapsed.toFixed(0)} ms`,
    );
    expect(found.clusters).toHaveLength(1_000);
    expect(found.clusters.every((cluster) => cluster.foundByDeepSearch)).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });
});
