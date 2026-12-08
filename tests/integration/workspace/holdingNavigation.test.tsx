// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { it, afterEach, expect, vi } from 'vitest';
import { appServices } from '../../../src/App/appServices';
import { installDomStubs } from '../../domStubs';
import { createWorkspace } from '../../../src/Core/Workspace/createWorkspace';
import { addTradeDrafts } from '../../../src/Core/Workspace/Trades/addTradeDrafts';
import { createVenueAccount } from '../../../src/Core/Workspace/Trades/tradeEdits';
import { deriveAddresses } from '../../../src/Core/Workspace/Wallets/walletDerivation';
import { PUBLIC_ZPUB } from '../../fixtures/bitcoin';
import App from '../../../src/App/App';
installDomStubs();
vi.mock('../../../src/App/useBackendNetworks', () => ({
  useBackendNetworks: () => ({
    networks: ['mainnet', 'testnet4'],
    statuses: {
      mainnet: { network: 'mainnet', connected: false },
      testnet4: { network: 'testnet4', connected: false },
    },
    discoveryError: '',
  }),
}));
vi.mock('../../../src/App/appServices', async () => {
  const { WorkspaceStore } = await import('../../../src/Core/Workspace/Session/WorkspaceStore');
  const persistence = {
    initialError: '',
    list: () => [],
    assertCurrent: () => {},
    save: vi.fn(async () => []),
    load: vi.fn(),
    remove: vi.fn(),
    readFile: vi.fn(),
    exportFile: vi.fn(),
  };
  return { appServices: { persistence, workspaceStore: new WorkspaceStore(persistence) } };
});

afterEach(async () => {
  cleanup();
  for (const session of appServices.workspaceStore.getSnapshot().unlocked) await session.lock();
  localStorage.clear();
  vi.unstubAllGlobals();
});
it('opens a holding on the transaction map, reselects it after resetting the filter and opens the wallet’s booking in the ledger', async () => {
  localStorage.setItem('chaingraph.tour.seen', '1');
  let workspace = createWorkspace('Holdings handoff', 'mainnet');
  const accountId = crypto.randomUUID();
  workspace = createVenueAccount(workspace, {
    id: accountId,
    name: 'Synthetic Venue',
    counterpartyId: crypto.randomUUID(),
    colors: { kyc: '#111111', noKyc: '#000000' },
  });
  const walletId = crypto.randomUUID();
  const addresses = deriveAddresses(PUBLIC_ZPUB, 'mainnet', 'p2wpkh', 0, 0, 1);
  const marked = deriveAddresses(PUBLIC_ZPUB, 'mainnet', 'p2wpkh', 0, 2, 1)[0].address;
  workspace.annotations.ownWallets = [{ id: marked, addresses: [marked], status: 'confirmed' }];
  workspace.wallets.definitions = [
    {
      id: walletId,
      name: 'Synthetic Wallet',
      key: PUBLIC_ZPUB,
      scriptType: 'p2wpkh',
      color: '#000000',
      addresses,
      scanComplete: true,
      scannedAt: '2026-10-01T10:00:00.000Z',
    },
  ];
  workspace.chainData.addressUtxos = {
    [addresses[0].address]: {
      network: 'mainnet',
      checkedAt: '2026-10-01T10:00:00.000Z',
      utxos: [{ txid: 'a'.repeat(64), vout: 0, height: 2, valueSats: 1234 }],
    },
  };
  const otherAccountId = crypto.randomUUID();
  workspace = createVenueAccount(workspace, {
    id: otherAccountId,
    name: 'Booking Venue',
    counterpartyId: crypto.randomUUID(),
    colors: { kyc: '#111111', noKyc: '#000000' },
  });
  const reference = 'SAMPLE-WITHDRAWAL-1';
  workspace = addTradeDrafts(
    workspace,
    [
      {
        kind: 'withdrawal',
        sats: 1234,
        occurredAt: '2026-10-01',
        source: 'fixture',
        externalRef: reference,
        address: addresses[0].address,
      },
    ],
    { accountId: otherAccountId },
  ).workspace;
  workspace.view.workbench = 'wallet';
  appServices.workspaceStore.open(workspace, 'public test password');
  vi.stubGlobal(
    'fetch',
    async () => new Response(JSON.stringify({ error: 'No synthetic backend' }), { status: 503 }),
  );
  render(<App />);
  const holdings = within(await screen.findByRole('complementary', { name: 'Holdings' }));
  const selectHolding = (name: RegExp) => {
    const toggle = holdings.getByRole('button', { name: 'Holdings' });
    if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
    fireEvent.click(holdings.getByRole('button', { name }));
  };
  selectHolding(/Synthetic Venue/);
  const filter = await screen.findByRole('combobox', { name: 'Exchange or wallet' });
  await waitFor(() => expect(filter).toHaveProperty('value', 'venue:' + accountId));
  expect((filter as HTMLSelectElement).selectedOptions[0].textContent).toBe('Synthetic Venue');
  expect(screen.queryByRole('button', { name: reference })).toBeNull();
  fireEvent.change(filter, { target: { value: '' } });
  selectHolding(/Synthetic Venue/);
  await waitFor(() => expect(filter).toHaveProperty('value', 'venue:' + accountId));
  selectHolding(/Synthetic Wallet/);
  await waitFor(() => expect(filter).toHaveProperty('value', 'wallet:' + walletId));
  expect((filter as HTMLSelectElement).selectedOptions[0].textContent).toBe('Synthetic Wallet');
  const evidence = screen.getByRole('region', { name: 'Address bookings' });
  fireEvent.click(within(evidence).getByRole('button', { name: reference }));
  const editor = await screen.findByRole('region', { name: /Withdrawal on/i });
  expect(within(editor).getByLabelText('Reference')).toHaveProperty('value', reference);
  fireEvent.click(screen.getByRole('button', { name: 'Wallets' }));
  await waitFor(() =>
    expect(
      within(screen.getByRole('region', { name: 'Wallet review workbench' })).getByText(marked),
    ).toBeTruthy(),
  );
});
