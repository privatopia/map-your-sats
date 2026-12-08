// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PUBLIC_ZPUB } from '../../../../../tests/fixtures/bitcoin';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { deriveAddresses } from '../../../../Core/Workspace/Wallets/walletDerivation';
import { createVenueAccount } from '../../../../Core/Workspace/Trades/tradeEdits';
import { addTradeDrafts } from '../../../../Core/Workspace/Trades/addTradeDrafts';
import { HoldingsView } from './HoldingsView';
import { setLocale } from '../../../i18n';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setLocale('en');
});

function syntheticHoldings() {
  let workspace = createWorkspace('Synthetic locations', 'mainnet');
  const accountId = crypto.randomUUID();
  for (const [id, name] of [
    [accountId, 'Sample Market'],
    [crypto.randomUUID(), 'Empty Market'],
  ]) {
    workspace = createVenueAccount(workspace, {
      id,
      name,
      counterpartyId: crypto.randomUUID(),
      colors: { kyc: '#111111', noKyc: '#222222' },
    });
  }
  workspace = addTradeDrafts(
    workspace,
    [
      {
        kind: 'buy',
        sats: 150000000,
        fiatAmount: 7000,
        fiatCurrency: 'EUR',
        occurredAt: '2024-01-17',
        source: 'fixture',
      },
    ],
    { accountId },
  ).workspace;
  const wallet = {
    id: crypto.randomUUID(),
    name: 'Sample Vault',
    key: PUBLIC_ZPUB,
    scriptType: 'p2wpkh' as const,
    color: '#ffffff',
    addresses: deriveAddresses(PUBLIC_ZPUB, 'mainnet', 'p2wpkh', 0, 0, 1),
    scanComplete: true,
    scannedAt: '2025-06-10T08:00:00Z',
  };
  workspace.wallets.definitions = [
    wallet,
    {
      ...wallet,
      id: crypto.randomUUID(),
      name: 'Pending wallet',
      addresses: [],
      scanComplete: false,
      scannedAt: undefined,
    },
  ];
  workspace.chainData.addressUtxos = {
    [wallet.addresses[0].address]: {
      network: 'mainnet',
      checkedAt: '2025-06-10T08:00:00Z',
      utxos: [{ txid: 'a'.repeat(64), vout: 0, valueSats: 25000000, height: 2 }],
    },
  };
  return { workspace, accountId, walletId: wallet.id };
}

it('shows full balances on desktop and routes every location to its own transaction filter', () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  const { workspace, accountId, walletId } = syntheticHoldings();
  const select = vi.fn();
  render(<HoldingsView workspace={workspace} onLocationSelected={select} />);
  const view = within(screen.getByRole('complementary', { name: 'Holdings' }));
  const toggle = view.getByRole('button', { name: 'Holdings', expanded: true });
  const venue = view.getByRole('button', { name: /Sample Market/ });
  expect(venue.textContent).toMatch(/1\.50[\s\d]* BTC/);
  fireEvent.click(venue);
  expect(select).toHaveBeenLastCalledWith({ kind: 'venue', id: accountId });
  const wallet = view.getByRole('button', { name: /Sample Vault/ });
  expect(wallet.textContent).toMatch(/0\.25[\s\d]* BTC/);
  fireEvent.click(wallet);
  expect(select).toHaveBeenLastCalledWith({ kind: 'wallet', id: walletId });
  fireEvent.click(view.getByText(/Wallet balances to check/));
  const pending = view.getByRole('button', { name: /Pending wallet/ });
  expect(pending.textContent).toContain('Balance unknown');
  fireEvent.click(pending);
  expect(select).toHaveBeenLastCalledWith({
    kind: 'wallet',
    id: workspace.wallets.definitions[1].id,
  });
  act(() => setLocale('de'));
  expect(view.getByRole('button', { name: /Sample Vault/ }).textContent).toContain('10.06.2025');
  fireEvent.click(toggle);
  expect(view.queryByRole('button', { name: /Sample Market/ })).toBeNull();
  fireEvent.click(view.getByRole('button', { name: 'Bestände', expanded: false }));
  expect(view.getByRole('button', { name: /Sample Market/ })).toBeTruthy();
});

it('keeps narrow screens compact and closes balances after opening an account', () => {
  const { workspace, accountId } = syntheticHoldings();
  const select = vi.fn();
  render(<HoldingsView workspace={workspace} onLocationSelected={select} />);
  const toggle = screen.getByRole('button', { name: 'Holdings', expanded: false });
  expect(screen.queryByRole('button', { name: /Sample Market/ })).toBeNull();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: /Sample Market/ }));
  expect(select).toHaveBeenCalledWith({ kind: 'venue', id: accountId });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
});
