// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { setProvenanceClass } from '../../../src/Core/Workspace/Provenance/provenanceTags';
import { workspaceProvenance } from '../../../src/App/Workspace/useWorkspaceProvenance';
import { SIDEBAR_WIDTH } from '../../../src/App/Workspace/Workbenches/Graph/Explorer/vendor/components/viz/graph/GraphSidebar';
import {
  explorerNode,
  external,
  INFLOW,
  installFlowHarness,
  OTHER,
  out,
  screenCenter,
  setup,
  sidebar,
  SPEND,
  tx,
  workspaceFixture,
} from './flowHarness';

installFlowHarness();

const COLORS = { kyc: '#5d83d4', noKyc: '#a4c977' };

const marker = (txid: string, kind: 'question' | 'warning') =>
  explorerNode(txid)?.querySelector<SVGGElement>(
    `[data-testid="node-attention"][data-kind="${kind}"]`,
  ) ?? null;
const unknowns = () => screen.getByRole('group', { name: 'Transactions to label' });
const quickLabel = () => within(sidebar()!).getByTestId('quick-label');
const counterpartyNamed = (workspace: ReturnType<ReturnType<typeof setup>['data']>, name: string) =>
  workspace.counterparties?.definitions.find(
    (party) => workspace.annotations.entities[`party:${party.id}`]?.label === name,
  );

it('marks unlabelled inflows and outflows, labels them from the marker and Undo brings them back', async () => {
  const f = setup();
  await waitFor(() => expect(marker(INFLOW.txid, 'question')).not.toBeNull());
  expect(marker(SPEND.txid, 'question')).not.toBeNull();
  expect(marker(INFLOW.txid, 'warning')).toBeNull();
  expect(unknowns().textContent).toContain('2 to label');

  // The marker opens the transaction with its quick labels
  await act(async () => {
    fireEvent.click(marker(INFLOW.txid, 'question')!);
  });
  await waitFor(() => expect(sidebar()).not.toBeNull());
  await act(async () => {
    fireEvent.click(within(quickLabel()).getByRole('button', { name: 'Cash meetup' }));
  });
  // Saved as the worklist saves a sender: a classified counterparty linked to the receipt
  const party = counterpartyNamed(f.data(), 'Cash meetup');
  expect(party?.rampKind).toBe('p2p-cash');
  expect(workspaceProvenance(f.data()).worklists.inflows).toEqual([]);
  await waitFor(() => expect(marker(INFLOW.txid, 'question')).toBeNull());
  expect(unknowns().textContent).toContain('1 to label');
  // The answered panel stays open for trade details
  expect(within(quickLabel()).getByRole('button', { name: 'Cash meetup' })).toHaveProperty(
    'ariaPressed',
    'true',
  );

  // One Undo step removes the counterparty and its link again
  act(() => f.store.undo(f.data().id));
  expect(counterpartyNamed(f.data(), 'Cash meetup')).toBeUndefined();
  await waitFor(() => expect(marker(INFLOW.txid, 'question')).not.toBeNull());
  expect(unknowns().textContent).toContain('2 to label');

  // An outflow asks where the coins went; a free name creates the recipient
  await act(async () => {
    fireEvent.click(marker(SPEND.txid, 'question')!);
  });
  await waitFor(() => expect(within(sidebar()!).queryByTestId('quick-label')).not.toBeNull());
  const person = within(quickLabel()).getByRole('group', { name: 'Person or friend' });
  fireEvent.change(within(person).getByRole('textbox'), { target: { value: 'Anna' } });
  await act(async () => {
    fireEvent.click(within(person).getByRole('button', { name: 'Add' }));
  });
  expect(counterpartyNamed(f.data(), 'Anna')?.rampKind).toBe('person');
  expect(workspaceProvenance(f.data()).worklists.outflows).toEqual([]);
  await waitFor(() => expect(marker(SPEND.txid, 'question')).toBeNull());
  expect(unknowns().textContent).toContain('1 to label');
});

it('classifies an inflow from the quick labels with the worklist class buttons', async () => {
  const f = setup();
  await waitFor(() => expect(marker(INFLOW.txid, 'question')).not.toBeNull());
  await act(async () => {
    fireEvent.click(marker(INFLOW.txid, 'question')!);
  });
  await waitFor(() => expect(within(sidebar()!).queryByTestId('quick-label')).not.toBeNull());
  const classes = within(quickLabel()).getByRole('group', { name: /^Classify / });
  await act(async () => {
    fireEvent.click(within(classes).getByRole('button', { name: 'KYC' }));
  });
  expect((f.data().annotations.tags ?? []).some((tag) => /^kyc$/i.test(tag.name))).toBe(true);
  // Still no sender, so it keeps asking
  expect(workspaceProvenance(f.data()).worklists.inflows[0]!.missingSender).toBe(true);
  expect(marker(INFLOW.txid, 'question')).not.toBeNull();
});

it('warns where KYC and noKYC coins were combined and opens that list in Provenance', async () => {
  // Two receipts of opposite classes spent together into the wallet
  const KYC_IN = tx(4, [external(4, 0.5)], [out(0, 1, 0.4)]);
  const NOKYC_IN = tx(5, [external(5, 0.5)], [out(0, 2, 0.4)]);
  const COMBINE = tx(
    6,
    [
      { txid: KYC_IN.txid, vout: 0 },
      { txid: NOKYC_IN.txid, vout: 0 },
    ],
    [out(0, 1, 0.79)],
  );
  const workspace = workspaceFixture([KYC_IN, NOKYC_IN, COMBINE]);
  const tagged = setProvenanceClass(
    setProvenanceClass(workspace, [`tx:${KYC_IN.txid}`], 'kyc', COLORS),
    [`tx:${NOKYC_IN.txid}`],
    'noKyc',
    COLORS,
  );
  const f = setup(tagged);
  await waitFor(() => expect(marker(COMBINE.txid, 'warning')).not.toBeNull());
  expect(marker(COMBINE.txid, 'question')).toBeNull();
  // Warnings are not counted as things to label: the two receipts still need senders
  expect(unknowns().textContent).toContain('4 to label');

  // Activated from the keyboard like any button
  const warning = marker(COMBINE.txid, 'warning')!;
  expect(warning.getAttribute('role')).toBe('button');
  await act(async () => {
    fireEvent.keyDown(warning, { key: 'Enter' });
  });
  await waitFor(() => expect(within(sidebar()!).queryByTestId('quick-label')).not.toBeNull());
  expect(within(quickLabel()).queryByRole('button', { name: 'Cash meetup' })).toBeNull();
  await act(async () => {
    fireEvent.click(within(quickLabel()).getByRole('button', { name: /Open in Provenance/ }));
  });
  expect(f.controller().shownWorkbench).toBe('provenance');
  const tabs = screen.getByRole('navigation', { name: 'Provenance sections' });
  expect(
    within(tabs)
      .getByRole('button', { name: /^KYC \+ noKYC combined/ })
      .getAttribute('aria-pressed'),
  ).toBe('true');
});

it('steps through the transactions to label in time order, centring and opening each', async () => {
  const f = setup();
  await waitFor(() => expect(marker(INFLOW.txid, 'question')).not.toBeNull());
  const next = () =>
    act(async () => {
      fireEvent.click(within(unknowns()).getByRole('button', { name: 'Next unknown' }));
    });
  const opened = async (txid: string) => {
    await waitFor(() => expect(f.controller().selection.selectedId).toBe(`tx:${txid}`));
    await waitFor(() => expect(within(sidebar()!).queryByTestId('quick-label')).not.toBeNull());
    await waitFor(() => expect(screenCenter(txid).x).toBeCloseTo((1000 - SIDEBAR_WIDTH) / 2, 0));
  };

  await next();
  await opened(INFLOW.txid);
  await next();
  await opened(SPEND.txid);
  // It wraps around to the oldest
  await next();
  await opened(INFLOW.txid);
  // N from inside Flow does the same; Shift+N goes back
  await act(async () => {
    fireEvent.keyDown(document.querySelector('.graph-explorer')!, { key: 'n' });
  });
  await opened(SPEND.txid);
  await act(async () => {
    fireEvent.keyDown(document.querySelector('.graph-explorer')!, { key: 'N', shiftKey: true });
  });
  await opened(INFLOW.txid);
  // Typing in a field is not a shortcut
  const field = within(quickLabel()).getAllByRole('textbox')[0]!;
  fireEvent.keyDown(field, { key: 'n' });
  expect(f.controller().selection.selectedId).toBe(`tx:${INFLOW.txid}`);
});

it('roots Flow on the next transaction to label when it is not shown', async () => {
  const f = setup();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  act(() => f.controller().selection.select(`tx:${OTHER.txid}`));
  await waitFor(() => expect(explorerNode(SPEND.txid)).toBeNull());
  expect(explorerNode(INFLOW.txid)).toBeNull();
  await act(async () => {
    fireEvent.click(within(unknowns()).getByRole('button', { name: 'Next unknown' }));
  });
  await waitFor(() => expect(marker(INFLOW.txid, 'question')).not.toBeNull());
  await waitFor(() => expect(within(sidebar()!).queryByTestId('quick-label')).not.toBeNull());
});

it('starts labelling in Flow from the Provenance overview', async () => {
  const f = setup();
  await waitFor(() => expect(explorerNode(SPEND.txid)).not.toBeNull());
  act(() => f.controller().switchWorkbench('provenance'));
  const steps = await screen.findByRole('list', { name: 'Next steps' });
  await act(async () => {
    fireEvent.click(within(steps).getAllByRole('button', { name: 'Start in Flow' })[1]!);
  });
  // The second step names recipients: it opens the outflow
  expect(f.controller().shownWorkbench).toBe('graph');
  await waitFor(() => expect(f.controller().selection.selectedId).toBe(`tx:${SPEND.txid}`));
  await waitFor(() => expect(within(sidebar()!).queryByTestId('quick-label')).not.toBeNull());
});
