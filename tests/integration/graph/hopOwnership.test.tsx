// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createWorkspace } from '../../../src/Core/Workspace/createWorkspace';
import type { AddressNeighborhoods } from '../../../src/Core/Workspace/ConnectionScan/addressNeighborhoods';
import { compactHopContext } from '../../../src/App/Workspace/Workbenches/Graph/Explorer/adapter/compactHopContext';
import { setAddressOwnership } from '../../../src/Core/Workspace/Annotations/ownWallets';
import { addressOf, external, installFlowHarness, out, SAVINGS, setup, tx } from './flowHarness';

const A = addressOf(1),
  QUIET = addressOf(3);
const RECEIVE = tx(5, [external(1, 0.5)], [out(0, 1, 0.4), out(1, 4, 0.09)]);

// The node is not under test: the scan returns one observed transaction for the withdrawal
// address and nothing for the second statement address.
vi.mock('../../../src/Core/Workspace/ConnectionScan/addressNeighborhoods', () => ({
  scanAddressNeighborhoods: vi.fn(
    async (addresses: string[], hops: number): Promise<AddressNeighborhoods> => ({
      transactions: new Map([[RECEIVE.txid, RECEIVE]]),
      neighborhoods: new Map(
        addresses.map((address) => [address, new Map(address === A ? [[RECEIVE.txid, 0]] : [])]),
      ),
      connections: [],
      partial: false,
      moreConnections: false,
      hops,
    }),
  ),
}));

installFlowHarness();

const addressBox = (address: string) =>
  document.querySelector<SVGGElement>(`[data-record-kind="address"][aria-label^="${address}"]`);

it('shows scanned hops muted on the whiteboard and confirms an address from its box in one undo step', async () => {
  const workspace = createWorkspace('Synthetic hops', 'mainnet');
  workspace.trades = {
    entries: [
      { id: crypto.randomUUID(), kind: 'withdrawal', address: A, sats: 40_000_000, source: 'x' },
      { id: crypto.randomUUID(), kind: 'deposit', address: QUIET, sats: 1000, source: 'x' },
    ],
  };
  const f = setup(workspace);
  fireEvent.click(await screen.findByRole('button', { name: 'Connections' }));
  const panel = within(screen.getByRole('region', { name: 'Workspace connections' }));
  await act(async () => {
    fireEvent.click(panel.getByRole('button', { name: /Scan all connections/ }));
  });

  // The finished scan replaces the records on the whiteboard without another choice.
  await waitFor(() => expect(addressBox(A)).not.toBeNull());
  expect(addressBox(A)!.hasAttribute('data-context')).toBe(true);
  expect(
    document.querySelector('[data-record-kind="transaction"]')?.hasAttribute('data-context'),
  ).toBe(true);
  expect(screen.getByRole('checkbox', { name: /hop context/ })).toHaveProperty('checked', true);

  fireEvent.click(addressBox(A)!);
  const question = screen.getByRole('group', { name: new RegExp(A) });
  const before = f.controller().history.token;
  fireEvent.click(within(question).getByRole('button', { name: 'This is mine' }));

  await waitFor(() => expect(addressBox(A)!.hasAttribute('data-context')).toBe(false));
  expect(f.data().annotations.ownWallets).toEqual([{ id: A, status: 'confirmed', addresses: [A] }]);
  // A confirmed address outside an imported wallet is plain, yet still announced as yours.
  expect(addressBox(A)!.hasAttribute('data-mine')).toBe(false);
  expect(addressBox(A)!.getAttribute('aria-label')).toMatch(/Yours/);
  expect(
    document.querySelector('[data-record-kind="transaction"]')!.hasAttribute('data-context'),
  ).toBe(false);
  expect(screen.queryByRole('group', { name: new RegExp(A) })).toBeNull();

  expect(f.controller().history.token).not.toBe(before);
  act(() => f.controller().history.undo());
  await waitFor(() => expect(addressBox(A)!.hasAttribute('data-context')).toBe(true));
  expect(f.data().annotations.ownWallets).toBeUndefined();

  // Hiding the hops stays in effect for this scan.
  fireEvent.click(screen.getByRole('button', { name: 'Hide hop context' }));
  await waitFor(() => expect(document.querySelector('[data-context]')).toBeNull());
  expect(screen.queryByRole('button', { name: 'Hide hop context' })).toBeNull();
});

it('keeps selection on a muted box in select mode and rejects from the question', async () => {
  const workspace = createWorkspace('Synthetic hops', 'mainnet');
  workspace.trades = {
    entries: [
      { id: crypto.randomUUID(), kind: 'withdrawal', address: A, sats: 40_000_000, source: 'x' },
    ],
  };
  const f = setup(workspace);
  fireEvent.click(await screen.findByRole('button', { name: 'Connections' }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Scan all connections/ }));
  });
  await waitFor(() => expect(addressBox(A)).not.toBeNull());

  fireEvent.click(addressBox(A)!, { shiftKey: true });
  expect(f.controller().selection.batch.has('addr:' + A)).toBe(true);
  expect(screen.queryByRole('group', { name: new RegExp(A) })).toBeNull();

  fireEvent.keyDown(addressBox(A)!, { key: 'Enter' });
  fireEvent.click(
    within(screen.getByRole('group', { name: new RegExp(A) })).getByRole('button', {
      name: 'Not mine',
    }),
  );
  await waitFor(() =>
    expect(f.data().annotations.ownWallets).toEqual([
      { id: A, status: 'rejected', addresses: [A] },
    ]),
  );
  // A rejected address stays muted context.
  expect(addressBox(A)!.hasAttribute('data-context')).toBe(true);
});

it('colours only imported wallet addresses in hop context and keeps quiet statement addresses', () => {
  let workspace = createWorkspace('Synthetic hops', 'mainnet');
  workspace.wallets.definitions = [SAVINGS];
  workspace = setAddressOwnership(workspace, [addressOf(4)], 'confirmed');
  workspace.trades = {
    entries: [{ id: crypto.randomUUID(), kind: 'deposit', address: QUIET, sats: 1, source: 'x' }],
  };
  const report: AddressNeighborhoods = {
    transactions: new Map([[RECEIVE.txid, RECEIVE]]),
    neighborhoods: new Map([
      [A, new Map([[RECEIVE.txid, 0]])],
      [QUIET, new Map()],
    ]),
    connections: [],
    partial: false,
    moreConnections: false,
    hops: 1,
  };
  const { nodes } = compactHopContext(workspace, { report, addresses: [A, QUIET] });
  const byAddress = (address: string) => nodes.find((n) => n.reference === 'addr:' + address)!;
  // addressOf(1) belongs to the imported Savings wallet.
  expect(byAddress(A)).toMatchObject({ mine: true, unconfirmed: undefined });
  expect(byAddress(A).color).toBeTruthy();
  expect(byAddress(A).ownershipChoice).toBeUndefined();
  // Confirmed outside a wallet: mine, but no colour and no label.
  expect(byAddress(addressOf(4))).toMatchObject({ mine: true, unconfirmed: undefined });
  expect(byAddress(addressOf(4)).color).toBeUndefined();
  expect(byAddress(addressOf(4)).ownershipLabel).toBeUndefined();
  expect(byAddress(addressOf(4)).ownershipChoice).toEqual({
    address: addressOf(4),
    status: 'confirmed',
  });
  // The funding input is unknown context, as is the statement address with no observed history.
  expect(byAddress(addressOf(200))).toMatchObject({ unconfirmed: true });
  expect(byAddress(QUIET)).toMatchObject({
    unconfirmed: true,
    ownershipChoice: { address: QUIET },
  });
  expect(nodes.find((n) => n.kind === 'transaction')?.unconfirmed).toBeUndefined();
});
