// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backendNetworks } from '../../Core/ChainData/api';
import type { Transaction } from '../../Core/ChainData';
import { createWorkspacePersistence } from '../../Core/Workspace/Persistence';
import {
  deepSearchRecordsSchema,
  validateDeepSearchRecords,
} from '../../Core/Workspace/Provenance/possibleOwnWalletsDeepSearchRecords';
import { WorkspaceStore } from '../../Core/Workspace/Session/WorkspaceStore';
import { createChainDataAcquisition } from '../../Core/Workspace/Session/chainDataAcquisition';
import { workspacePossibleOwnWallets } from './usePossibleOwnWallets';
import { usePossibleOwnWalletsDeepSearch } from './usePossibleOwnWalletsDeepSearch';
import type { WorkspaceCore } from './workspaceCore';
import {
  blockHash,
  coreReply,
  hiddenTransfer,
  input,
  output,
  tx,
  workspaceWith,
  Y,
} from '../../../tests/fixtures/deep-search-chain';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

interface Rpc {
  method: string;
  params: unknown[];
}

/**
 * A fake backend for the read-only proxy: Core answers `getrawtransaction`, `getblockheader`
 * and, with a spender index, `gettxspendingprevout` from a synthetic chain. Requests wait
 * while `hold` is set, so a test can pause in the middle of a run.
 */
async function fakeBackend(chain: Transaction[], options: { spenderIndex?: boolean } = {}) {
  const byId = new Map(chain.map((transaction) => [transaction.txid, transaction]));
  const calls: Rpc[] = [];
  let held: (() => void)[] | undefined;
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const answer = ({ method, params }: Rpc) => {
    if (method === 'getrawtransaction') {
      const transaction = byId.get(params[0] as string);
      if (!transaction) return reply({ error: 'Not found' }, 404);
      // A lookup in a named block also reports whether that block is in the active chain.
      return reply({
        result: { ...coreReply(transaction), ...(params[2] ? { in_active_chain: true } : {}) },
      });
    }
    if (method === 'blockchain.transaction.get') return reply({ error: 'Not found' }, 404);
    if (method === 'getblockheader') {
      const hash = params[0] as string;
      return reply({
        result: { hash, height: parseInt(hash, 16) - 0xb000000, confirmations: 100 },
      });
    }
    if (method === 'gettxspendingprevout') {
      const points = params[0] as { txid: string; vout: number }[];
      return reply({
        result: points.map((point) => {
          const spender = chain.find((candidate) =>
            candidate.vin.some((entry) => entry.txid === point.txid && entry.vout === point.vout),
          );
          return spender
            ? {
                ...point,
                spendingtxid: spender.txid,
                blockhash: blockHash(spender.status!.blockHeight!),
              }
            : point;
        }),
      });
    }
    return reply({ error: 'Unexpected request' }, 400);
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) === '/api/networks')
        return reply({
          networks: ['mainnet'],
          spenderIndexNetworks: options.spenderIndex ? ['mainnet'] : [],
        });
      const body = JSON.parse(String(init?.body)) as Rpc;
      calls.push(body);
      if (held) await new Promise<void>((resolve) => held!.push(resolve));
      init?.signal?.throwIfAborted();
      return answer(body);
    }),
  );
  await backendNetworks();
  return {
    calls,
    fetched: () =>
      calls.filter((call) => call.method === 'getrawtransaction').map((call) => call.params[0]),
    hold: () => {
      held = [];
    },
    release: () => {
      const waiting = held ?? [];
      held = undefined;
      for (const resolve of waiting) resolve();
    },
  };
}

function session(transactions: Transaction[]) {
  const store = new WorkspaceStore(createWorkspacePersistence());
  const workspace = workspaceWith(transactions);
  store.open(workspace, 'public fixture password');
  const unlocked = store.getUnlocked(workspace.id)!;
  const acquisition = createChainDataAcquisition({
    activeWorkspace: workspace,
    getUnlocked: store.getUnlocked,
    fetchScope: unlocked.fetchScope,
  });
  const core = {
    workspaceId: workspace.id,
    workspaces: { getUnlocked: store.getUnlocked },
    activeWorkspaceRef: { current: workspace },
  } as unknown as Pick<WorkspaceCore, 'workspaceId' | 'workspaces' | 'activeWorkspaceRef'>;
  const edits: number[] = [];
  store.subscribe(() => edits.push(store.getUnlocked(workspace.id)?.revision ?? -1));
  const hook = renderHook(() =>
    usePossibleOwnWalletsDeepSearch({ core, transactions: acquisition, canLoadChainData: true }),
  );
  const current = () => store.getUnlocked(workspace.id)!;
  return { store, workspace, hook, current, edits };
}

const settled = async (hook: { result: { current: { snapshot: { status: string } } } }) =>
  vi.waitFor(() =>
    expect(['finished', 'paused', 'cancelled', 'idle']).toContain(
      hook.result.current.snapshot.status,
    ),
  );

describe('possible own wallets deep search through the session read path', () => {
  it('finds the hidden transfer, edits only once at the end and confirms it as one Undo step', async () => {
    const chain = hiddenTransfer();
    const backend = await fakeBackend([...chain.loaded, ...chain.hidden]);
    const { hook, current, edits } = session(chain.loaded);
    const revision = current().revision;
    expect(workspacePossibleOwnWallets(current().data).clusters).toEqual([]);

    backend.hold();
    act(() => hook.result.current.start({ depth: 2, budget: 100, forward: false }));
    expect(hook.result.current.snapshot.status).toBe('running');
    await vi.waitFor(() => expect(backend.calls.length).toBeGreaterThan(0));
    // Nothing is written while the search runs.
    expect(current().revision).toBe(revision);
    expect(edits).toEqual([]);
    backend.release();
    await vi.waitFor(() => expect(hook.result.current.snapshot.status).toBe('finished'));

    expect(backend.fetched()).toEqual([chain.b.txid]);
    // One edit with the result, outside Undo, and no transaction admitted into chain data.
    expect(current().revision).toBe(revision + 1);
    expect(current().history).toHaveLength(0);
    expect(current().data.chainData.transactions[chain.b.txid]).toBeUndefined();
    expect(current().data.deepSearch?.lastRun).toMatchObject({ outcome: 'complete', found: 1 });
    expect(current().data.deepSearch?.pathTransactionIds).toEqual([chain.b.txid]);
    // The kept records pass the saved-document validation unchanged.
    const saved = JSON.parse(JSON.stringify(current().data.deepSearch));
    expect(validateDeepSearchRecords(deepSearchRecordsSchema.parse(saved), 'mainnet')).toEqual(
      current().data.deepSearch,
    );

    const [cluster] = workspacePossibleOwnWallets(current().data).clusters;
    expect(cluster.foundByDeepSearch).toBe(true);
    expect(cluster.paths[0].hops).toHaveLength(2);

    act(() => expect(hook.result.current.confirm(cluster, 'Old phone')).toBe(true));
    expect(current().history).toHaveLength(1);
    expect(current().data.chainData.transactions[chain.b.txid]).toBeDefined();
    expect(current().data.annotations.ownWallets).toEqual([
      expect.objectContaining({ status: 'confirmed', name: 'Old phone' }),
    ]);
    expect(workspacePossibleOwnWallets(current().data).clusters).toEqual([]);

    act(() => current().undo());
    expect(current().data.chainData.transactions[chain.b.txid]).toBeUndefined();
    expect(current().data.annotations.ownWallets ?? []).toEqual([]);
    // The kept result is not undone: the suggestion is back.
    expect(workspacePossibleOwnWallets(current().data).clusters[0].foundByDeepSearch).toBe(true);
  });

  it('pauses, resumes and cancels without losing or repeating requests', async () => {
    const chain = hiddenTransfer();
    const b2 = tx(10, [input(chain.b.txid, 0, Y, 0.5999)], [output(0, 72, 0.5998)], 103);
    const c = tx(11, [input(b2.txid, 0, 72, 0.5998)], [output(0, 5, 0.5997)], 104);
    const backend = await fakeBackend([chain.funding, chain.a, chain.b, b2, c]);
    const { hook, current } = session([chain.funding, chain.a, c]);

    backend.hold();
    act(() => hook.result.current.start({ depth: 3, budget: 100, forward: false }));
    await vi.waitFor(() => expect(backend.calls.length).toBe(1));
    act(() => hook.result.current.pause());
    await vi.waitFor(() => expect(hook.result.current.snapshot.status).toBe('paused'));
    backend.release();
    // Pause keeps a checkpoint so the search also resumes after lock or reload.
    expect(current().data.deepSearch?.checkpoint?.pending).toEqual([b2.txid]);
    expect(current().history).toHaveLength(0);

    act(() => hook.result.current.resume());
    await vi.waitFor(() => expect(hook.result.current.snapshot.status).toBe('finished'));
    expect(current().data.deepSearch?.lastRun?.found).toBe(1);
    expect(current().data.deepSearch?.checkpoint).toBeUndefined();
    const requested = backend.fetched();
    expect(new Set(requested.slice(1))).toEqual(new Set([b2.txid, chain.b.txid]));

    // Cancel discards the run and leaves the previous result in place.
    backend.hold();
    act(() => hook.result.current.start({ depth: 3, budget: 100, forward: false }));
    await vi.waitFor(() => expect(hook.result.current.snapshot.status).toBe('running'));
    act(() => hook.result.current.cancel());
    await vi.waitFor(() => expect(hook.result.current.snapshot.status).toBe('cancelled'));
    backend.release();
    expect(current().data.deepSearch?.lastRun?.found).toBe(1);
    expect(current().data.deepSearch?.checkpoint).toBeUndefined();
  });

  it('takes the forward hop only when the node has a spender index', async () => {
    const chain = hiddenTransfer();
    const d = tx(10, [input(chain.b.txid, 0, Y, 0.5999)], [output(0, 72, 0.5998)], 103);
    const c = tx(11, [input(d.txid, 0, 72, 0.5998)], [output(0, 5, 0.5997)], 104);
    const all = [chain.funding, chain.a, chain.b, d, c];

    const withIndex = await fakeBackend(all, { spenderIndex: true });
    const first = session([chain.funding, chain.a, c]);
    act(() => first.hook.result.current.start({ depth: 1, budget: 100, forward: true }));
    await settled(first.hook);
    expect(first.current().data.deepSearch?.lastRun).toMatchObject({ forward: 'done', found: 1 });
    expect(withIndex.calls.some((call) => call.method === 'gettxspendingprevout')).toBe(true);

    const withoutIndex = await fakeBackend(all, { spenderIndex: false });
    const second = session([chain.funding, chain.a, c]);
    act(() => second.hook.result.current.start({ depth: 1, budget: 100, forward: true }));
    await settled(second.hook);
    expect(second.current().data.deepSearch?.lastRun).toMatchObject({
      forward: 'unavailable',
      outcome: 'complete',
      found: 0,
    });
    expect(withoutIndex.calls.some((call) => call.method === 'gettxspendingprevout')).toBe(false);
  });
});
