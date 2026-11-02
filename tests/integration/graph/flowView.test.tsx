// @vitest-environment jsdom
import { useLayoutEffect, useMemo, useRef } from 'react';
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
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
import { SIDEBAR_WIDTH } from '../../../src/App/Workspace/Workbenches/Graph/Explorer/vendor/components/viz/graph/GraphSidebar';

// The explorer lays out and renders asynchronously; under a loaded full test run that can take
// longer than Testing Library's 1 s default.
configure({ asyncUtilTimeout: 5000 });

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

// INFLOW pays the wallet; SPEND moves it on; OTHER is loaded but not a workspace entity.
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
  Element.prototype.scrollTo ??= function scrollTo() {};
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
  // Stands in for the workspace toolbar's lookup field, which Ctrl/Cmd+K focuses.
  const { inputRef } = controller.graph.lookup;
  const lookupInput = (element: HTMLInputElement | null) => {
    inputRef.current = element;
  };
  return (
    <TransactionFetchProvider acquisition={explorerAcquisition as ChainDataAcquisition}>
      <input aria-label="Quick lookup" ref={lookupInput} />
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
const openNode = async (txid: string) => {
  await act(async () => {
    fireEvent.click(explorerNode(txid)!.querySelector('rect[fill="transparent"]')!);
  });
};

const sidebar = () => screen.queryByRole('complementary', { name: 'Transaction details' });
/** Screen position of a laid-out node's centre under the explorer's current pan and zoom. */
function screenCenter(txid: string) {
  const viewport = document.querySelector('.graph-explorer svg g[transform^="translate"]')!;
  const [, x, y, scale] = /translate\(([-\d.e]+),([-\d.e]+)\) scale\(([-\d.e]+)\)/
    .exec(viewport.getAttribute('transform')!)!
    .map(Number);
  const box = explorerNode(txid)!.querySelector('rect[fill="transparent"]')!;
  const at = (name: string) => Number(box.getAttribute(name));
  return {
    x: x + (at('x') + at('width') / 2) * scale,
    y: y + (at('y') + at('height') / 2) * scale,
  };
}

it('shows Flow as the Graph workbench, rooted on the listed workspace transactions', async () => {
  const f = setup();
  const before = f.data();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  expect(explorerNode(INFLOW.txid)).not.toBeNull();
  // OTHER is loaded but not a workspace entity, so it is not a root
  expect(explorerNode(OTHER.txid)).toBeNull();
  expect(screen.queryByRole('group', { name: 'Graph view' })).toBeNull();

  // Expanding an input reads its funding from the node without adding it to the workspace
  await openNode(INFLOW.txid);
  await act(async () => {
    fireEvent.click(within(sidebar()!).getAllByRole('button', { name: 'Expand in graph' })[0]!);
  });
  await waitFor(() => expect(explorerNode(FUNDING.txid)).not.toBeNull());
  expect(f.reads.transaction.mock.calls.map((call) => call[0])).toContain(FUNDING.txid);
  expect(f.data().chainData).toBe(before.chainData);
});

it('follows hiding and the entity filters when nothing is selected', async () => {
  const f = setup();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  const unselect = async () => {
    act(() => f.controller().selection.select(`tx:${OTHER.txid}`));
    await waitFor(() => expect(explorerNode(OTHER.txid)).not.toBeNull());
    act(() => f.controller().selection.setSelectedId(undefined));
  };
  act(() => f.controller().graph.actions.setEntityHidden([`tx:${SPEND.txid}`], true));
  await unselect();
  await waitFor(() => expect(explorerNode(INFLOW.txid)).not.toBeNull());
  expect(explorerNode(SPEND.txid)).toBeNull();

  act(() => f.controller().graph.actions.setEntityHidden([`tx:${SPEND.txid}`], false));
  act(() => f.controller().graph.actions.updateFilters({ includeIds: [`tx:${SPEND.txid}`] }));
  await unselect();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  expect(explorerNode(INFLOW.txid)).toBeNull();
});

it('roots on the selected transaction or output and selects opened transactions for the Inspector', async () => {
  const f = setup();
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

  // Opening a loaded transaction selects it without rebuilding the explorer or the membership
  const membership = f.data().view.graphNodeIds;
  await openNode(SPEND.txid);
  await waitFor(() => expect(f.controller().selection.selectedId).toBe(`tx:${SPEND.txid}`));
  expect(f.controller().graph.projection.selected?.id).toBe(`tx:${SPEND.txid}`);
  expect(explorerNode(INFLOW.txid)).not.toBeNull();
  expect(f.data().view.graphNodeIds).toEqual(membership);
});

it('adds a transaction read from the node to the workspace as one Undo step', async () => {
  const f = setup();
  await waitFor(() => expect(explorerNode(INFLOW.txid)).not.toBeNull());
  await openNode(INFLOW.txid);
  // A workspace transaction offers no Add action
  expect(within(sidebar()!).queryByRole('button', { name: /Add to workspace/ })).toBeNull();
  await act(async () => {
    fireEvent.click(within(sidebar()!).getAllByRole('button', { name: 'Expand in graph' })[0]!);
  });
  await waitFor(() => expect(explorerNode(FUNDING.txid)).not.toBeNull());

  // Opening it keeps the Inspector on the last workspace transaction
  await openNode(FUNDING.txid);
  expect(f.controller().selection.selectedId).toBe(`tx:${INFLOW.txid}`);
  expect(f.data().chainData.transactions[FUNDING.txid]).toBeUndefined();

  await act(async () => {
    fireEvent.click(within(sidebar()!).getByRole('button', { name: /Add to workspace/ }));
  });
  expect(f.data().chainData.transactions[FUNDING.txid]).toBeDefined();
  expect(f.data().view.graphNodeIds).toContain(`tx:${FUNDING.txid}`);
  await waitFor(() => expect(f.controller().selection.selectedId).toBe(`tx:${FUNDING.txid}`));
  expect(explorerNode(INFLOW.txid)).not.toBeNull();
  await waitFor(() =>
    expect(within(sidebar()!).queryByRole('button', { name: /Add to workspace/ })).toBeNull(),
  );

  // Undo takes it out of the workspace entities; the observation itself stays loaded
  act(() => f.store.undo(f.data().id));
  expect(f.data().view.graphNodeIds).not.toContain(`tx:${FUNDING.txid}`);
  expect(f.data().chainData.transactions[FUNDING.txid]).toBeDefined();
});

it('opens a handed-over transaction in the sidebar and keeps shortcuts working inside Flow', async () => {
  const f = setup();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  act(() => f.controller().selection.select(`tx:${OTHER.txid}`));
  await waitFor(() => expect(explorerNode(OTHER.txid)).not.toBeNull());
  expect(sidebar()).toBeNull();

  const showInflowOnGraph = async () => {
    const tabs = await screen.findByRole('navigation', { name: 'Provenance sections' });
    fireEvent.click(within(tabs).getByRole('button', { name: /^Inflows to label/ }));
    const inflows = await screen.findByRole('region', { name: 'Inflows to label' });
    const row = within(inflows).getByRole('listitem', { name: `inflow ${short(INFLOW.txid)}` });
    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: /on graph$/ }));
    });
  };
  act(() => f.controller().switchWorkbench('provenance'));
  await showInflowOnGraph();

  // The rebuild on the new single root opens it in the sidebar
  expect(f.controller().shownWorkbench).toBe('graph');
  await waitFor(() => expect(explorerNode(INFLOW.txid)).not.toBeNull());
  expect(explorerNode(OTHER.txid)).toBeNull();
  expect(f.controller().selection.selectedId).toBe(`tx:${INFLOW.txid}`);
  await waitFor(() => expect(sidebar()).not.toBeNull());
  expect(within(sidebar()!).getAllByTestId('output-row')).toHaveLength(INFLOW.vout.length);

  // Handing over a transaction that is already open opens it again instead of rebuilding
  await openNode(INFLOW.txid);
  expect(sidebar()).toBeNull();
  act(() => f.controller().switchWorkbench('provenance'));
  await showInflowOnGraph();
  await waitFor(() => expect(sidebar()).not.toBeNull());

  // App shortcuts still reach the workspace while focus is inside the explorer
  const explorer = document.querySelector<HTMLElement>('.graph-explorer')!;
  explorerNode(INFLOW.txid)!
    .querySelector('rect[fill="transparent"]')!
    .dispatchEvent(new FocusEvent('focus'));
  fireEvent.keyDown(explorer, { key: 'k', ctrlKey: true });
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Quick lookup' }));
  expect(sidebar()).not.toBeNull();
});

it('centres Flow on a transaction selected outside it', async () => {
  const f = setup();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  const before = screenCenter(SPEND.txid);
  act(() => f.controller().selection.select(`tx:${SPEND.txid}`));
  // The open sidebar takes its width from the right of the 1000 pixel wide viewport
  await waitFor(() => expect(sidebar()).not.toBeNull());
  await waitFor(() =>
    expect(screenCenter(SPEND.txid).x).toBeCloseTo((1000 - SIDEBAR_WIDTH) / 2, 0),
  );
  expect(screenCenter(SPEND.txid).x).not.toBeCloseTo(before.x, 0);
  const { y } = screenCenter(SPEND.txid);
  expect(y).toBeGreaterThan(0);
  expect(y).toBeLessThan(700);
});

it('picks connection scan targets from Flow and from the Entities list', async () => {
  const f = setup();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  act(() => {
    f.controller().graph.panels.setRightTab('scan');
    f.controller().graph.panels.setLeftTab('entities');
    f.controller().selection.select(`tx:${INFLOW.txid}`);
  });
  act(() => f.controller().graph.scanTargets.beginPicking(`tx:${INFLOW.txid}`, document.body));
  await waitFor(() => expect(f.controller().graph.scanTargets.picking).toBe(true));
  await waitFor(() => expect(explorerNode(INFLOW.txid)).not.toBeNull());

  // A Flow node click picks a target instead of selecting it
  act(() =>
    f.controller().graph.flow.showTransactions([INFLOW.txid, SPEND.txid], `tx:${INFLOW.txid}`),
  );
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  await openNode(SPEND.txid);
  expect(f.controller().graph.scanTargets.draft?.ids).toEqual([`tx:${SPEND.txid}`]);
  expect(f.controller().selection.selectedId).toBe(`tx:${INFLOW.txid}`);

  // So does an Entities row, and a second pick of the same entity removes it
  const list = screen.getByTestId('entity-list');
  const row = within(list)
    .getAllByTestId('entity-row')
    .find((item) => item.getAttribute('title') === `tx:${SPEND.txid}`)!;
  fireEvent.click(row);
  expect(f.controller().graph.scanTargets.draft?.ids).toEqual([]);
});

it('roots Flow on requested transactions until the selection changes', async () => {
  const f = setup();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  act(() => f.controller().selection.select(`tx:${OTHER.txid}`));
  await waitFor(() => expect(explorerNode(SPEND.txid)).toBeNull());
  act(() =>
    f.controller().graph.flow.showTransactions([INFLOW.txid, SPEND.txid], `tx:${OTHER.txid}`),
  );
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  expect(explorerNode(INFLOW.txid)).not.toBeNull();
  expect(explorerNode(OTHER.txid)).toBeNull();
  act(() => f.controller().selection.select(`tx:${OTHER.txid}`));
  expect(explorerNode(SPEND.txid)).not.toBeNull();
  act(() => f.controller().selection.select(`out:${OTHER.txid}:0`));
  await waitFor(() => expect(explorerNode(OTHER.txid)).not.toBeNull());
  expect(explorerNode(SPEND.txid)).toBeNull();
});

it('caps the default roots at the newest listed transactions and says so', async () => {
  const total = MAX_FLOW_ROOTS + 5;
  const inflows = Array.from({ length: total }, (_, index) =>
    tx(100 + index, [external(100 + index, 0.2)], [out(0, 1, 0.1)]),
  );
  setup(workspaceFixture(inflows));
  const newest = inflows.at(-1)!.txid;
  await waitFor(() => expect(explorerNode(newest)).not.toBeNull());
  const note = document.querySelector('.graph-explorer-note')!;
  expect(note.textContent).toContain(String(MAX_FLOW_ROOTS));
  expect(note.textContent).toContain(String(total + 2));
  // INFLOW and SPEND are the oldest wallet transactions in the workspace
  expect(explorerNode(INFLOW.txid)).toBeNull();
  expect(document.querySelectorAll('.graph-explorer g[data-txid]').length).toBe(MAX_FLOW_ROOTS);
});
