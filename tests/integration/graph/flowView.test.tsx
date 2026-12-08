// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createWorkspace } from '../../../src/Core/Workspace/createWorkspace';
import { createVenueAccount } from '../../../src/Core/Workspace/Trades/tradeEdits';
import { addTradeDrafts } from '../../../src/Core/Workspace/Trades/addTradeDrafts';
import { MAX_FLOW_ROOTS } from '../../../src/App/Workspace/Workbenches/Graph/Explorer/flowRoots';
import {
  external,
  addressOf,
  SAVINGS,
  explorerNode,
  FUNDING,
  INFLOW,
  installFlowHarness,
  openNode,
  OTHER,
  out,
  screenCenter,
  setup,
  short,
  sidebar,
  SPEND,
  tx,
  workspaceFixture,
} from './flowHarness';

installFlowHarness();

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

it('switches between Compact and Timeline on the same expanded graph', async () => {
  const f = setup();
  await waitFor(() => expect(explorerNode(INFLOW.txid)).not.toBeNull());
  await openNode(INFLOW.txid);
  fireEvent.click(within(sidebar()!).getAllByRole('button', { name: 'Expand in graph' })[0]!);
  await waitFor(() => expect(explorerNode(FUNDING.txid)).not.toBeNull());
  const reads = f.reads.transaction.mock.calls.length;
  const layouts = within(screen.getByRole('group', { name: 'Graph layout' }));
  fireEvent.click(layouts.getByRole('button', { name: 'Compact' }));
  expect(screen.queryByTestId('timeline-overlay')).toBeNull();
  expect(explorerNode(FUNDING.txid)).not.toBeNull();
  expect(sidebar()).not.toBeNull();
  fireEvent.click(layouts.getByRole('button', { name: 'Timeline' }));
  expect(screen.getByTestId('timeline-overlay')).toBeTruthy();
  expect(explorerNode(FUNDING.txid)).not.toBeNull();
  expect(f.reads.transaction.mock.calls).toHaveLength(reads);
});

it('reopens a saved Transaction view on the exchange lane when only bookings exist', async () => {
  const id = crypto.randomUUID();
  const account = createVenueAccount(createWorkspace('Offline statements', 'mainnet'), {
    id,
    name: 'Synthetic exchange',
    counterpartyId: crypto.randomUUID(),
    colors: { kyc: '#222222', noKyc: '#333333' },
  });
  const workspace = addTradeDrafts(
    account,
    [
      {
        kind: 'deposit',
        address: addressOf(8),
        sats: 20000,
        occurredAt: '2025-02-01',
        source: 'fixture',
      },
      {
        kind: 'withdrawal',
        address: addressOf(9),
        sats: 10000,
        occurredAt: '2025-03-02',
        source: 'fixture',
      },
    ],
    { accountId: id },
  ).workspace;
  workspace.annotations.ownWallets = [
    { id: addressOf(9), addresses: [addressOf(9)], status: 'confirmed' },
  ];
  workspace.view.workbench = 'transactions';
  const f = setup(workspace);
  const lane = await screen.findByRole('button', { name: /Synthetic exchange, / });
  const points = screen.getByTestId('timeline-box').querySelectorAll('circle');
  expect(points.length).toBe(2);
  expect(Number(points[0].getAttribute('cx'))).toBeLessThan(Number(points[1].getAttribute('cx')));
  fireEvent.click(lane);
  expect(within(screen.getByTestId('flow-box-panel')).getAllByRole('listitem')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Close account details' }));
  fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
  expect(screen.queryByTestId('timeline-overlay')).toBeNull();
  expect(
    await screen.findByRole('button', { name: /Deposit, Synthetic exchange IN, CSV/ }),
  ).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /Withdrawal, Synthetic exchange OUT, CSV/ }),
  ).toBeTruthy();
  expect(document.querySelectorAll('.cgx-venue-star')).toHaveLength(2);
  // A confirmed address outside imported wallets stays plain but still announces it is yours.
  const confirmed = document.querySelector(
    `[data-record-kind="address"][aria-label^="${addressOf(9)}"]`,
  );
  expect(confirmed?.getAttribute('aria-label')).toMatch(/Yours/);
  expect(confirmed?.hasAttribute('data-mine')).toBe(false);
  expect(confirmed?.hasAttribute('data-context')).toBe(false);
  expect(document.querySelector('[data-record-kind="address"][data-mine]')).toBeNull();
  expect(document.querySelector('[data-record-kind="wallet"]')).toBeNull();
  expect(Object.keys(f.data().chainData.transactions)).toHaveLength(0);
  expect(f.reads.transaction).not.toHaveBeenCalled();
});

it('finds funded statement addresses with collapsed venues and resolves selected wallets to scan sources', async () => {
  localStorage.removeItem('map-your-sats.flow-layout');
  const accountId = crypto.randomUUID();
  const base = createVenueAccount(workspaceFixture(), {
    id: accountId,
    name: 'Test exchange',
    counterpartyId: crypto.randomUUID(),
    colors: { kyc: '#123456', noKyc: '#456789' },
  });
  const workspace = addTradeDrafts(
    base,
    [
      {
        kind: 'withdrawal',
        address: addressOf(1),
        sats: 40000,
        occurredAt: '2025-04-01',
        source: 'fixture',
      },
      {
        kind: 'withdrawal',
        address: addressOf(2),
        sats: 10000,
        occurredAt: '2025-04-03',
        source: 'fixture',
      },
    ],
    { accountId },
  ).workspace;
  const checkedAt = '2025-04-05T12:00:00.000Z';
  workspace.chainData.addressBalances = Object.fromEntries(
    [1, 2].map((i) => [
      addressOf(i),
      {
        network: 'mainnet' as const,
        confirmedSats: i === 1 ? 2000 : 0,
        unconfirmedSats: 0,
        checkedAt,
      },
    ]),
  );
  const second = {
    ...SAVINGS,
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Spending',
    addresses: [SAVINGS.addresses[1]],
  };
  workspace.wallets.definitions = [SAVINGS, second];
  const f = setup(workspace);
  const cards = await screen.findAllByRole('button', {
    name: /Checked 2025-04-05.*Mine · (Savings|Spending)/,
  });
  expect(cards).toHaveLength(2);
  expect(
    cards.some((card) => card.getAttribute('aria-label')?.includes('Spending / Savings')),
  ).toBe(true);
  const colors = cards.map((card) => card.style.getPropertyValue('--cgx-ownership'));
  expect(colors.every((color) => color.startsWith('hsl('))).toBe(true);
  expect(new Set(colors).size).toBe(2);
  expect(document.querySelector('[data-record-kind="wallet"]')).toBeNull();
  fireEvent.change(await screen.findByLabelText('Filter Compact records'), {
    target: { value: 'funded' },
  });
  const card = await screen.findByRole('button', {
    name: new RegExp(addressOf(1) + ', Checked 2025-04-05'),
  });
  expect(card.getAttribute('aria-label')).toContain(checkedAt);
  expect(document.querySelectorAll('[data-record-kind=address]')).toHaveLength(1);
  act(() => f.controller().selection.batch.replace(['wallet:' + SAVINGS.id]));
  fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
  const sources = await screen.findByLabelText('Scan from');
  fireEvent.change(sources, { target: { value: 'tx:' + INFLOW.txid } });
  fireEvent.change(screen.getByLabelText('Targets'), { target: { value: 'custom' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Include the other transactions/ }));
  expect(
    (screen.getByRole('button', { name: 'Scan selection' }) as HTMLButtonElement).disabled,
  ).toBe(false);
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
  // The node is centred in the canvas stage. In a browser the open sidebar sits beside the
  // stage; jsdom does no layout and measures the stage at the full 1000 pixels.
  await waitFor(() => expect(sidebar()).not.toBeNull());
  await waitFor(() => expect(screenCenter(SPEND.txid).x).toBeCloseTo(1000 / 2, 0));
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
