// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { short } from '../../../../Core/Formatting';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { saveCounterparty } from '../../../../Core/Workspace/Counterparties/counterparties';
import { setAddressOwnership } from '../../../../Core/Workspace/Annotations/ownWallets';
import { deriveAddresses } from '../../../../Core/Workspace/Wallets/walletDerivation';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import {
  CHANGE_ADDRESS,
  PUBLIC_ZPUB,
  RECEIVE_ADDRESS,
  SECOND_ADDRESS,
  transactions,
  TX_FUNDING,
  TX_SPENDING,
} from '../../../../../tests/fixtures/bitcoin';
import { setPrivacyMode } from '../../../privacyMode';
import { WalletReviewPanel, type WalletWorkbenchViewProps } from './Review/WalletReviewPanel';
import { WalletDetailsDialog } from './WalletDetailsDialog';
import { YourWallets } from './YourWallets';

const WALLET_ID = '30000000-0000-4000-8000-000000000001';
const LOOSE_ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const NAMES = [
  'Synthetic privacy fixture',
  'Cold storage vault',
  'Rent from Alice',
  'Paid at the farmers market',
  'Landlord payments',
  'Alice Example',
  'Paper backup',
];
const IDENTIFIERS = [
  TX_FUNDING,
  TX_SPENDING,
  RECEIVE_ADDRESS,
  SECOND_ADDRESS,
  CHANGE_ADDRESS,
  LOOSE_ADDRESS,
  PUBLIC_ZPUB,
];
// Shortened forms keep the first and last eight characters.
const FRAGMENTS = IDENTIFIERS.flatMap((value) => [value.slice(0, 8), value.slice(-8)]);
const HEIGHTS = ['812345', '812,345', '812 345'];
const AMOUNT = /\d[\d .]* (?:BTC|sats?)(?![/\w])/;

afterEach(() => {
  cleanup();
  setPrivacyMode(false);
  localStorage.clear();
  vi.unstubAllGlobals();
});
beforeEach(() => {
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
});

function syntheticWorkspace(): Workspace {
  let value = createWorkspace('Synthetic privacy fixture', 'mainnet');
  value.wallets.definitions = [
    {
      id: WALLET_ID,
      name: 'Cold storage vault',
      key: PUBLIC_ZPUB,
      scriptType: 'p2wpkh',
      color: '#27c4a7',
      addresses: [
        ...deriveAddresses(PUBLIC_ZPUB, 'mainnet', 'p2wpkh', 0, 0, 2),
        ...deriveAddresses(PUBLIC_ZPUB, 'mainnet', 'p2wpkh', 1, 0, 1),
      ],
      scannedAt: '2026-10-01T10:00:00.000Z',
      scanComplete: true,
    },
  ];
  value.chainData.transactions = structuredClone(transactions);
  value.chainData.transactions[TX_FUNDING].vin = [{ txid: 'd'.repeat(64), vout: 0 }];
  value.chainData.transactions[TX_FUNDING].status = {
    kind: 'confirmed',
    blockHeight: 812345,
    blocktime: 1_700_000_000,
    confirmations: 101,
  };
  value.annotations.entities[`tx:${TX_FUNDING}`] = {
    label: 'Rent from Alice',
    note: 'Paid at the farmers market',
    icon: '',
    bookmarked: false,
  };
  value.annotations.tags = [
    {
      id: '60000000-0000-4000-8000-000000000001',
      name: 'Landlord payments',
      color: '#27c4a7',
      nodeIds: [`tx:${TX_FUNDING}`],
    },
  ];
  value = saveCounterparty(
    value,
    { id: '40000000-0000-4000-8000-000000000001', name: 'Alice Example' },
    {
      kind: 'wallet-transaction',
      walletId: WALLET_ID,
      transactionId: TX_FUNDING,
      direction: 'received',
      walletOutputIds: [`out:${TX_FUNDING}:0`],
    },
  );
  value = setAddressOwnership(value, [LOOSE_ADDRESS], 'confirmed');
  value.annotations.ownWallets = value.annotations.ownWallets?.map((decision) => ({
    ...decision,
    name: 'Paper backup',
  }));
  value.chainData.addressBalances = {
    [LOOSE_ADDRESS]: {
      network: 'mainnet',
      confirmedSats: 54_321,
      unconfirmedSats: 0,
      checkedAt: '2026-10-02T00:00:00.000Z',
    },
  };
  value.view.wallet = {
    [WALLET_ID]: {
      activeTab: 'transactions',
      tabs: { transactions: { selectedKey: `tx:${TX_FUNDING}` } },
    },
  };
  return value;
}

function WalletFixture() {
  const [workspace, setWorkspace] = useState(syntheticWorkspace);
  const noop = vi.fn();
  const props: WalletWorkbenchViewProps = {
    workspace,
    wallet: workspace.wallets.definitions[0],
    active: true,
    busy: false,
    canLoadChainData: false,
    onChange: setWorkspace,
    updateEvidence: (_id, update) => setWorkspace(update),
    onSelectWallet: noop,
    onAddWallet: noop,
    onRefresh: noop,
    onShowInGraph: noop,
    onIsolateInGraph: noop,
    onShowSelection: noop,
    onInspect: noop,
    walletUtxos: {
      loading: false,
      error: '',
      check: noop,
      utxos: {
        checkedAt: '2026-10-01T10:00:00.000Z',
        records: [
          {
            txid: TX_SPENDING,
            vout: 0,
            address: RECEIVE_ADDRESS,
            scripthash: workspace.wallets.definitions[0].addresses[0].scripthash,
            valueSats: 149_990_000,
            height: 812_346,
          },
        ],
        checkedAddresses: 3,
        totalAddresses: 3,
        failed: 0,
      },
    },
    onPresentationChange: (id, update) =>
      setWorkspace((current) => {
        const before = current.view.wallet?.[id] ?? {};
        const after = update(before);
        return before === after
          ? current
          : {
              ...current,
              view: { ...current.view, wallet: { ...current.view.wallet, [id]: after } },
            };
      }),
  };
  return (
    <>
      <YourWallets
        workspace={workspace}
        editable
        onSelectWallet={noop}
        onChange={setWorkspace}
        onShowAddress={noop}
      />
      <WalletReviewPanel {...props} wallet={props.wallet!} />
      <WalletDetailsDialog
        wallet={workspace.wallets.definitions[0]}
        network="mainnet"
        onClose={noop}
      />
    </>
  );
}

function revealed(html: string) {
  return [...NAMES, ...IDENTIFIERS, ...FRAGMENTS, ...HEIGHTS].filter((value) =>
    html.includes(value),
  );
}

it('hides wallet names, labels, identifiers, heights and amounts in the Wallet workbench', () => {
  setPrivacyMode(true);
  render(<WalletFixture />);
  // data-wallet-reference attributes route focus between records; they are neither displayed
  // nor exposed to assistive technology.
  const html = document.body.innerHTML.replace(/ data-wallet-reference="[^"]*"/g, '');
  expect(revealed(html)).toEqual([]);
  expect(html).not.toMatch(AMOUNT);
  // Structure stays readable: the selected transaction and its sections still render.
  expect(document.querySelector('[aria-label="Selected wallet item"]')).toBeTruthy();
  expect(document.querySelector('[aria-label="Transaction facts"]')).toBeTruthy();
});

it('shows the same values when privacy mode is off', () => {
  render(<WalletFixture />);
  const html = document.body.innerHTML;
  for (const value of [
    'Cold storage vault',
    'Rent from Alice',
    'Paid at the farmers market',
    'Landlord payments',
    'Alice Example',
    'Paper backup',
    short(TX_FUNDING),
    LOOSE_ADDRESS,
    '812345',
  ])
    expect(html).toContain(value);
  expect(html).toMatch(AMOUNT);
});
