import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { createWorkspacePersistence } from '../Persistence';
import { WorkspaceStore } from './WorkspaceStore';
import { createChainDataAcquisition } from './chainDataAcquisition';
import { deriveAddresses } from '../Wallets/walletDerivation';
import { PUBLIC_ZPUB } from '../../../../tests/fixtures/bitcoin';
import * as staleness from '../Analysis/findingStaleness';
import * as analysis from '../Analysis/analysisScan';
import { scanWallet } from '../Wallets/scanning';
import { readWalletUtxoCheck } from '../Wallets/WalletUtxos/walletUtxoCheck';

vi.mock('../Wallets/scanning', () => ({ scanWallet: vi.fn() }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function fixture() {
  const store = new WorkspaceStore(createWorkspacePersistence());
  const workspace = createWorkspace('Public batch refresh', 'mainnet');
  const wallet = {
    id: '30000000-0000-4000-8000-000000000001',
    name: 'Public wallet',
    key: PUBLIC_ZPUB,
    scriptType: 'p2wpkh' as const,
    color: '#27c4a7',
    addresses: [],
  };
  workspace.wallets.definitions = [wallet];
  store.open(workspace, 'public fixture password');
  const session = store.getUnlocked(workspace.id)!;
  const addresses = deriveAddresses(wallet.key, workspace.network, wallet.scriptType, 0, 0, 125);
  const txid = 'a'.repeat(64);
  vi.mocked(scanWallet).mockImplementation(async () => ({
    wallet: { ...wallet, addresses, scannedAt: new Date().toISOString(), scanComplete: true },
    transactions: [
      {
        txid,
        vin: [{ coinbase: '00' }],
        vout: [{ n: 0, value: 1, scriptPubKey: { address: addresses[0].address } }],
      },
    ],
    truncated: false,
  }));
  const acquisition = createChainDataAcquisition({
    activeWorkspace: workspace,
    getUnlocked: store.getUnlocked,
    fetchScope: session.fetchScope,
  });
  return { store, session, wallet, addresses, acquisition, txid };
}
describe('complete wallet refresh', () => {
  it('keeps completed refresh observations through both history stacks while human edits remain reversible', async () => {
    const f = fixture();
    const data = () => f.store.getUnlocked(f.session.data.id)!.data;
    f.session.edit((current) => ({ ...current, name: 'Renamed workspace' }));
    f.session.edit((current) => ({ ...current, description: 'Reversible note' }));
    f.session.undo();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ result: [] }))),
    );
    const result = await f.acquisition.observe.walletRefresh(f.wallet, { gap: 20, maxIndex: 200 });
    const refreshedAt = result.wallet.refreshedAt;
    expect(refreshedAt).toBeDefined();
    const expectObservations = () => {
      expect(data().wallets.definitions[0].refreshedAt).toBe(refreshedAt);
      expect(data().wallets.definitions[0].addresses).toHaveLength(125);
      expect(data().chainData.transactions[f.txid]).toBeDefined();
      expect(Object.keys(data().chainData.addressUtxos!)).toHaveLength(125);
    };
    f.session.redo();
    expect(data().description).toBe('Reversible note');
    expectObservations();
    f.session.undo();
    f.session.undo();
    expect(data().name).toBe('Public batch refresh');
    expect(data().description).toBeUndefined();
    expectObservations();
    f.session.redo();
    expect(data().name).toBe('Renamed workspace');
    expectObservations();
  });
  it('rejects a refresh that would take the workspace over its wallet address limit', async () => {
    const f = fixture();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ result: [] }))),
    );
    const other = {
      ...f.wallet,
      id: '30000000-0000-4000-8000-000000000002',
      name: 'Large wallet',
      addresses: Array.from({ length: 49_950 }, () => f.addresses[0]),
    };
    f.session.edit(
      (current) => ({
        ...current,
        wallets: { ...current.wallets, definitions: [...current.wallets.definitions, other] },
      }),
      false,
    );
    const before = f.store.getUnlocked(f.session.data.id)!.data;
    await expect(
      f.acquisition.observe.walletRefresh(f.wallet, { gap: 20, maxIndex: 200 }),
    ).rejects.toThrow(/Public wallet was not refreshed: .*50,000 wallet address limit/);
    const after = f.store.getUnlocked(f.session.data.id)!.data;
    expect(after.wallets).toBe(before.wallets);
    expect(after.chainData.transactions[f.txid]).toBeUndefined();
  });
  it('does not analyse again on the first refresh after an accepted multi-wallet analysis', async () => {
    const f = fixture();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ result: [] }))),
    );
    const scan = vi.spyOn(analysis, 'scanAnalysis');
    // An import scans with analysis deferred, then analyses every wallet in one pass.
    const imported = await f.acquisition.observe.walletRefresh(f.wallet, {
      gap: 20,
      maxIndex: 200,
      analysis: false,
    });
    expect(scan).not.toHaveBeenCalled();
    const pass = await f.acquisition.observe.walletAnalysis([f.wallet.id]);
    expect(pass?.scope.txids).toEqual([f.txid]);
    expect(scan).toHaveBeenCalledOnce();
    const monitored = await f.acquisition.observe.walletRefresh(imported.wallet, {
      gap: 20,
      maxIndex: 200,
      activeOnly: true,
    });
    expect(monitored.analysis).toBeUndefined();
    expect(scan).toHaveBeenCalledOnce();
  });
  it('continues beyond the first 100 addresses and only reruns analysis when material support changes', async () => {
    const f = fixture();
    const fetch = vi.fn(async () => new Response(JSON.stringify({ result: [] })));
    vi.stubGlobal('fetch', fetch);
    const scan = vi.spyOn(analysis, 'scanAnalysis');
    const first = await f.acquisition.observe.walletRefresh(f.wallet, { gap: 20, maxIndex: 200 });
    expect(fetch).toHaveBeenCalledTimes(125);
    expect(first.coins.nextCursor).toBeUndefined();
    expect(first.coins.successfulAddresses).toBe(125);
    expect(Object.keys(first.snapshot.chainData.addressUtxos!)).toHaveLength(125);
    expect(scan).toHaveBeenCalledOnce();
    expect(first.wallet.refreshedAt).toBeDefined();
    expect(first.snapshot.wallets.definitions[0].refreshedAt).toBe(first.wallet.refreshedAt);
    expect(first.analysis?.scope.txids).toEqual([f.txid]);
    const invalidate = vi.spyOn(staleness, 'invalidateFindings');
    const second = await f.acquisition.observe.walletRefresh(first.wallet, {
      gap: 20,
      maxIndex: 200,
    });
    expect(second.analysis).toBeUndefined();
    expect(invalidate).not.toHaveBeenCalled();
    expect(scan).toHaveBeenCalledOnce();
    // A new amount is new support; dates and immutable wrapper replacements above were not.
    vi.mocked(scanWallet).mockResolvedValueOnce({
      wallet: second.wallet,
      transactions: [
        {
          ...second.snapshot.chainData.transactions[f.txid],
          vout: [{ n: 0, value: 2, scriptPubKey: { address: f.addresses[0].address } }],
        },
      ],
      truncated: false,
    });
    await f.acquisition.observe.walletRefresh(second.wallet, { gap: 20, maxIndex: 200 });
    expect(scan).toHaveBeenCalledTimes(2);
  });
  it('analyses again after a refresh whose findings did not fit the workspace limit', async () => {
    const f = fixture();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ result: [] }))),
    );
    const scan = vi.spyOn(analysis, 'scanAnalysis');
    const merge = analysis.mergeScanFindingsWithLimit;
    vi.spyOn(analysis, 'mergeScanFindingsWithLimit').mockImplementationOnce((...args) => ({
      ...merge(...args),
      dropped: 3,
    }));
    const first = await f.acquisition.observe.walletRefresh(f.wallet, { gap: 20, maxIndex: 200 });
    expect(scan).toHaveBeenCalledOnce();
    expect(first.analysis?.droppedFindings).toBe(3);
    // Unchanged evidence, but the truncated result was not cached as complete.
    const second = await f.acquisition.observe.walletRefresh(first.wallet, {
      gap: 20,
      maxIndex: 200,
    });
    expect(scan).toHaveBeenCalledTimes(2);
    expect(second.analysis?.droppedFindings).toBe(0);
    const third = await f.acquisition.observe.walletRefresh(second.wallet, {
      gap: 20,
      maxIndex: 200,
    });
    expect(third.analysis).toBeUndefined();
    expect(scan).toHaveBeenCalledTimes(2);
  });
  it('keeps a completed first batch when cancellation interrupts a later batch', async () => {
    const f = fixture();
    const controller = new AbortController();
    let reads = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, options?: RequestInit) => {
        if (++reads <= 100) return new Response(JSON.stringify({ result: [] }));
        return new Promise<Response>((_resolve, reject) =>
          options?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Cancelled', 'AbortError')),
            { once: true },
          ),
        );
      }),
    );
    const refresh = f.acquisition.observe.walletRefresh(f.wallet, {
      gap: 20,
      maxIndex: 200,
      signal: controller.signal,
    });
    const rejected = expect(refresh).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(reads).toBeGreaterThan(100));
    // Completed batches are accepted with discovery in one edit when the refresh ends.
    expect(f.store.getUnlocked(f.session.data.id)!.data.chainData.addressUtxos).toBeUndefined();
    controller.abort();
    await rejected;
    expect(f.session.data.wallets.definitions[0].refreshedAt).toBeUndefined();
    expect(
      Object.keys(f.store.getUnlocked(f.session.data.id)!.data.chainData.addressUtxos!),
    ).toHaveLength(100);
  });
  it.each(['history', 'coins', 'analysis'] as const)(
    'retains the last complete refresh date after a partial %s stage',
    async (stage) => {
      const f = fixture();
      const refreshedAt = '2026-09-01T10:00:00.000Z';
      f.session.edit(
        (current) => ({
          ...current,
          wallets: {
            ...current.wallets,
            definitions: current.wallets.definitions.map((wallet) => ({ ...wallet, refreshedAt })),
          },
        }),
        false,
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          stage === 'coins'
            ? new Response('{}', { status: 429 })
            : new Response(JSON.stringify({ result: [] })),
        ),
      );
      if (stage === 'history') {
        const discovered = await scanWallet(f.wallet, 'mainnet', {}, { gap: 20, maxIndex: 200 });
        vi.mocked(scanWallet).mockResolvedValueOnce({
          ...discovered,
          wallet: { ...discovered.wallet, scanComplete: false },
        });
      }
      if (stage === 'analysis') {
        const scanAnalysis = analysis.scanAnalysis;
        vi.spyOn(analysis, 'scanAnalysis').mockImplementationOnce(async (...args) => {
          const scan = await scanAnalysis(...args);
          return {
            ...scan,
            reports: scan.reports.map((report, index) =>
              index === 0 ? { ...report, status: 'error' as const } : report,
            ),
          };
        });
      }
      const result = await f.acquisition.observe.walletRefresh(f.wallet, {
        gap: 20,
        maxIndex: 200,
      });
      expect(result.wallet.refreshedAt).toBe(refreshedAt);
      expect(result.snapshot.wallets.definitions[0].refreshedAt).toBe(refreshedAt);
      if (stage === 'coins') expect(result.coins.errors).toHaveLength(125);
      if (stage === 'analysis') expect(result.analysis?.reports[0].status).toBe('error');
    },
  );
});

describe('coin observations from a wallet refresh', () => {
  function withHistory(f: ReturnType<typeof fixture>, used: number) {
    const addresses = f.addresses.map((address, index) => ({
      ...address,
      history: index < used ? [{ tx_hash: f.txid, height: 100 }] : [],
    }));
    vi.mocked(scanWallet).mockImplementation(async (wallet) => ({
      wallet: { ...wallet, addresses, scannedAt: new Date().toISOString(), scanComplete: true },
      transactions: [],
      truncated: false,
    }));
    return addresses;
  }
  function listunspent() {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body)).method);
        return new Response(JSON.stringify({ result: [] }));
      }),
    );
    return calls;
  }
  it('queries and stores coins only for addresses with history, in one edit', async () => {
    const f = fixture();
    withHistory(f, 3);
    const calls = listunspent();
    const update = vi.spyOn(f.store, 'update');
    const result = await f.acquisition.observe.walletRefresh(f.wallet, {
      gap: 20,
      maxIndex: 200,
      analysis: false,
    });
    expect(calls).toHaveLength(3);
    expect(update).toHaveBeenCalledTimes(1);
    expect(Object.keys(result.snapshot.chainData.addressUtxos!)).toHaveLength(3);
    // Empty histories cover the other addresses: the coin check is complete, not partial.
    const check = readWalletUtxoCheck(result.snapshot, result.wallet);
    expect(check).toMatchObject({ checkedAddresses: 125, totalAddresses: 125 });
    expect(check?.nextCursor).toBeUndefined();
  });
  it('skips coins of unchanged histories in a background refresh and keeps unchanged observations', async () => {
    const f = fixture();
    withHistory(f, 3);
    listunspent();
    const first = await f.acquisition.observe.walletRefresh(f.wallet, {
      gap: 20,
      maxIndex: 200,
      analysis: false,
    });
    const observations = first.snapshot.chainData.addressUtxos;
    const calls = listunspent();
    const second = await f.acquisition.observe.walletRefresh(first.wallet, {
      gap: 20,
      maxIndex: 200,
      analysis: false,
      activeOnly: true,
    });
    expect(calls).toHaveLength(0);
    expect(second.unchangedAddresses).toBe(3);
    expect(second.snapshot.chainData.addressUtxos).toBe(observations);
    // An explicit refresh checks again but records nothing when the coins are the same.
    const third = await f.acquisition.observe.walletRefresh(second.wallet, {
      gap: 20,
      maxIndex: 200,
      analysis: false,
    });
    expect(calls).toHaveLength(3);
    expect(third.snapshot.chainData.addressUtxos).toBe(observations);
    expect(third.snapshot.wallets.definitions[0].addresses).toBe(
      first.snapshot.wallets.definitions[0].addresses,
    );
  });
  it('reports coins it cannot store at the observation limit instead of failing the refresh', async () => {
    const f = fixture();
    withHistory(f, 3);
    listunspent();
    f.session.edit(
      (current) => ({
        ...current,
        chainData: {
          ...current.chainData,
          addressUtxos: Object.fromEntries(
            Array.from({ length: 9_999 }, (_, index) => [
              `unrelated-${index}`,
              { network: 'mainnet' as const, checkedAt: '2026-09-01T10:00:00.000Z', utxos: [] },
            ]),
          ),
        },
      }),
      false,
    );
    const result = await f.acquisition.observe.walletRefresh(f.wallet, {
      gap: 20,
      maxIndex: 200,
      analysis: false,
    });
    expect(Object.keys(result.snapshot.chainData.addressUtxos!)).toHaveLength(10_000);
    expect(result.coins.errors).toHaveLength(2);
    expect(result.wallet.scannedAt).toBeDefined();
    expect(result.wallet.refreshedAt).toBeUndefined();
  });
});
