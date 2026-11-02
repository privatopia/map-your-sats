// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../../../../../Core/Workspace/createWorkspace';
import { emptyAnnotation } from '../../../../../../Core/Workspace/Annotations/emptyAnnotation';
import type { Workspace } from '../../../../../../Core/Workspace/workspace';
import type { Transaction } from '../../../../../../Core/ChainData';
import type { ChainDataAcquisition } from '../../../../../../Core/Workspace/Session/chainDataAcquisition';
import { TransactionFetchProvider } from '../../../../TransactionFetchProvider';
import { TransactionGraphExplorer } from '../vendor';
import type { GraphExpansionFetcher } from '../explorerContract';
import { useExplorerDataSources } from './useExplorerDataSources';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('changes the style version when provenance recomputes, and only then', () => {
  const first = createWorkspace('Explorer styles', 'mainnet');
  const { result, rerender } = renderHook(
    ({ activeWorkspace }: { activeWorkspace: Workspace }) =>
      useExplorerDataSources({ activeWorkspace }),
    { initialProps: { activeWorkspace: first } },
  );
  const initial = result.current.styleProvider?.version;
  expect(initial).toBeTypeOf('number');

  // A view-only change keeps the provenance inputs, so the styles stay as they are
  rerender({
    activeWorkspace: {
      ...first,
      view: { ...first.view, showAddresses: !first.view.showAddresses },
    },
  });
  expect(result.current.styleProvider?.version).toBe(initial);

  // A label change recomputes provenance
  const labelled: Workspace = {
    ...first,
    annotations: {
      ...first.annotations,
      entities: { ...first.annotations.entities, [`tx:${'1'.repeat(64)}`]: emptyAnnotation },
    },
  };
  rerender({ activeWorkspace: labelled });
  expect(result.current.styleProvider?.version).not.toBe(initial);
});

it('keeps its provenance styles while Graph is hidden and derives once when shown again', () => {
  const first = createWorkspace('Explorer styles', 'mainnet');
  const { result, rerender } = renderHook(
    ({ activeWorkspace, shownWorkbench }: { activeWorkspace: Workspace; shownWorkbench: string }) =>
      useExplorerDataSources({ activeWorkspace, shownWorkbench }),
    { initialProps: { activeWorkspace: first, shownWorkbench: 'graph' } },
  );
  const initial = result.current.styleProvider;
  const labelled: Workspace = {
    ...first,
    annotations: {
      ...first.annotations,
      entities: { ...first.annotations.entities, [`tx:${'1'.repeat(64)}`]: emptyAnnotation },
    },
  };
  // Behind the Wallet workbench, an edit that provenance reads does not derive it again.
  rerender({ activeWorkspace: first, shownWorkbench: 'wallet' });
  rerender({ activeWorkspace: labelled, shownWorkbench: 'wallet' });
  expect(result.current.styleProvider).toBe(initial);
  rerender({ activeWorkspace: labelled, shownWorkbench: 'graph' });
  expect(result.current.styleProvider?.version).not.toBe(initial?.version);
});

it('keeps loading a Flow root while accepted chain data changes', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const root = 'a'.repeat(64);
  const signals: AbortSignal[] = [];
  let deliver!: (transaction: Transaction) => void;
  const transaction = vi.fn(
    (_id: string, signal?: AbortSignal) =>
      new Promise<Transaction>((resolve) => {
        if (signal) signals.push(signal);
        deliver = resolve;
      }),
  );
  const acquisition = {
    network: 'mainnet',
    read: { transaction },
  } as unknown as ChainDataAcquisition;
  const fetchers = new Set<GraphExpansionFetcher>();
  function Flow({ activeWorkspace }: { activeWorkspace: Workspace }) {
    const { fetcher } = useExplorerDataSources({ activeWorkspace });
    if (!fetcher) return null;
    fetchers.add(fetcher);
    return <TransactionGraphExplorer fetcher={fetcher} network="mainnet" rootTxids={[root]} />;
  }
  const first = createWorkspace('Explorer import', 'mainnet');
  const view = render(
    <TransactionFetchProvider acquisition={acquisition}>
      <Flow activeWorkspace={first} />
    </TransactionFetchProvider>,
  );
  await waitFor(() => expect(transaction).toHaveBeenCalledOnce());
  // An import accepts unrelated transactions while the root is still loading.
  const imported: Workspace = {
    ...first,
    chainData: {
      ...first.chainData,
      transactions: {
        ['b'.repeat(64)]: {
          txid: 'b'.repeat(64),
          vin: [{ coinbase: '00' }],
          vout: [{ n: 0, value: 0.001, scriptPubKey: { hex: '6a' } }],
        } as Transaction,
      },
    },
  };
  view.rerender(
    <TransactionFetchProvider acquisition={acquisition}>
      <Flow activeWorkspace={imported} />
    </TransactionFetchProvider>,
  );
  expect(fetchers.size).toBe(1);
  expect(signals[0].aborted).toBe(false);
  await act(async () =>
    deliver({
      txid: root,
      vin: [{ coinbase: '00' }],
      vout: [{ n: 0, value: 0.001, scriptPubKey: { hex: '6a' } }],
    } as Transaction),
  );
  await waitFor(() => expect(screen.queryByText('Fetching transactions...')).toBeNull());
  expect(transaction).toHaveBeenCalledOnce();
});
