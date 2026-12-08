// @vitest-environment jsdom
import { address } from 'bitcoinjs-lib';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import type { WorkspaceController } from '../../useWorkspace';
import { GraphWorkbench } from './GraphWorkbench';
import type { Workspace } from '../../../../Core/Workspace/workspace';

afterEach(cleanup);

vi.mock('./EntitiesPanel', () => ({ EntitiesPanel: () => null }));
vi.mock('./InspectorPanel', () => ({ InspectorPanel: () => null }));
vi.mock('../Trades/TradeImportAction', () => ({ TradeImportAction: () => null }));
vi.mock('./Explorer/GraphExplorerView', () => ({ default: () => null }));

it('opens existing CSV-only data in Graph and navigates to loaded address activity when available', async () => {
  const initial = createWorkspace('Synthetic venue map', 'testnet4');
  const endpoint = address.toBech32(new Uint8Array(20).fill(2), 0, 'tb');
  const entries = Array.from({ length: 10 }, (_, i) => ({
    kind: 'withdrawal' as const,
    id: crypto.randomUUID(),
    source: 'bitcoin-de',
    sats: 10000,
    address: address.toBech32(new Uint8Array(20).fill(i + 2), 0, 'tb'),
  }));
  const saved = {
    ...initial,
    trades: { entries },
    annotations: {
      ...initial.annotations,
      ownWallets: [
        { id: endpoint, addresses: [endpoint], status: 'confirmed' as const, name: 'Test wallet' },
      ],
    },
  };
  const showOnGraph = vi.fn();
  const replace = vi.fn();
  function host(activeWorkspace: Workspace) {
    const workspace = {
      activeWorkspace,
      selection: { batch: { has: () => false, setMode: vi.fn(), replace } },
      viewOwner: activeWorkspace.id,
      dialogs: {},
      trades: {},
      tour: {},
      edit: vi.fn(),
      shownWorkbench: 'graph',
      graph: {
        panels: { mobile: 'graph', left: { collapsed: false }, right: { collapsed: false } },
        projection: {},
        actions: { showOnGraph },
      },
    } as unknown as WorkspaceController;
    return <GraphWorkbench workspace={workspace} />;
  }
  const view = render(host(saved));
  fireEvent.click(screen.getByRole('button', { name: 'Address list' }));
  const map = within(screen.getByRole('region', { name: 'Address list' }));
  fireEvent.click(map.getByRole('button', { name: 'Select all addresses (10)' }));
  expect(new Set(replace.mock.lastCall?.[0])).toEqual(
    new Set(entries.map((e) => 'addr:' + e.address)),
  );
  fireEvent.click(map.getByRole('button', { name: 'Next' }));
  fireEvent.change(map.getByLabelText('Find address or wallet'), {
    target: { value: 'Test wallet' },
  });
  fireEvent.click(map.getByRole('button', { name: 'Select matching addresses (1)' }));
  expect(replace).toHaveBeenLastCalledWith(['addr:' + endpoint]);
  expect(map.getByRole('button', { name: endpoint })).toBeTruthy();
  expect(map.getByText('Wallet · Test wallet')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Address list' }));
  view.rerender(host(initial));
  expect(screen.queryByRole('region', { name: 'Address list' })).toBeNull();
  const txid = 'a'.repeat(64);
  const tx = { txid, vin: [], vout: [{ n: 0, value: 0.001, scriptPubKey: { address: endpoint } }] };
  view.rerender(
    host({ ...saved, chainData: { ...saved.chainData, transactions: { [txid]: tx } } }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Address list' }));
  const mixed = within(await screen.findByRole('region', { name: 'Address list' }));
  fireEvent.change(mixed.getByLabelText('Find address or wallet'), { target: { value: endpoint } });
  fireEvent.click(mixed.getByText(/Loaded transactions/));
  fireEvent.click(
    within(mixed.getByRole('region', { name: 'Address bookings' })).getByRole('button', {
      name: txid,
    }),
  );
  expect(showOnGraph).toHaveBeenCalledWith(['tx:' + txid]);
});
