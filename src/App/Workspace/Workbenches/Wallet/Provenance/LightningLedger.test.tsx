// @vitest-environment jsdom
import { createElement, useState, type ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../../../../Core/Bitcoin';
import type { Transaction } from '../../../../../Core/ChainData';
import { createWorkspace } from '../../../../../Core/Workspace/createWorkspace';
import { saveCounterparty } from '../../../../../Core/Workspace/Counterparties/counterparties';
import { assignOwnAccountTransaction } from '../../../../../Core/Workspace/Counterparties/ownAccounts';
import { importLightningEntries } from '../../../../../Core/Workspace/Lightning/ledger';
import type { ChainDataAcquisition } from '../../../../../Core/Workspace/Session/chainDataAcquisition';
import type { Wallet } from '../../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { TransactionFetchProvider } from '../../../TransactionFetchProvider';
import { LightningImportDialog } from './LightningImportDialog';
import { ProvenanceWorkbenchView } from './ProvenanceWorkbench';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const id = (n: number) => n.toString(16).padStart(64, '0');
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n;
  bytes[2] = 9;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const out = (n: number, address: number, btc: number): TxOutput => ({
  n,
  value: btc,
  scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(address))) },
});
const external = (n: number, btc: number): TxInput => ({
  txid: id(1000 + n),
  vout: 0,
  prevout: { value: btc, scriptPubKey: out(0, 200 + n, btc).scriptPubKey },
});
// Block times from 2023-11-15T22:13:20Z, one day apart.
const tx = (n: number, vin: TxInput[], vout: TxOutput[]): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: 800_000 + n, blocktime: 1_700_000_000 + n * 86_400 },
});
const SAVINGS: Wallet = {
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
const PHOENIX = '20000000-0000-4000-8000-000000000009';

/** An inflow, a swap into Phoenix (assigned as a deposit), and a swap out of Phoenix back into
 * the wallet that is not assigned yet. */
function fixture(): Workspace {
  let workspace = createWorkspace('Lightning view', 'mainnet');
  workspace.wallets.definitions = [SAVINGS];
  workspace.chainData.transactions = Object.fromEntries(
    [
      tx(1, [external(1, 1.1)], [out(0, 1, 1)]),
      tx(3, [{ txid: id(1), vout: 0 }], [out(0, 60, 0.5), out(1, 2, 0.4999)]),
      tx(4, [external(4, 0.21)], [out(0, 2, 0.2)]),
    ].map((transaction) => [transaction.txid, transaction]),
  );
  workspace = saveCounterparty(workspace, { id: PHOENIX, name: 'Phoenix' });
  workspace.counterparties!.definitions = [{ id: PHOENIX, rampKind: 'own-account' }];
  return assignOwnAccountTransaction(workspace, PHOENIX, id(3), 'sent');
}

const HEADER =
  'date,id,type,amount_msat,amount_fiat,fee_credit_msat,mining_fee_sat,mining_fee_fiat,service_fee_msat,service_fee_fiat,payment_hash,tx_id,confirmed_at,destination,description,payment_preimage';
const PHOENIX_CSV = [
  HEADER,
  `2023-11-17T23:00:00Z,i1,swap_in,50000000000,,0,0,,0,,,${id(3)},,,,`,
  `2023-11-18T01:00:00Z,r1,lightning_received,1000000000,,0,0,,0,,${'a1'.repeat(32)},,,,Refund,`,
  `2023-11-18T02:00:00Z,s1,lightning_sent,-2001000000,,0,0,,1000000,,${'b2'.repeat(32)},,,,,`,
  `2023-11-18T22:00:00Z,o1,swap_out,-20000000000,,0,0,,0,,,${id(4)},,,,`,
  `2023-11-19T08:00:00Z,x1,mystery_payment,1000,,0,0,,0,,,,,,,`,
].join('\n');

function upload(text: string, name: string) {
  fireEvent.change(screen.getByTestId('lightning-import-file'), {
    target: { files: [new File([text], name)] },
  });
}

/** The view with an undo stack, as the session keeps one per edit. */
function UndoHarness({ initial }: { initial: Workspace }) {
  const [history, setHistory] = useState([initial]);
  return createElement(
    'div',
    null,
    createElement(
      'button',
      { onClick: () => setHistory((current) => current.slice(0, -1)) },
      'Test undo',
    ),
    createElement(ProvenanceWorkbenchView, {
      workspace: history.at(-1)!,
      shown: true,
      active: true,
      busy: false,
      onChange: (update) => setHistory((current) => [...current, update(current.at(-1)!)]),
      onNotice: () => {},
      onOpenRecord: () => {},
      onAddWallet: () => {},
    }),
  );
}

const openAccounts = () =>
  fireEvent.click(
    within(screen.getByRole('navigation', { name: 'Provenance sections' })).getByRole('button', {
      name: /^Accounts and swaps/,
    }),
  );
const card = () => screen.getByRole('listitem', { name: 'Phoenix' });
const balance = () => within(card()).getByText('Balance').nextSibling?.textContent;
const undo = () => fireEvent.click(screen.getByRole('button', { name: 'Test undo' }));

describe('Lightning history in a black box', () => {
  it('imports a Phoenix file into the box balance, lists unread rows, and undoes', async () => {
    render(createElement(UndoHarness, { initial: fixture() }));
    openAccounts();
    expect(balance()).toMatch(/^0\.50\s000\s000/);
    fireEvent.click(within(card()).getByRole('button', { name: 'Import Lightning history' }));
    const dialog = screen.getByRole('dialog', { name: 'Import Lightning history' });
    upload(PHOENIX_CSV, 'phoenix.csv');
    expect((await within(dialog).findByText(/^4 new entries/)).textContent).toMatch(
      /1 row not read$/,
    );
    const unread = within(dialog)
      .getByText(/^Rows not read/)
      .closest('details')!;
    expect(within(unread).getByText('Row 6')).toBeDefined();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 4' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    // 0.5 deposited, +0.01 received, -0.02001 paid, -0.2 swapped out inside the account.
    expect(balance()).toMatch(/^0\.28\s999\s000/);
    expect(within(card()).getByRole('button', { name: 'Lightning history (4)' })).toBeDefined();
    // The deposit list still holds only what crossed the chain.
    expect(
      within(card()).getByRole('button', { name: 'Deposits and withdrawals (1)' }),
    ).toBeDefined();

    // The same file again adds nothing.
    fireEvent.click(within(card()).getByRole('button', { name: 'Import Lightning history' }));
    upload(PHOENIX_CSV, 'phoenix.csv');
    const again = screen.getByRole('dialog', { name: 'Import Lightning history' });
    expect((await within(again).findByText(/^0 new entries/)).textContent).toMatch(
      /4 already imported/,
    );
    expect(
      (within(again).getByRole('button', { name: /^Import 0/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(within(again).getByRole('button', { name: 'Cancel' }));

    undo();
    expect(balance()).toMatch(/^0\.50\s000\s000/);
    expect(within(card()).getByRole('button', { name: 'Lightning history (0)' })).toBeDefined();
  });

  it('says that a Core Lightning income CSV has no channel opens or closes', async () => {
    render(createElement(UndoHarness, { initial: fixture() }));
    openAccounts();
    fireEvent.click(within(card()).getByRole('button', { name: 'Import Lightning history' }));
    const dialog = screen.getByRole('dialog', { name: 'Import Lightning history' });
    upload(PHOENIX_CSV, 'phoenix.csv');
    await within(dialog).findByText(/^4 new entries/);
    const notice = /has no channel opens or closes/;
    expect(within(dialog).queryByText(notice)).toBeNull();
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Format' }), {
      target: { value: 'cln-bkpr' },
    });
    expect(within(dialog).getByText(notice)).toBeDefined();
  });

  it('offers the swap out the history names as a withdrawal, applied only when accepted', async () => {
    render(createElement(UndoHarness, { initial: fixture() }));
    openAccounts();
    fireEvent.click(within(card()).getByRole('button', { name: 'Import Lightning history' }));
    upload(PHOENIX_CSV, 'phoenix.csv');
    const dialog = screen.getByRole('dialog', { name: 'Import Lightning history' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Import 4' }));
    // The swap in is the assigned deposit already; only the swap out is suggested.
    const accept = within(card()).getAllByRole('button', { name: /as a withdrawal from Phoenix$/ });
    expect(accept).toHaveLength(1);
    expect(within(card()).queryByRole('button', { name: /as a deposit into Phoenix$/ })).toBeNull();
    fireEvent.click(accept[0]);
    expect(
      within(card()).getByRole('button', { name: 'Deposits and withdrawals (2)' }),
    ).toBeDefined();
    // The withdrawal replaces the swap out inside: the balance stays.
    expect(balance()).toMatch(/^0\.28\s999\s000/);
    expect(
      within(card()).queryByRole('button', { name: /as a withdrawal from Phoenix$/ }),
    ).toBeNull();
    undo();
    expect(
      within(card()).getByRole('button', { name: 'Deposits and withdrawals (1)' }),
    ).toBeDefined();
    expect(
      within(card()).getAllByRole('button', { name: /as a withdrawal from Phoenix$/ }),
    ).toHaveLength(1);
  });

  it('removes the history from the account and restores it on undo', async () => {
    render(createElement(UndoHarness, { initial: fixture() }));
    openAccounts();
    fireEvent.click(within(card()).getByRole('button', { name: 'Import Lightning history' }));
    upload(PHOENIX_CSV, 'phoenix.csv');
    const dialog = screen.getByRole('dialog', { name: 'Import Lightning history' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Import 4' }));
    fireEvent.click(within(card()).getByRole('button', { name: 'Lightning history (4)' }));
    const history = within(card()).getByRole('list', { name: 'Lightning history of Phoenix' });
    // Newest first.
    expect(within(history).getAllByRole('listitem')[0].textContent).toMatch(/^2023-11-18Swap out/);
    fireEvent.click(within(card()).getByRole('button', { name: 'Remove Lightning history' }));
    expect(within(card()).getByRole('button', { name: 'Lightning history (0)' })).toBeDefined();
    expect(balance()).toMatch(/^0\.50\s000\s000/);
    undo();
    expect(within(card()).getByRole('button', { name: 'Lightning history (4)' })).toBeDefined();
    expect(balance()).toMatch(/^0\.28\s999\s000/);
  });
});

describe('Lightning suggestions for one transaction', () => {
  it('drops the other direction once a suggestion for the transaction is accepted', () => {
    // A channel funded from the wallet with change, and an amount pushed at opening: the history
    // names the funding transaction as a channel open and as a payment.
    let workspace = fixture();
    workspace.counterparties!.links = [];
    workspace = importLightningEntries(workspace, PHOENIX, [
      {
        id: 'open',
        time: '2023-11-17T23:00:00Z',
        msat: 50_000_000_000,
        feeMsat: 0,
        kind: 'channel-open',
        txid: id(3),
      },
      {
        id: 'push',
        time: '2023-11-17T23:00:00Z',
        msat: -1_000_000_000,
        feeMsat: 0,
        kind: 'payment',
        txid: id(3),
      },
    ]).workspace;
    render(createElement(UndoHarness, { initial: workspace }));
    openAccounts();
    const deposit = within(card()).getByRole('button', { name: /as a deposit into Phoenix$/ });
    fireEvent.click(deposit);
    expect(
      within(card()).queryByRole('button', {
        name: /as a (deposit into|withdrawal from) Phoenix$/,
      }),
    ).toBeNull();
    expect(
      within(card()).getByRole('button', { name: 'Deposits and withdrawals (1)' }),
    ).toBeDefined();
  });
});

describe('Lightning import of LND channels', () => {
  const FUNDING = 'c1'.repeat(32);
  const CLOSING = 'c2'.repeat(32);
  const CLOSED = JSON.stringify({
    channels: [
      {
        channel_point: `${FUNDING}:0`,
        closing_tx_hash: CLOSING,
        capacity: '1000000',
        settled_balance: '600000',
        close_type: 'COOPERATIVE_CLOSE',
        open_initiator: 'INITIATOR_LOCAL',
      },
    ],
  });

  it('looks up the block times of channel transactions that are not loaded', async () => {
    const times: Record<string, number> = { [FUNDING]: 1_700_000_000, [CLOSING]: 1_700_864_000 };
    const transaction = vi.fn(async (txid: string): Promise<Transaction> => ({
      txid,
      vin: [],
      vout: [],
      status: { kind: 'confirmed', blockHeight: 800_000, blocktime: times[txid] },
    }));
    const acquisition = {
      network: 'mainnet',
      read: { transaction },
    } as unknown as ChainDataAcquisition;
    const onConfirm = vi.fn();
    render(
      createElement(
        TransactionFetchProvider,
        { acquisition } as ComponentProps<typeof TransactionFetchProvider>,
        createElement(LightningImportDialog, {
          workspace: createWorkspace('LND', 'mainnet'),
          existing: [],
          onConfirm,
          onClose: () => {},
        }),
      ),
    );
    upload(CLOSED, 'closedchannels.json');
    expect((await screen.findByText(/^0 new entries/)).textContent).toMatch(/1 row not read/);
    expect(screen.getByText(/2 channel entries need the date/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Look up dates' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2' }));
    expect(transaction.mock.calls.map(([txid]) => txid).sort()).toEqual([FUNDING, CLOSING].sort());
    expect(
      onConfirm.mock.calls[0][0].map((entry: { kind: string; time: string }) => [
        entry.kind,
        entry.time,
      ]),
    ).toEqual([
      ['channel-open', '2023-11-14T22:13:20.000Z'],
      ['channel-close', '2023-11-24T22:13:20.000Z'],
    ]);
  });
});
