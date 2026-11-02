// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { multiWalletWorkspace } from '../../../tests/fixtures/multi-wallet-performance';
import { WorkspaceStore } from '../../Core/Workspace/Session/WorkspaceStore';
import { applyWalletScan } from '../../Core/Workspace/Wallets/walletActivity';
import * as staleness from '../../Core/Workspace/Analysis/findingStaleness';
import type { Workspace } from '../../Core/Workspace/workspace';
import { useEntitySelection } from './Selection/useEntitySelection';
import { useGraphProjection } from './Workbenches/Graph/useGraphProjection';
import { workspaceProvenance } from './useWorkspaceProvenance';

afterEach(cleanup);

// Budgets are generous multiples of local Node runs so that only a regression to the earlier
// per-edit rebuilds fails, not a slower machine. Measured numbers are in performance-notes.md.
let fixture: Workspace;
beforeAll(() => {
  fixture = multiWalletWorkspace(30, 5000);
}, 60_000);

function timed<T>(run: () => T): { value: T; ms: number } {
  const started = performance.now();
  const value = run();
  return { value, ms: performance.now() - started };
}

describe('30 wallets and 5,000 transactions', () => {
  it('accepts a quiet background refresh as one cheap edit that keeps derived provenance', () => {
    const store = new WorkspaceStore({
      initialError: '',
      list: () => [],
      assertCurrent: () => {},
      save: vi.fn(async () => []),
      load: vi.fn(),
      remove: vi.fn(),
      readFile: vi.fn(),
      exportFile: vi.fn(),
    });
    store.open(fixture, 'public fixture password');
    const session = () => store.getUnlocked(fixture.id)!;
    const derived = timed(() => workspaceProvenance(session().data));
    const [wallet] = session().data.wallets.definitions;
    const invalidate = vi.spyOn(staleness, 'invalidateFindings');
    // Same addresses and histories, new check time: what a refresh with no new activity returns.
    const quiet = {
      ...wallet,
      addresses: wallet.addresses.map((address) => ({ ...address })).reverse(),
      scannedAt: '2026-11-02T10:00:00.000Z',
      lastActivity: {
        addedTransactionCount: 0,
        refreshedTransactionCount: 0,
        missingTransactionCount: 0,
      },
    };
    const edit = timed(() =>
      session().edit((current) => applyWalletScan(current, quiet, []), false),
    );
    void edit.value;
    const after = session().data;
    expect(after.wallets.definitions[0].scannedAt).toBe(quiet.scannedAt);
    expect(after.wallets.definitions[0].addresses).toBe(wallet.addresses);
    expect(invalidate).not.toHaveBeenCalled();
    const reused = timed(() => workspaceProvenance(after));
    expect(reused.value).toBe(derived.value);
    console.info(
      `quiet refresh edit ${edit.ms.toFixed(1)} ms; provenance ${derived.ms.toFixed(0)} ms derived, ${reused.ms.toFixed(1)} ms reused`,
    );
    expect(edit.ms).toBeLessThan(250);
    expect(reused.ms).toBeLessThan(50);
    invalidate.mockRestore();
  });

  it('does not rebuild the entity projection for edits while Graph and Analysis are hidden', () => {
    const added = (workspace: Workspace, n: number): Workspace => {
      const txid = (9_000_000 + n).toString(16).padStart(64, '0');
      return {
        ...workspace,
        chainData: {
          ...workspace.chainData,
          transactions: {
            ...workspace.chainData.transactions,
            [txid]: {
              txid,
              vin: [{ coinbase: '00' }],
              vout: [{ n: 0, value: 1, scriptPubKey: {} }],
            },
          },
        },
      };
    };
    const shownBuild = timed(() =>
      renderHook(
        ({ current, shown }: { current: Workspace; shown: boolean }) =>
          useGraphProjection({
            activeWorkspace: current,
            shown,
            graphFilters: {},
            selectedId: undefined,
            selection: useEntitySelection(current.id),
          }),
        { initialProps: { current: fixture, shown: true } },
      ),
    );
    const view = shownBuild.value;
    view.rerender({ current: fixture, shown: false });
    let workspace = fixture;
    const hidden: number[] = [];
    for (let n = 0; n < 5; n++) {
      workspace = added(workspace, n);
      const next = workspace;
      hidden.push(timed(() => view.rerender({ current: next, shown: false })).ms);
    }
    expect(view.result.current.live).toBe(false);
    const caughtUp = timed(() => view.rerender({ current: workspace, shown: true }));
    expect(view.result.current.live).toBe(true);
    const slowestHidden = Math.max(...hidden);
    console.info(
      `entity projection: ${shownBuild.ms.toFixed(0)} ms shown, ${slowestHidden.toFixed(1)} ms per hidden edit, ${caughtUp.ms.toFixed(0)} ms to catch up`,
    );
    expect(slowestHidden).toBeLessThan(60);
    expect(caughtUp.ms).toBeLessThan(5000);
  });
});
