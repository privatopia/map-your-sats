// Shared harness for the Flow integration tests: a real workspace controller with Graph and
// Provenance mounted, node reads faked, and jsdom given a layout size.
import { useLayoutEffect, useMemo, useRef } from 'react';
import { act, cleanup, configure, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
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
import { FlowQuickLabel } from '../../../src/App/Workspace/Workbenches/Wallet/Provenance/ProvenanceQuickLabel';

// The explorer lays out and renders asynchronously; under a loaded full test run that can take
// longer than Testing Library's 1 s default.
configure({ asyncUtilTimeout: 5000 });

export const id = (n: number) => n.toString(16).padStart(64, '0');
export const short = (txid: string) => `${txid.slice(0, 8)}...${txid.slice(-8)}`;
export const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n;
  bytes[2] = 9;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
export const out = (n: number, address: number, btc: number): TxOutput => ({
  n,
  value: btc,
  scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(address))) },
});
export const external = (n: number, btc: number): TxInput => ({
  txid: id(1000 + n),
  vout: 0,
  prevout: { value: btc, scriptPubKey: out(0, 200, btc).scriptPubKey },
});
export const tx = (n: number, vin: TxInput[], vout: TxOutput[]): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: 800_000 + n, blocktime: 1_700_000_000 + n * 600 },
});
export const SAVINGS: Wallet = {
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
export const INFLOW = tx(1, [external(1, 1.1)], [out(0, 1, 1)]);
export const SPEND = tx(2, [{ txid: id(1), vout: 0 }], [out(0, 2, 0.6), out(1, 60, 0.39)]);
export const OTHER = tx(3, [external(3, 0.3)], [out(0, 70, 0.2)]);
// Funding of INFLOW, known only to the node.
export const FUNDING = tx(1001, [external(50, 1.2)], [out(0, 200, 1.1)]);

export function workspaceFixture(extra: Transaction[] = []): Workspace {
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
/** Stubs jsdom layout and closes every opened session after each test. */
export function installFlowHarness() {
  beforeEach(() => {
    localStorage.setItem('chaingraph.tour.seen', '1');
    localStorage.setItem('map-your-sats.flow-layout', 'timeline');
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
}

export function open(workspace: Workspace) {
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
export function fakeReads() {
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

export function Fixture({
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
      <GraphWorkbench
        workspace={controller}
        flowSidebarPanel={(panel) => <FlowQuickLabel workspace={controller} {...panel} />}
      />
      <ProvenanceWorkbench workspace={controller} />
    </TransactionFetchProvider>
  );
}

export function setup(workspace = workspaceFixture()) {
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

export const explorerNode = (txid: string) =>
  document.querySelector<SVGGElement>(`.graph-explorer g[data-txid="${txid}"]`);
export const openNode = async (txid: string) => {
  await act(async () => {
    fireEvent.click(explorerNode(txid)!.querySelector('rect[fill="transparent"]')!);
  });
};

export const sidebar = () => screen.queryByRole('complementary', { name: 'Transaction details' });
/** Screen position of a laid-out node's centre under the explorer's current pan and zoom. */
export function screenCenter(txid: string) {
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
