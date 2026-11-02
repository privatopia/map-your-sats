// @vitest-environment jsdom
import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../../src/Core/Bitcoin';
import type { Transaction } from '../../../src/Core/ChainData';
import type { SpendingLoadResult } from '../../../src/Core/ChainData/api';
import { createWorkspace } from '../../../src/Core/Workspace/createWorkspace';
import type { Wallet } from '../../../src/Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../src/Core/Workspace/workspace';
import { WorkspaceStore } from '../../../src/Core/Workspace/Session/WorkspaceStore';
import {
  createChainDataAcquisition,
  type ChainDataAcquisition,
} from '../../../src/Core/Workspace/Session/chainDataAcquisition';
import { useWorkspaces } from '../../../src/App/Workspace/useWorkspaces';
import { useWorkspace, type WorkspaceController } from '../../../src/App/Workspace/useWorkspace';
import { TransactionFetchProvider } from '../../../src/App/Workspace/TransactionFetchProvider';
import type { AppState } from '../../../src/App/useAppState';
import { GraphWorkbench } from '../../../src/App/Workspace/Workbenches/Graph/GraphWorkbench';
import { ProvenanceWorkbench } from '../../../src/App/Workspace/Workbenches/Wallet/Provenance/ProvenanceWorkbench';
import { MAX_FLOW_ROOTS } from '../../../src/App/Workspace/Workbenches/Graph/Explorer/flowRoots';

// The WebGL canvas is outside this boundary; the stand-in keeps only its toolbar slot.
vi.mock('../../../src/App/Workspace/Workbenches/Graph/GraphView', () => ({
  default: ({ toolbar }: { toolbar: (slots: Record<string, null>) => ReactNode }) =>
    toolbar({ motionToggle: null, groupOutputsToggle: null }),
}));

const id = (n: number) => n.toString(16).padStart(64, '0');
const short = (txid: string) => `${txid.slice(0, 8)}...${txid.slice(-8)}`;
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n;
  bytes[2] = 9;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const out = (n: number, address: number, btc: number): TxOutput => ({
  n,
  value: btc,
  scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(address))) },
});
const external = (n: number, btc: number): TxInput => ({
  txid: id(1000 + n),
  vout: 0,
  prevout: { value: btc, scriptPubKey: out(0, 200, btc).scriptPubKey },
});
const tx = (n: number, vin: TxInput[], vout: TxOutput[]): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: 800_000 + n, blocktime: 1_700_000_000 + n * 600 },
});
const SAVINGS: Wallet = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Savings',
  key: '',
  color: '#336699',
  scriptType: 'p2wpkh',
  addresses: [1, 2].map((address, index) => ({
    address: addressOf(address),
    scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
};

// INFLOW pays the wallet; SPEND moves it on; OTHER is loaded but not on the graph.
const INFLOW = tx(1, [external(1, 1.1)], [out(0, 1, 1)]);
const SPEND = tx(2, [{ txid: id(1), vout: 0 }], [out(0, 2, 0.6), out(1, 60, 0.39)]);
const OTHER = tx(3, [external(3, 0.3)], [out(0, 70, 0.2)]);
// Funding of INFLOW, known only to the node.
const FUNDING = tx(1001, [external(50, 1.2)], [out(0, 200, 1.1)]);

function workspaceFixture(extra: Transaction[] = []): Workspace {
  const workspace = createWorkspace('Flow view fixture', 'mainnet');
  workspace.wallets.definitions = [SAVINGS];
  workspace.chainData.transactions = Object.fromEntries(
    [INFLOW, SPEND, OTHER, ...extra].map((transaction) => [transaction.txid, transaction]),
  );
  workspace.view = {
    ...workspace.view,
    workbench: 'graph',
    graphNodeIds: [INFLOW, SPEND, ...extra].map((transaction) => `tx:${transaction.txid}`),
  };
  return workspace;
}

const stores: WorkspaceStore[] = [];
beforeEach(() => {
  localStorage.setItem('chaingraph.tour.seen', '1');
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
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  // jsdom does no layout: give the explorer's viewport a size so its canvas renders
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 1000,
    bottom: 700,
    width: 1000,
    height: 700,
    toJSON: () => ({}),
  });
});
afterEach(() => {
  cleanup();
  for (const store of stores.splice(0))
    for (const session of store.getSnapshot().unlocked) session.fetchScope.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function open(workspace: Workspace) {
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
  stores.push(store);
  store.open(workspace, 'public test password');
  const data = () => store.getUnlocked(workspace.id)!.data;
  return { store, data };
}

/** Node reads stand in for the backend: they only know FUNDING and never publish. */
function fakeReads() {
  const transaction = vi.fn<ChainDataAcquisition['read']['transaction']>(async (txid) => {
    if (txid === FUNDING.txid) return FUNDING;
    throw new Error('not found');
  });
  const spending = vi.fn<ChainDataAcquisition['read']['spending']>(
    async (): Promise<SpendingLoadResult> => ({
      transactions: [],
      truncated: false,
      provenance: { exact: 'not-attempted' },
    }),
  );
  return { transaction, spending } as unknown as ChainDataAcquisition['read'] & {
    transaction: typeof transaction;
  };
}

function Fixture({
  store,
  reads,
  onController,
}: {
  store: WorkspaceStore;
  reads: ChainDataAcquisition['read'];
  onController: (controller: WorkspaceController) => void;
}) {
  const workspaces = useWorkspaces(store);
  const activeWorkspace = workspaces.active?.data;
  const activeWorkspaceRef = useRef(activeWorkspace);
  useLayoutEffect(() => {
    activeWorkspaceRef.current = activeWorkspace;
  });
  const fetchScope = workspaces.active?.fetchScope;
  const chainDataAcquisition = useMemo(
    () =>
      createChainDataAcquisition({ activeWorkspace, getUnlocked: store.getUnlocked, fetchScope }),
    [activeWorkspace, store, fetchScope],
  );
  const explorerAcquisition = useMemo(
    () => ({ ...chainDataAcquisition, network: activeWorkspace?.network, read: reads }),
    [chainDataAcquisition, activeWorkspace?.network, reads],
  );
  const callbacks = useMemo(
    () => ({
      setError: vi.fn(),
      setNotice: vi.fn(),
      setNoticeSequence: vi.fn(),
      setExamplesOpen: vi.fn(),
      setPendingGraphWorkspace: vi.fn(),
      registerGraphSnapshotFlush: vi.fn(),
      flushActiveGraph: () => activeWorkspaceRef.current?.id,
    }),
    [],
  );
  const controller = useWorkspace({
    ...callbacks,
    workspaces,
    activeWorkspace,
    activeWorkspaceRef,
    fetchScope,
    chainDataAcquisition,
    getUnlockedWorkspace: store.getUnlocked,
    workspaceId: activeWorkspace?.id,
    networks: ['mainnet'],
    connected: true,
    unsupportedNetwork: false,
    discoveryError: '',
    displayNetwork: 'mainnet',
  } as unknown as AppState);
  useLayoutEffect(() => {
    onController(controller);
  }, [controller, onController]);
  return (
    <TransactionFetchProvider acquisition={explorerAcquisition as ChainDataAcquisition}>
      <GraphWorkbench workspace={controller} />
      <ProvenanceWorkbench workspace={controller} />
    </TransactionFetchProvider>
  );
}

function setup(workspace = workspaceFixture()) {
  const session = open(workspace);
  const reads = fakeReads();
  const current: { controller?: WorkspaceController } = {};
  render(
    <Fixture
      store={session.store}
      reads={reads}
      onController={(value) => {
        current.controller = value;
      }}
    />,
  );
  return { ...session, reads, controller: () => current.controller! };
}

const explorerNode = (txid: string) =>
  document.querySelector<SVGGElement>(`.graph-explorer g[data-txid="${txid}"]`);
const openFlow = async () =>
  fireEvent.click(
    within(await screen.findByRole('group', { name: 'Graph view' })).getByRole('button', {
      name: 'Flow',
    }),
  );
const openNode = async (txid: string) => {
  await act(async () => {
    fireEvent.click(explorerNode(txid)!.querySelector('rect[fill="transparent"]')!);
  });
};

it('switches to the Flow view and roots it on the wallet transactions on the graph', async () => {
  const f = setup();
  expect(document.querySelector('.graph-explorer')).toBeNull();
  const before = f.data();
  await openFlow();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  expect(explorerNode(INFLOW.txid)).not.toBeNull();
  // OTHER is loaded but not on the graph, so it is not a root
  expect(explorerNode(OTHER.txid)).toBeNull();
  expect(
    within(screen.getByRole('group', { name: 'Graph view' }))
      .getByRole('button', { name: 'Flow' })
      .getAttribute('aria-pressed'),
  ).toBe('true');

  // Expanding an input reads its funding from the node without adding it to the workspace
  await openNode(INFLOW.txid);
  const sidebar = await screen.findByRole('complementary', { name: 'Transaction details' });
  await act(async () => {
    fireEvent.click(within(sidebar).getAllByRole('button', { name: 'Expand in graph' })[0]!);
  });
  await waitFor(() => expect(explorerNode(FUNDING.txid)).not.toBeNull());
  expect(f.reads.transaction.mock.calls.map((call) => call[0])).toContain(FUNDING.txid);
  expect(f.data().chainData).toBe(before.chainData);

  // Switching back restores the graph view
  fireEvent.click(
    within(screen.getByRole('group', { name: 'Graph view' })).getByRole('button', {
      name: 'Graph',
    }),
  );
  expect(document.querySelector('.graph-explorer')).toBeNull();
});

it('roots on the selected transaction or output and selects opened transactions for the Inspector', async () => {
  const f = setup();
  await openFlow();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());

  // A transaction selected outside the explorer becomes its root
  act(() => f.controller().selection.select(`tx:${OTHER.txid}`));
  await waitFor(() => expect(explorerNode(OTHER.txid)).not.toBeNull());
  expect(explorerNode(SPEND.txid)).toBeNull();

  // An output roots on its creating and loaded spending transactions
  act(() => f.controller().selection.select(`out:${INFLOW.txid}:0`));
  await waitFor(() => expect(explorerNode(INFLOW.txid)).not.toBeNull());
  expect(explorerNode(SPEND.txid)).not.toBeNull();
  expect(explorerNode(OTHER.txid)).toBeNull();

  // Opening a loaded transaction selects it without rebuilding the explorer or the graph membership
  const membership = f.data().view.graphNodeIds;
  await openNode(SPEND.txid);
  await waitFor(() => expect(f.controller().selection.selectedId).toBe(`tx:${SPEND.txid}`));
  expect(f.controller().graph.projection.selected?.id).toBe(`tx:${SPEND.txid}`);
  expect(explorerNode(INFLOW.txid)).not.toBeNull();
  expect(f.data().view.graphNodeIds).toEqual(membership);

  // A transaction known only to the node stays explorer-only
  await openNode(INFLOW.txid);
  await waitFor(() => expect(f.controller().selection.selectedId).toBe(`tx:${INFLOW.txid}`));
  const sidebar = await screen.findByRole('complementary', { name: 'Transaction details' });
  await act(async () => {
    fireEvent.click(within(sidebar).getAllByRole('button', { name: 'Expand in graph' })[0]!);
  });
  await waitFor(() => expect(explorerNode(FUNDING.txid)).not.toBeNull());
  await openNode(FUNDING.txid);
  expect(f.controller().selection.selectedId).toBe(`tx:${INFLOW.txid}`);
  expect(f.data().chainData.transactions[FUNDING.txid]).toBeUndefined();
});

it('focuses a transaction handed over from Provenance while the Flow view is active', async () => {
  const f = setup();
  await openFlow();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  act(() => f.controller().selection.select(`tx:${OTHER.txid}`));
  await waitFor(() => expect(explorerNode(OTHER.txid)).not.toBeNull());

  const showInflowOnGraph = async () => {
    const inflows = await screen.findByRole('region', { name: 'Inflows to label' });
    const row = within(inflows).getByRole('listitem', { name: `inflow ${short(INFLOW.txid)}` });
    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: /on graph$/ }));
    });
  };
  act(() => f.controller().switchWorkbench('provenance'));
  await showInflowOnGraph();

  expect(f.controller().shownWorkbench).toBe('graph');
  await waitFor(() => expect(explorerNode(INFLOW.txid)).not.toBeNull());
  expect(explorerNode(OTHER.txid)).toBeNull();
  expect(f.controller().selection.selectedId).toBe(`tx:${INFLOW.txid}`);
  // Still the Flow view
  expect(document.querySelector('.graph-explorer')).not.toBeNull();

  // Handing over a transaction that is already in the explorer opens it instead of rebuilding
  await openNode(INFLOW.txid);
  await openNode(INFLOW.txid);
  expect(screen.queryByRole('complementary', { name: 'Transaction details' })).toBeNull();
  act(() => f.controller().switchWorkbench('provenance'));
  await showInflowOnGraph();
  expect(f.controller().shownWorkbench).toBe('graph');
  const sidebar = await screen.findByRole('complementary', { name: 'Transaction details' });
  expect(within(sidebar).getAllByTestId('output-row')).toHaveLength(INFLOW.vout.length);
  expect(explorerNode(INFLOW.txid)).not.toBeNull();
});

it('caps graph roots at the newest wallet transactions and says so', async () => {
  const total = MAX_FLOW_ROOTS + 5;
  const inflows = Array.from({ length: total }, (_, index) =>
    tx(100 + index, [external(100 + index, 0.2)], [out(0, 1, 0.1)]),
  );
  setup(workspaceFixture(inflows));
  await openFlow();
  const newest = inflows.at(-1)!.txid;
  await waitFor(() => expect(explorerNode(newest)).not.toBeNull());
  const note = document.querySelector('.graph-explorer-note')!;
  expect(note.textContent).toContain(String(MAX_FLOW_ROOTS));
  expect(note.textContent).toContain(String(total + 2));
  // INFLOW and SPEND are the oldest wallet transactions on the graph
  expect(explorerNode(INFLOW.txid)).toBeNull();
  expect(document.querySelectorAll('.graph-explorer g[data-txid]').length).toBe(MAX_FLOW_ROOTS);
});
