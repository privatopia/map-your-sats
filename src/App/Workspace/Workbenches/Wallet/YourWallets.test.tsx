// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import {
  decideOwnWallet,
  setAddressOwnership,
} from '../../../../Core/Workspace/Annotations/ownWallets';
import { formatSats } from '../../../../Core/Formatting';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { WalletWorkbenchView, type WalletWorkbenchViewProps } from './Review/WalletReviewPanel';

afterEach(cleanup);

const synthetic = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n;
  bytes[3] = 7;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const CHECKED = synthetic(1),
  UNCHECKED = synthetic(2),
  CLUSTER = [synthetic(3), synthetic(4)];

function Fixture({ onShowAddress }: { onShowAddress: (address: string) => void }) {
  const [workspace, setWorkspace] = useState(() => {
    let value: Workspace = createWorkspace('Synthetic confirmations', 'mainnet');
    // One address confirmed directly, two through a confirmed possible own wallet.
    value = setAddressOwnership(value, [CHECKED, UNCHECKED], 'confirmed');
    value = decideOwnWallet(value, { addresses: CLUSTER, status: 'confirmed', name: 'Cold card' });
    value.chainData.addressBalances = {
      [CHECKED]: {
        network: 'mainnet',
        confirmedSats: 5000,
        unconfirmedSats: 0,
        checkedAt: '2026-01-02T00:00:00.000Z',
      },
    };
    value.chainData.addressHistories = {
      [CHECKED]: {
        history: [
          { tx_hash: 'a'.repeat(64), height: 10 },
          { tx_hash: 'b'.repeat(64), height: 11 },
        ],
        truncated: false,
      },
    };
    return value;
  });
  const noop = () => {};
  return (
    <>
      <output data-testid="decisions">{JSON.stringify(workspace.annotations.ownWallets)}</output>
      <WalletWorkbenchView
        {...({} as WalletWorkbenchViewProps)}
        active
        workspace={workspace}
        canLoadChainData={false}
        busy={false}
        walletUtxos={{ loading: false, error: '', check: async () => {} } as never}
        updateEvidence={noop}
        onSelectWallet={noop}
        onAddWallet={noop}
        onChange={(update) => setWorkspace(update)}
        onRefresh={noop}
        onShowInGraph={noop}
        onShowAddress={onShowAddress}
        onIsolateInGraph={noop}
        onShowSelection={noop}
        onInspect={noop}
      />
    </>
  );
}

const row = (address: string) => screen.getByText(address).closest('li')!;

it('lists every confirmed address with its loaded evidence and lets the user undo one confirmation', () => {
  const show = vi.fn();
  render(<Fixture onShowAddress={show} />);
  const group = within(screen.getByRole('region', { name: 'Your addresses' }));
  expect(group.getAllByRole('listitem')).toHaveLength(4);

  // Loaded observations are shown; missing ones stay unknown rather than zero.
  expect(row(CHECKED).querySelector('.bitcoin-amount')?.getAttribute('title')).toBe(
    formatSats(5000),
  );
  expect(row(CHECKED).textContent).toMatch(/2 transactions/);
  expect(row(UNCHECKED).textContent).toMatch(/Balance not checked/);
  expect(row(UNCHECKED).textContent).toMatch(/History not loaded/);
  expect(row(CLUSTER[0]).textContent).toMatch(/Cold card/);

  fireEvent.click(within(row(CHECKED)).getByRole('button', { name: /Transaction view/ }));
  expect(show).toHaveBeenCalledWith(CHECKED);

  fireEvent.click(within(row(UNCHECKED)).getByRole('button', { name: new RegExp(UNCHECKED) }));
  expect(screen.queryByText(UNCHECKED)).toBeNull();
  const decisions = JSON.parse(screen.getByTestId('decisions').textContent!) as {
    addresses: string[];
    status: string;
  }[];
  expect(decisions.flatMap((d) => d.addresses).sort()).toEqual([CHECKED, ...CLUSTER].sort());
  expect(decisions.every((d) => d.status === 'confirmed')).toBe(true);
});
