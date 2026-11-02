// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TransactionGraphExplorer } from '../index';
import { makeTx, makeVin, makeVout } from './tx-factory';
import type {
  GraphExpansionFetcher,
  GraphOutspend,
  GraphStyleProvider,
  GraphTx,
} from '../../explorerContract';

const id = (c: string) => c.repeat(64);
const PARENT = id('p');
const ROOT = id('a');
const CHILD = id('b');
const GRANDCHILD = id('c');

// PARENT -> ROOT; ROOT:0 -> CHILD; ROOT:1 spender unknown; CHILD:0 -> GRANDCHILD
const txs = new Map<string, GraphTx>(
  [
    makeTx({ txid: PARENT, vout: [makeVout({ value: 90_000 })] }),
    makeTx({
      txid: ROOT,
      vin: [makeVin({ txid: PARENT, vout: 0 })],
      vout: [makeVout({ value: 50_000 }), makeVout({ value: 30_000 })],
    }),
    makeTx({
      txid: CHILD,
      vin: [makeVin({ txid: ROOT, vout: 0 })],
      vout: [makeVout({ value: 49_000 })],
    }),
    makeTx({
      txid: GRANDCHILD,
      vin: [makeVin({ txid: CHILD, vout: 0 })],
      vout: [makeVout({ value: 48_000 })],
    }),
  ].map((tx) => [tx.txid, tx]),
);
const outspends: Record<string, GraphOutspend[]> = {
  [PARENT]: [{ spent: true, txid: ROOT, vin: 0 }],
  [ROOT]: [
    { spent: true, txid: CHILD, vin: 0 },
    { spent: false, unknown: true },
  ],
  [CHILD]: [{ spent: true, txid: GRANDCHILD, vin: 0 }],
  [GRANDCHILD]: [{ spent: false }],
};

function makeFetcher(): GraphExpansionFetcher {
  return {
    getTransaction: vi.fn(async (txid: string) => {
      const tx = txs.get(txid);
      if (!tx) throw new Error(`unknown ${txid}`);
      return tx;
    }),
    getTxOutspends: vi.fn(async (txid: string) => outspends[txid] ?? []),
  };
}

const PROVENANCE_COLOR = '#123456';
const styleProvider: GraphStyleProvider = {
  edgeStyle: ({ fromTxid, toTxid }) =>
    fromTxid === ROOT && toTxid === CHILD
      ? { color: PROVENANCE_COLOR, title: 'noKYC: test source' }
      : undefined,
  nodeBadges: ({ txid }) => (txid === ROOT ? [{ label: 'KYC', color: '#ff0000' }] : []),
  nodeLabel: ({ txid }) => (txid === ROOT ? 'Exchange withdrawal' : undefined),
  legend: [{ label: 'noKYC', color: PROVENANCE_COLOR }],
  version: 1,
};

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  // jsdom does no layout: give the explorer's viewport a size so the canvas renders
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const nodeGroup = (container: HTMLElement, txid: string) =>
  container.querySelector<SVGGElement>(`g[data-txid="${txid}"]`);

it('renders roots, expands an output, marks an unknown spender and applies provider edge colours', async () => {
  const fetcher = makeFetcher();
  const onSelectTx = vi.fn();
  const { container } = render(
    <TransactionGraphExplorer
      fetcher={fetcher}
      styleProvider={styleProvider}
      network="mainnet"
      rootTxids={[ROOT]}
      onSelectTx={onSelectTx}
    />,
  );

  // Root node with the provider's badge and default label
  await waitFor(() => expect(nodeGroup(container, ROOT)).not.toBeNull());
  const root = nodeGroup(container, ROOT)!;
  expect(within(root as unknown as HTMLElement).getByText('KYC')).toBeTruthy();
  expect(within(root as unknown as HTMLElement).getByText('Exchange withdrawal')).toBeTruthy();
  expect(fetcher.getTransaction).toHaveBeenCalledTimes(1);

  // Open the root: its outspends load and the sidebar lists the outputs
  const overlay = root.querySelector('rect[fill="transparent"]')!;
  await act(async () => {
    fireEvent.click(overlay);
  });
  expect(onSelectTx).toHaveBeenCalledWith(ROOT);
  const sidebar = await screen.findByRole('complementary', { name: 'Transaction details' });
  const rows = await within(sidebar).findAllByTestId('output-row');
  expect(rows).toHaveLength(2);

  // The unknown outspend is not shown as unspent, and stays expandable
  await waitFor(() =>
    expect(within(rows[1]!).getByRole('img', { name: /spender unknown/i })).toBeTruthy(),
  );
  expect(within(rows[1]!).queryByRole('img', { name: /^unspent$/i })).toBeNull();
  expect(within(rows[1]!).getByRole('button', { name: 'Expand in graph' })).toBeTruthy();
  expect(container.querySelector('[data-testid="port-spender-unknown"]')).not.toBeNull();

  // Expand output 0: the child joins the graph
  await act(async () => {
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Expand in graph' }));
  });
  await waitFor(() => expect(nodeGroup(container, CHILD)).not.toBeNull());

  // The provider colours the ROOT -> CHILD edge
  const edge = container.querySelector(
    `g[data-edge="e-${ROOT}-${CHILD}"] [data-testid="graph-edge"]`,
  );
  expect(edge?.getAttribute('stroke')).toBe(PROVENANCE_COLOR);

  // Expanding the unknown output retries the lookup and says why nothing was added
  await act(async () => {
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Expand in graph' }));
  });
  await waitFor(() =>
    expect(screen.getByTestId('graph-error').textContent).toMatch(/spender unknown/i),
  );
  expect(screen.getByTestId('graph-error').textContent).not.toMatch(/not yet spent/i);
  expect(nodeGroup(container, GRANDCHILD)).toBeNull();
});

it('falls back to script colours when provenance edges are switched off', async () => {
  const { container } = render(
    <TransactionGraphExplorer
      fetcher={makeFetcher()}
      styleProvider={styleProvider}
      network="mainnet"
      rootTxids={[ROOT, CHILD]}
    />,
  );
  await waitFor(() => expect(nodeGroup(container, CHILD)).not.toBeNull());
  const edgeStroke = () =>
    container
      .querySelector(`g[data-edge="e-${ROOT}-${CHILD}"] [data-testid="graph-edge"]`)
      ?.getAttribute('stroke');
  expect(edgeStroke()).toBe(PROVENANCE_COLOR);

  fireEvent.click(screen.getByRole('button', { name: 'Provenance edges' }));
  expect(edgeStroke()).not.toBe(PROVENANCE_COLOR);
});

it('re-resolves provider styles when only its version changes', async () => {
  let color = PROVENANCE_COLOR;
  let badge = 'KYC';
  const provider: GraphStyleProvider = {
    edgeStyle: () => ({ color }),
    nodeBadges: ({ txid }) => (txid === ROOT ? [{ label: badge, color }] : []),
    version: 1,
  };
  const fetcher = makeFetcher();
  // A fresh element each time, as a re-rendering host would produce
  const view = () => (
    <TransactionGraphExplorer
      fetcher={fetcher}
      styleProvider={provider}
      network="mainnet"
      rootTxids={[ROOT, CHILD]}
    />
  );
  const { container, rerender } = render(view());
  await waitFor(() => expect(nodeGroup(container, CHILD)).not.toBeNull());
  const edgeStroke = () =>
    container
      .querySelector(`g[data-edge="e-${ROOT}-${CHILD}"] [data-testid="graph-edge"]`)
      ?.getAttribute('stroke');
  expect(edgeStroke()).toBe(PROVENANCE_COLOR);

  color = '#abcdef';
  badge = 'noKYC';
  provider.version = 2;
  rerender(view());
  expect(edgeStroke()).toBe('#abcdef');
  expect(
    within(nodeGroup(container, ROOT) as unknown as HTMLElement).getByText('noKYC'),
  ).toBeTruthy();
});

it('shows a spent output without a spender and a missing entry as unknown, never unspent', async () => {
  const fetcher = makeFetcher();
  // Output 0 is spent with no known spender; output 1 has no entry at all
  vi.mocked(fetcher.getTxOutspends).mockResolvedValue([{ spent: true, unknown: true }]);
  const { container } = render(
    <TransactionGraphExplorer fetcher={fetcher} network="mainnet" rootTxids={[ROOT]} />,
  );
  await waitFor(() => expect(nodeGroup(container, ROOT)).not.toBeNull());
  await act(async () => {
    fireEvent.click(nodeGroup(container, ROOT)!.querySelector('rect[fill="transparent"]')!);
  });
  const sidebar = await screen.findByRole('complementary', { name: 'Transaction details' });
  const rows = await within(sidebar).findAllByTestId('output-row');
  await waitFor(() =>
    expect(within(rows[0]!).getByRole('img', { name: /spent, spender unknown/i })).toBeTruthy(),
  );
  expect(within(rows[1]!).getByRole('img', { name: /^spender unknown$/i })).toBeTruthy();
  for (const row of rows) {
    expect(within(row).queryByRole('img', { name: /^unspent$/i })).toBeNull();
    expect(within(row).getByRole('button', { name: 'Expand in graph' })).toBeTruthy();
  }
  expect(container.querySelectorAll('[data-testid="port-spender-unknown"]')).toHaveLength(2);
});

it('keeps the graph when the new roots are already in it and opens a single root on request', async () => {
  const fetcher = makeFetcher();
  const view = (rootTxids: string[], rootRequest?: number) => (
    <TransactionGraphExplorer
      fetcher={fetcher}
      network="mainnet"
      rootTxids={rootTxids}
      rootRequest={rootRequest}
    />
  );
  const { container, rerender } = render(view([ROOT, CHILD]));
  await waitFor(() => expect(nodeGroup(container, CHILD)).not.toBeNull());
  expect(fetcher.getTransaction).toHaveBeenCalledTimes(2);

  // A root already in the graph: nothing is refetched or removed, and its details open
  rerender(view([CHILD]));
  const sidebar = await screen.findByRole('complementary', { name: 'Transaction details' });
  expect(within(sidebar).getAllByTestId('output-row')).toHaveLength(1);
  expect(nodeGroup(container, ROOT)).not.toBeNull();
  expect(fetcher.getTransaction).toHaveBeenCalledTimes(2);

  // A root outside the graph rebuilds it
  rerender(view([GRANDCHILD], 1));
  await waitFor(() => expect(nodeGroup(container, GRANDCHILD)).not.toBeNull());
  expect(nodeGroup(container, ROOT)).toBeNull();
});

it("heads a node with the user's label, keeps the txid and puts the counterparty inside the card", async () => {
  const titled: GraphStyleProvider = {
    ...styleProvider,
    nodeTitle: ({ txid }) => (txid === ROOT ? 'Deposit to exchange' : undefined),
  };
  const { container } = render(
    <TransactionGraphExplorer
      fetcher={makeFetcher()}
      styleProvider={titled}
      network="mainnet"
      rootTxids={[ROOT, CHILD]}
    />,
  );
  await waitFor(() => expect(nodeGroup(container, CHILD)).not.toBeNull());
  const root = within(nodeGroup(container, ROOT) as unknown as HTMLElement);
  expect(root.getByTestId('node-title').textContent).toBe('Deposit to exchange');
  expect(root.getByText(/^aaaaaaaa\.\.\.aaaaaaaa$/)).toBeTruthy();
  expect(root.getByTestId('node-detail').textContent).toBe('Exchange withdrawal');
  // Host labels are never drawn as a floating annotation between cards
  expect(container.querySelector('[data-testid="node-label"]')).toBeNull();
  // Without a label the txid heads the node
  const child = within(nodeGroup(container, CHILD) as unknown as HTMLElement);
  expect(child.queryByTestId('node-title')).toBeNull();
});

it('opens the legend as the host asks, explains the provider entries and reports a toggle', async () => {
  const onLegendOpenChange = vi.fn();
  const view = (legendOpen: boolean) => (
    <TransactionGraphExplorer
      fetcher={makeFetcher()}
      styleProvider={{
        ...styleProvider,
        legend: [
          { label: 'noKYC', color: PROVENANCE_COLOR, group: 'Coin origin' },
          { label: 'Payment received', color: PROVENANCE_COLOR, badge: 'IN', group: 'Badges' },
        ],
      }}
      network="mainnet"
      rootTxids={[ROOT]}
      legendOpen={legendOpen}
      onLegendOpenChange={onLegendOpenChange}
    />
  );
  const { unmount } = render(view(true));
  const legend = await screen.findByTestId('graph-legend');
  expect(within(legend).getByRole('region', { name: 'Coin origin' })).toBeTruthy();
  expect(
    within(within(legend).getByRole('region', { name: 'Badges' })).getByText('IN'),
  ).toBeTruthy();
  // Script-type edge colours do not apply while provenance colours the edges
  expect(within(legend).queryByText('Consolidation')).toBeNull();
  fireEvent.click(within(legend).getByRole('button', { name: /legend/i }));
  expect(onLegendOpenChange).toHaveBeenCalledWith(false);
  expect(within(legend).queryByRole('region', { name: 'Coin origin' })).toBeNull();
  unmount();

  render(view(false));
  const closed = await screen.findByTestId('graph-legend');
  expect(
    within(closed)
      .getByRole('button', { name: /legend/i })
      .getAttribute('aria-expanded'),
  ).toBe('false');
});

it('shows a hover tooltip only after the pointer moves, not for a node that lands under it', async () => {
  const { container } = render(
    <TransactionGraphExplorer fetcher={makeFetcher()} network="mainnet" rootTxids={[ROOT]} />,
  );
  await waitFor(() => expect(nodeGroup(container, ROOT)).not.toBeNull());
  const node = nodeGroup(container, ROOT)!;
  fireEvent.mouseEnter(node);
  expect(screen.queryByRole('tooltip')).toBeNull();
  fireEvent.mouseLeave(node);

  fireEvent.mouseMove(node, { movementX: 4, movementY: 2 });
  fireEvent.mouseEnter(node);
  expect(await screen.findByRole('tooltip')).toBeTruthy();
});

it('starts on the timeline with host lanes and switches to the compact layout and back', async () => {
  const onLayoutChange = vi.fn();
  const laned: GraphStyleProvider = {
    ...styleProvider,
    lanes: [
      { id: 'w1', label: 'Savings', color: '#336699' },
      { id: 'w2', label: 'Spending', color: '#993366' },
    ],
    laneOf: ({ txid }) => (txid === ROOT ? 'w2' : undefined),
  };
  const { container } = render(
    <TransactionGraphExplorer
      fetcher={makeFetcher()}
      styleProvider={laned}
      network="mainnet"
      rootTxids={[ROOT]}
      onLayoutChange={onLayoutChange}
    />,
  );
  await waitFor(() => expect(nodeGroup(container, ROOT)).not.toBeNull());
  // Only the lane with a shown transaction is drawn, under a sticky time header
  expect(container.querySelector('[data-testid="timeline-header"]')).not.toBeNull();
  expect(container.querySelectorAll('[data-testid="timeline-background"] > g')).toHaveLength(1);

  const layout = screen.getByRole('group', { name: 'Layout' });
  const [timeline, compact] = within(layout).getAllByRole('button');
  expect(timeline!.getAttribute('aria-pressed')).toBe('true');
  await act(async () => {
    fireEvent.click(compact!);
  });
  expect(onLayoutChange).toHaveBeenLastCalledWith('compact');
  expect(compact!.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('[data-testid="timeline-header"]')).toBeNull();
  expect(nodeGroup(container, ROOT)).not.toBeNull();

  await act(async () => {
    fireEvent.click(timeline!);
  });
  expect(onLayoutChange).toHaveBeenLastCalledWith('timeline');
  expect(container.querySelector('[data-testid="timeline-header"]')).not.toBeNull();
});

it('starts on the compact layout when the host asks', async () => {
  const { container } = render(
    <TransactionGraphExplorer
      fetcher={makeFetcher()}
      styleProvider={styleProvider}
      network="mainnet"
      rootTxids={[ROOT]}
      layout="compact"
    />,
  );
  await waitFor(() => expect(nodeGroup(container, ROOT)).not.toBeNull());
  expect(container.querySelector('[data-testid="timeline-header"]')).toBeNull();
  const layout = screen.getByRole('group', { name: 'Layout' });
  expect(within(layout).getAllByRole('button')[1]!.getAttribute('aria-pressed')).toBe('true');
});
