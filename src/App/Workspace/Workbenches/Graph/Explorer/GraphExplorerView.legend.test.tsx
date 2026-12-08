// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { WorkspaceController } from '../../../useWorkspace';
import type { HopContext } from './adapter/compactHopContext';
import GraphExplorerView from './GraphExplorerView';

// The explorer is remounted for a hop context; record the legend state each mount receives.
const mounts: { legendOpen?: boolean; onLegendOpenChange?: (open: boolean) => void }[] = [];
vi.mock('./vendor', async (original) => ({
  ...(await original<typeof import('./vendor')>()),
  TransactionGraphExplorer: (props: {
    legendOpen?: boolean;
    onLegendOpenChange?: (open: boolean) => void;
  }) => {
    mounts.push(props);
    return null;
  },
}));
vi.mock('./adapter/useExplorerDataSources', () => ({
  useExplorerDataSources: () => ({ fetcher: {} }),
}));
vi.mock('./flowRoots', () => ({
  flowRoots: () => ({ txids: ['a'.repeat(64)], total: 1, source: 'selection' }),
}));
vi.mock('./adapter/compactHopContext', () => ({ compactHopContext: () => ({ nodes: [] }) }));
vi.mock('./adapter/compactWorkspaceRecords', () => ({
  compactWorkspaceRecords: () => ({ nodes: [] }),
}));
vi.mock('../../../useWorkspaceProvenance', () => ({ useWorkspaceProvenance: () => undefined }));
vi.mock('../../../usePossibleOwnWallets', () => ({ usePossibleOwnWallets: () => undefined }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  mounts.length = 0;
});

const noop = () => {};
const workspace = {
  activeWorkspace: {
    id: 'w',
    network: 'mainnet',
    chainData: { transactions: {} },
    wallets: { definitions: [] },
  },
  operation: {},
  shownWorkbench: 'graph',
  workbench: 'graph',
  viewOwner: 'w',
  edit: noop,
  setNotice: noop,
  tour: {},
  graph: {
    projection: { visibleGraph: { nodes: [] }, walletMatches: [] },
    flow: { showTransactions: noop },
    scanTargets: {},
    actions: {},
    panels: { left: {}, right: {}, toggleSidePanels: noop },
  },
  selection: { select: noop, navigation: { index: 0, ids: [] }, batch: { setMode: noop } },
  provenance: { actions: { openSection: noop } },
  trades: {},
} as unknown as WorkspaceController;

it('keeps the legend closed after entering and leaving a hop context', () => {
  localStorage.setItem('map-your-sats.flow-legend-open', '1');
  const context = { addresses: ['bc1qexample'] } as unknown as HopContext;
  const view = render(<GraphExplorerView workspace={workspace} />);
  expect(mounts.at(-1)!.legendOpen).toBe(true);
  act(() => mounts.at(-1)!.onLegendOpenChange!(false));
  view.rerender(<GraphExplorerView workspace={workspace} context={context} />);
  expect(mounts.at(-1)!.legendOpen).toBe(false);
  view.rerender(<GraphExplorerView workspace={workspace} />);
  expect(mounts.at(-1)!.legendOpen).toBe(false);
});
