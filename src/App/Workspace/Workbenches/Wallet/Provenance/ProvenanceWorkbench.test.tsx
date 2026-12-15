// @vitest-environment jsdom
import { createElement, useState, type ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../../../../Core/Bitcoin';
import type { Transaction } from '../../../../../Core/ChainData';
import { formatBitcoinAmount, short } from '../../../../../Core/Formatting';
import { createWorkspace } from '../../../../../Core/Workspace/createWorkspace';
import { setProvenanceClass } from '../../../../../Core/Workspace/Provenance/provenanceTags';
import { saveCounterparty } from '../../../../../Core/Workspace/Counterparties/counterparties';
import type { Wallet } from '../../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { ProvenanceWorkbenchView } from './ProvenanceWorkbench';
import { TransactionFiatFields } from '../../../../Controls/Metadata/FiatFields';
import {
  setTransactionFiat,
  transactionFiatRecords,
} from '../../../../../Core/Workspace/Trades/transactionTrade';

const downloads = vi.hoisted(() => ({ calls: [] as [string, string, string?][] }));
vi.mock('../../../../../Core/Browser/download', () => ({
  download: (...args: [string, string, string?]) => downloads.calls.push(args),
}));

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  downloads.calls = [];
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
const tx = (n: number, vin: TxInput[], vout: TxOutput[]): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: 800_000 + n, blocktime: 1_700_000_000 + n * 86_400 },
});
const wallet = (n: number, name: string, addresses: number[]): Wallet => ({
  id: `10000000-0000-4000-8000-00000000000${n}`,
  name,
  key: '',
  color: '#336699',
  scriptType: 'p2wpkh',
  addresses: addresses.map((address, index) => ({
    address: addressOf(address),
    scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
});
const SAVINGS = wallet(1, 'Savings', [1, 2]);
const COLD = wallet(2, 'Cold', [3]);

/** Two inflows (one per wallet), then a spend of both that pays an outsider plus change. */
function fixture(): Workspace {
  const workspace = createWorkspace('Provenance view', 'mainnet');
  workspace.wallets.definitions = [SAVINGS, COLD];
  workspace.chainData.transactions = Object.fromEntries(
    [
      tx(1, [external(1, 1.1)], [out(0, 1, 1)]),
      tx(2, [external(2, 0.6)], [out(0, 3, 0.5)]),
      tx(
        3,
        [
          { txid: id(1), vout: 0 },
          { txid: id(2), vout: 0 },
        ],
        [out(0, 2, 0.9), out(1, 60, 0.59)],
      ),
    ].map((transaction) => [transaction.txid, transaction]),
  );
  return workspace;
}

const colors = { kyc: '#5d83d4', noKyc: '#a4c977' };
function classified(workspace = fixture()) {
  return setProvenanceClass(
    setProvenanceClass(workspace, [`tx:${id(1)}`], 'kyc', colors),
    [`tx:${id(2)}`],
    'noKyc',
    colors,
  );
}

type Props = Partial<ComponentProps<typeof ProvenanceWorkbenchView>> & { initial?: Workspace };
function Harness({ initial = fixture(), ...props }: Props) {
  const [workspace, setWorkspace] = useState(initial);
  return createElement(ProvenanceWorkbenchView, {
    workspace,
    shown: true,
    active: true,
    busy: false,
    onChange: (update) => setWorkspace((current) => update(current)),
    onNotice: () => {},
    onOpenRecord: () => {},
    onAddWallet: () => {},
    ...props,
  });
}
const section = (name: string) =>
  fireEvent.click(
    within(screen.getByRole('navigation', { name: 'Provenance sections' })).getByRole('button', {
      name: new RegExp(`^${name.replace(/[+]/g, '\\+')}`),
    }),
  );
const rows = () => screen.queryAllByRole('listitem').map((item) => item.getAttribute('aria-label'));
const openTradeDetails = (row: HTMLElement) =>
  fireEvent.click(within(row).getByRole('button', { name: /^(Add|Edit) trade details/ }));

describe('Provenance inflows', () => {
  it('opens on the overview, followed by the worklists', () => {
    render(createElement(Harness));
    const tabs = within(
      screen.getByRole('navigation', { name: 'Provenance sections' }),
    ).getAllByRole('button');
    expect(tabs[0].getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('region', { name: 'Overview' })).toBeDefined();
    expect(tabs[1].textContent).toMatch(/^Inflows to label/);
    expect(tabs[2].textContent).toMatch(/^Outflows to label/);
  });

  it('lists every unlabelled inflow across wallets and removes it once labelled', () => {
    render(createElement(Harness));
    section('Inflows to label');
    expect(rows()).toEqual([
      `inflow ${id(1).slice(0, 8)}...${id(1).slice(-8)}`,
      `inflow ${id(2).slice(0, 8)}...${id(2).slice(-8)}`,
    ]);
    expect(screen.getByText(/0 of 2 labelled/)).toBeDefined();

    const first = screen.getAllByRole('listitem')[0];
    fireEvent.click(within(first).getByRole('button', { name: 'KYC' }));
    expect(within(first).getByRole('button', { name: 'KYC' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(within(first).getByRole('button', { name: /^Edit senders/ }));
    const dialog = screen.getByRole('dialog', { name: 'Senders' });
    const search = within(dialog).getByRole('searchbox', { name: 'Search counterparties' });
    fireEvent.change(search, { target: { value: 'Coinbase' } });
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(rows()).toHaveLength(1);
    expect(screen.getByText(/1 of 2 labelled/)).toBeDefined();
  });

  it('classifies the focused row from the keyboard and moves on to the next row', () => {
    render(createElement(Harness));
    section('Inflows to label');
    const [first, second] = screen.getAllByRole('listitem');
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: '2' });
    expect(within(second).getByRole('button', { name: 'noKYC' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('switches to newest first', () => {
    render(createElement(Harness));
    section('Inflows to label');
    fireEvent.click(screen.getByRole('button', { name: 'Oldest first' }));
    expect(rows()[0]).toContain(id(2).slice(-8));
  });

  it('shows an empty state when every inflow is labelled', () => {
    let workspace = classified();
    for (const [n, walletId, party] of [
      [1, SAVINGS.id, 'Coinbase'],
      [2, COLD.id, 'Joe'],
    ] as const)
      workspace = saveCounterparty(
        workspace,
        { id: `20000000-0000-4000-8000-00000000000${n}`, name: party },
        {
          kind: 'wallet-transaction',
          walletId,
          transactionId: id(n),
          direction: 'received',
          walletOutputIds: [`out:${id(n)}:0`],
        },
      );
    render(createElement(Harness, { initial: workspace }));
    section('Inflows to label');
    expect(rows()).toEqual([]);
    expect(screen.getByText(/2 of 2 labelled/)).toBeDefined();
  });
});

describe('Provenance outflows', () => {
  it('assigns a recipient and shows the inherited funding sources', () => {
    render(createElement(Harness, { initial: classified() }));
    section('Outflows to label');
    const [row] = screen.getAllByRole('listitem');
    expect(within(row).getByText(/Unlabelled inflow/)).toBeDefined();
    fireEvent.click(within(row).getByRole('button', { name: /^Edit recipients/ }));
    const dialog = screen.getByRole('dialog', { name: 'Recipients' });
    const search = within(dialog).getByRole('searchbox', { name: 'Search counterparties' });
    fireEvent.change(search, { target: { value: 'Joe' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(rows()).toEqual([]);
    expect(screen.getByText('Every outflow has a recipient.')).toBeDefined();
  });
});

describe('Provenance overview', () => {
  it('totals current coins by class and wallet and opens the matching sections', () => {
    render(createElement(Harness, { initial: classified() }));
    const overview = screen.getByRole('region', { name: 'Overview' });
    // The only current coin is the 0.9 BTC change of the KYC + noKYC consolidation.
    const classes = within(overview).getByRole('list', { name: 'Coins by class' });
    const mixed = within(classes).getByRole('button', { name: /^Mixed/ });
    expect(mixed.textContent).toContain('100%');
    expect(
      (within(classes).getByRole('button', { name: /^KYC/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    const savings = within(overview).getByRole('row', { name: /Savings/ });
    expect(savings.textContent).toMatch(/0\.90/);
    expect(within(overview).getByRole('row', { name: /Cold/ }).textContent).toMatch(
      /No current coins/,
    );

    fireEvent.click(mixed);
    const status = screen.getByRole('group', { name: 'Coin status' });
    expect(
      within(status)
        .getByRole('button', { name: /^Mixed/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(rows()).toEqual([expect.stringMatching(/^coin /)]);

    section('Overview');
    fireEvent.click(screen.getByRole('button', { name: 'Show coins in Savings' }));
    expect((screen.getByRole('combobox', { name: 'Wallet' }) as HTMLSelectElement).value).toBe(
      SAVINGS.id,
    );

    section('Overview');
    const steps = screen.getByRole('list', { name: 'Next steps' });
    fireEvent.click(within(steps).getByRole('button', { name: /recipient/ }));
    expect(screen.getByRole('region', { name: 'Outflows to label' })).toBeDefined();
  });
});

describe('Provenance coins, mixing and sources', () => {
  it('totals coins by status and filters by status and wallet', () => {
    render(createElement(Harness, { initial: classified() }));
    section('Coins');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    const status = screen.getByRole('group', { name: 'Coin status' });
    expect(within(status).getByRole('button', { name: /^Mixed/ }).textContent).toContain('1');
    fireEvent.click(within(status).getByRole('button', { name: /^KYC/ }));
    expect(screen.getByText('No coins match these filters.')).toBeDefined();
    fireEvent.click(within(status).getByRole('button', { name: /^Mixed/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(screen.getByRole('combobox', { name: 'Wallet' }), {
      target: { value: COLD.id },
    });
    expect(screen.getByText('No coins match these filters.')).toBeDefined();
  });

  it('lists a mixing event and hands it to Graph', () => {
    const onOpenRecord = vi.fn();
    render(createElement(Harness, { initial: classified(), onOpenRecord }));
    section('KYC + noKYC combined');
    const [event] = screen.getAllByRole('listitem');
    fireEvent.click(within(event).getByRole('button', { name: /on graph$/ }));
    expect(onOpenRecord).toHaveBeenCalledWith([`tx:${id(3)}`], 'show');
    fireEvent.click(within(event).getByRole('button', { name: /^Inspect/ }));
    expect(onOpenRecord).toHaveBeenLastCalledWith([`tx:${id(3)}`], 'inspect');
  });

  it('shows no mixing for unclassified coins', () => {
    render(createElement(Harness));
    section('KYC + noKYC combined');
    expect(screen.getByText('No transaction combines KYC and noKYC coins.')).toBeDefined();
  });

  it('shows what each source still holds', () => {
    render(createElement(Harness, { initial: classified() }));
    section('Sources');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getAllByText(/held in 1 coin/)).toHaveLength(2);
  });
});

describe('Provenance export and empty workspace', () => {
  it('downloads inherited output labels without changing the workspace', () => {
    const onChange = vi.fn();
    const onNotice = vi.fn();
    render(createElement(Harness, { initial: classified(), onChange, onNotice }));
    fireEvent.click(screen.getByRole('button', { name: /Export inherited labels/ }));
    // The dialog warns before anything is written.
    expect(downloads.calls).toEqual([]);
    const dialog = screen.getByRole('dialog', { name: /Export inherited labels/ });
    fireEvent.click(within(dialog).getByRole('button', { name: /Download/ }));
    const [[name, content]] = downloads.calls;
    expect(name).toBe('inherited-labels.jsonl');
    expect(content.split('\n').map((line) => JSON.parse(line))).toContainEqual({
      type: 'output',
      ref: `${id(3)}:0`,
      label: expect.stringMatching(/^\[MIXED\] /),
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledWith(expect.stringMatching(/unencrypted/));
  });

  it('offers to add a wallet when there is none', () => {
    const onAddWallet = vi.fn();
    render(createElement(Harness, { initial: createWorkspace('Empty', 'mainnet'), onAddWallet }));
    fireEvent.click(screen.getByRole('button', { name: 'Add wallet' }));
    expect(onAddWallet).toHaveBeenCalled();
  });
});

describe('Provenance multi-wallet inflows', () => {
  it('offers one sender picker per receiving wallet', () => {
    const workspace = fixture();
    workspace.chainData.transactions[id(4)] = tx(
      4,
      [external(4, 2)],
      [out(0, 1, 0.7), out(1, 3, 1.2)],
    );
    render(createElement(Harness, { initial: workspace }));
    section('Inflows to label');
    const row = screen
      .getAllByRole('listitem')
      .find((item) => item.getAttribute('aria-label')?.endsWith(id(4).slice(-8)))!;
    expect(
      within(row)
        .getAllByRole('button', { name: /^Edit senders/ })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([expect.stringMatching(/in Savings$/), expect.stringMatching(/in Cold$/)]);
  });
});

describe('Provenance fiat values', () => {
  it('records EUR paid and premium on an inflow row with the derived price', () => {
    render(createElement(Harness));
    section('Inflows to label');
    const [row] = screen.getAllByRole('listitem');
    openTradeDetails(row);
    const paid = within(row).getByRole('textbox', { name: 'EUR paid' });
    fireEvent.focus(paid);
    fireEvent.change(paid, { target: { value: '45000,5' } });
    fireEvent.keyDown(paid, { key: 'Enter' });
    expect((paid as HTMLInputElement).value).toBe('45000.5');
    // 1 BTC received, so the price equals the amount.
    expect(within(row).getByText(/45,001|45.001/)).toBeDefined();
    const premium = within(row).getByRole('textbox', { name: 'Premium %' });
    fireEvent.focus(premium);
    fireEvent.change(premium, { target: { value: 'lots' } });
    fireEvent.blur(premium);
    expect(within(row).getByRole('alert').textContent).toMatch(/percentage/);
    fireEvent.focus(premium);
    fireEvent.change(premium, { target: { value: '6' } });
    fireEvent.blur(premium);
    expect(within(row).queryByRole('alert')).toBeNull();
    expect((premium as HTMLInputElement).value).toBe('6');
    // Closed again, the row summarizes what was recorded.
    fireEvent.click(within(row).getByRole('button', { name: 'Done' }));
    expect(within(row).queryByRole('textbox', { name: 'EUR paid' })).toBeNull();
    expect(within(row).getByText(/45[,.]000[.,]50.*6% premium/)).toBeDefined();
    openTradeDetails(row);
    expect((within(row).getByRole('textbox', { name: 'EUR paid' }) as HTMLInputElement).value).toBe(
      '45000.5',
    );
  });

  it('records EUR received on an outflow row against the external output value', () => {
    render(createElement(Harness, { initial: classified() }));
    section('Outflows to label');
    const [row] = screen.getAllByRole('listitem');
    openTradeDetails(row);
    const received = within(row).getByRole('textbox', { name: 'EUR received' });
    fireEvent.focus(received);
    fireEvent.change(received, { target: { value: '590' } });
    fireEvent.blur(received);
    // 0.59 BTC paid out for 590 EUR is 1,000 EUR per BTC.
    expect(within(row).getByText(/1,000|1\.000/)).toBeDefined();
  });

  it('sums recorded EUR paid per source', () => {
    let workspace = classified();
    workspace = setTransactionFiat(workspace, id(1), { amount: 100.25 });
    render(createElement(Harness, { initial: workspace }));
    section('Sources');
    expect(screen.getAllByText(/in 1 recorded inflow/)).toHaveLength(1);
    expect(screen.getByText(/100[.,]25/)).toBeDefined();
  });
});

describe('Transaction fiat fields in record details', () => {
  it('appear for a purchase, not for a move between wallets', () => {
    const workspace = fixture();
    workspace.chainData.transactions[id(5)] = tx(5, [{ txid: id(3), vout: 0 }], [out(0, 3, 0.89)]);
    const onChange = vi.fn();
    const { rerender } = render(
      createElement(TransactionFiatFields, { workspace, txid: id(1), onChange }),
    );
    const paid = screen.getByRole('textbox', { name: 'EUR paid' });
    fireEvent.focus(paid);
    fireEvent.change(paid, { target: { value: '12.5' } });
    fireEvent.blur(paid);
    const [update] = onChange.mock.calls[0];
    expect(transactionFiatRecords(update(workspace))).toEqual({
      [`tx:${id(1)}`]: { currency: 'EUR', amount: 12.5 },
    });
    rerender(createElement(TransactionFiatFields, { workspace, txid: id(3), onChange }));
    expect(screen.getByRole('textbox', { name: 'EUR received' })).toBeDefined();
    rerender(createElement(TransactionFiatFields, { workspace, txid: id(5), onChange }));
    expect(screen.queryByRole('group', { name: 'Fiat value' })).toBeNull();
  });
});

describe('Possible own wallets', () => {
  /** Savings pays an outside address, which forwards everything to Cold. */
  function viaUnknownWallet() {
    const workspace = fixture();
    for (const transaction of [
      tx(7, [{ txid: id(3), vout: 0 }], [out(0, 70, 0.41234567), out(1, 1, 0.48)]),
      tx(8, [{ txid: id(7), vout: 0 }], [out(0, 3, 0.41224567)]),
    ])
      workspace.chainData.transactions[transaction.txid] = transaction;
    return workspace;
  }
  const rowOf = (n: number) =>
    screen
      .queryAllByRole('listitem')
      .find((item) => item.getAttribute('aria-label')?.endsWith(id(n).slice(-8)));

  it('confirms a suggestion, which turns the transfer internal', () => {
    render(createElement(Harness, { initial: viaUnknownWallet() }));
    section('Outflows to label');
    expect(rowOf(7)).toBeDefined();
    section('Possible own wallets');
    const [suggestion] = screen.getAllByRole('listitem');
    fireEvent.click(within(suggestion).getByRole('button', { name: /^Why/ }));
    expect(within(suggestion).getByRole('list', { name: /^Reasons for/ })).toBeDefined();
    fireEvent.change(within(suggestion).getByRole('textbox', { name: /^Name for/ }), {
      target: { value: 'Old phone' },
    });
    fireEvent.click(within(suggestion).getByRole('button', { name: 'This is mine' }));
    const decided = screen.getByRole('region', { name: 'Decided own wallets' });
    expect(within(decided).getByRole('listitem', { name: 'Old phone' })).toBeDefined();
    section('Outflows to label');
    expect(rowOf(7)).toBeUndefined();
    section('Inflows to label');
    expect(rowOf(8)).toBeUndefined();
  });

  it('confirms from the hint on an explained inflow row', () => {
    render(createElement(Harness, { initial: viaUnknownWallet() }));
    section('Inflows to label');
    const row = rowOf(8)!;
    fireEvent.click(within(row).getByRole('button', { name: /^This is mine/ }));
    expect(rowOf(8)).toBeUndefined();
  });

  it('stops offering a payment for linking once its address is confirmed as own', () => {
    const workspace = viaUnknownWallet();
    // An inflow an hour after the payment to the outside address, 0.5% smaller.
    const swapIn = tx(11, [external(11, 0.5)], [out(0, 2, 0.41028394)]);
    workspace.chainData.transactions[swapIn.txid] = {
      ...swapIn,
      status: {
        kind: 'confirmed',
        blockHeight: 800_013,
        blocktime: 1_700_000_000 + 7 * 86_400 + 3600,
      },
    };
    render(createElement(Harness, { initial: workspace }));
    section('Inflows to label');
    const openPicker = () =>
      fireEvent.click(within(rowOf(11)!).getByRole('button', { name: /to an outflow$/ }));
    openPicker();
    const dialog = screen.getByRole('dialog', { name: 'Link to outflow' });
    const candidates = within(dialog).getAllByRole('checkbox');
    expect(candidates).toHaveLength(1);
    expect(candidates[0].getAttribute('aria-label')).toContain(id(7).slice(-8));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    section('Possible own wallets');
    fireEvent.click(
      within(screen.getAllByRole('listitem')[0]).getByRole('button', { name: 'This is mine' }),
    );
    section('Inflows to label');
    openPicker();
    expect(
      within(screen.getByRole('dialog', { name: 'Link to outflow' })).queryAllByRole('checkbox'),
    ).toEqual([]);
    expect(screen.getByText(/^No outflow in the 48 hours/)).toBeDefined();
  });

  it('keeps a rejected suggestion hidden until the decision is undone', () => {
    render(createElement(Harness, { initial: viaUnknownWallet() }));
    section('Possible own wallets');
    const [suggestion] = screen.getAllByRole('listitem');
    fireEvent.click(within(suggestion).getByRole('button', { name: 'Reject' }));
    const decided = screen.getByRole('region', { name: 'Decided own wallets' });
    expect(within(decided).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryAllByRole('listitem', { name: /^possible own wallet/ })).toEqual([]);
    section('Inflows to label');
    expect(within(rowOf(8)!).queryByRole('button', { name: /^This is mine/ })).toBeNull();
    section('Possible own wallets');
    fireEvent.click(screen.getByRole('button', { name: /^Undo decision/ }));
    expect(screen.getAllByRole('listitem', { name: /^possible own wallet/ })).toHaveLength(1);
  });
});

describe('Provenance counterparty templates', () => {
  it('creates a KYC exchange from a template, which labels and classifies the inflow', () => {
    render(createElement(Harness));
    section('Inflows to label');
    const first = screen.getAllByRole('listitem')[0];
    fireEvent.click(within(first).getByRole('button', { name: /^Edit senders/ }));
    const dialog = screen.getByRole('dialog', { name: 'Senders' });
    const templates = within(dialog).getByRole('group', { name: 'Templates' });
    fireEvent.click(within(templates).getByRole('button', { name: /^Create Kraken/ }));
    // Sender and KYC class arrive together, so the inflow is fully labelled.
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain(id(2).slice(-8));
  });

  it('creates a swap service from a template, which names the sender but leaves the class open', () => {
    render(createElement(Harness));
    section('Inflows to label');
    const first = screen.getAllByRole('listitem')[0];
    fireEvent.click(within(first).getByRole('button', { name: /^Edit senders/ }));
    const dialog = screen.getByRole('dialog', { name: 'Senders' });
    const templates = within(dialog).getByRole('group', { name: 'Templates' });
    fireEvent.click(within(templates).getByRole('button', { name: /^Create Boltz/ }));
    // Still listed: a swap service is neither KYC nor noKYC, so the inflow needs a class.
    expect(rows()).toHaveLength(2);
    expect(within(screen.getAllByRole('listitem')[0]).getByText(/Boltz/)).toBeDefined();
  });

  it('offers matching templates while typing and none whose name already exists', () => {
    render(createElement(Harness));
    section('Inflows to label');
    const first = screen.getAllByRole('listitem')[0];
    fireEvent.click(within(first).getByRole('button', { name: /^Edit senders/ }));
    const dialog = screen.getByRole('dialog', { name: 'Senders' });
    const search = within(dialog).getByRole('searchbox', { name: 'Search counterparties' });
    fireEvent.change(search, { target: { value: 'robo' } });
    const templates = within(dialog).getByRole('group', { name: 'Templates' });
    expect(within(templates).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(within(templates).getByRole('button', { name: /RoboSats/ }));
    fireEvent.click(
      within(screen.getAllByRole('listitem')[0]).getByRole('button', { name: /^Edit senders/ }),
    );
    fireEvent.change(
      within(screen.getByRole('dialog', { name: 'Senders' })).getByRole('searchbox'),
      { target: { value: 'robo' } },
    );
    expect(
      within(screen.getByRole('dialog', { name: 'Senders' })).queryByRole('group', {
        name: 'Templates',
      }),
    ).toBeNull();
  });
});

describe('Provenance trade details', () => {
  it('records a fee on a purchase and shows the price including it', () => {
    render(createElement(Harness));
    section('Inflows to label');
    const [row] = screen.getAllByRole('listitem');
    openTradeDetails(row);
    const paid = within(row).getByRole('textbox', { name: 'EUR paid' });
    fireEvent.focus(paid);
    fireEvent.change(paid, { target: { value: '50000' } });
    fireEvent.blur(paid);
    fireEvent.click(within(row).getByRole('button', { name: /^Trade details/ }));
    const fee = within(row).getByRole('textbox', { name: 'Fee' });
    fireEvent.focus(fee);
    fireEvent.change(fee, { target: { value: '250' } });
    fireEvent.blur(fee);
    // 1 BTC bought for 50,000 EUR plus a 250 EUR fee.
    expect(within(row).getByText(/incl\. fee .*50[,.]250/)).toBeDefined();
    fireEvent.change(within(row).getByRole('combobox', { name: 'Payment method' }), {
      target: { value: 'sepa' },
    });
    fireEvent.change(within(row).getByLabelText('Trade date'), {
      target: { value: '2024-03-15' },
    });
    expect(within(row).getByRole('button', { name: /^Trade details \(3\)/ })).toBeDefined();
  });

  it('records a sale with premium and fee and derives market and net prices the same way', () => {
    render(createElement(Harness, { initial: classified() }));
    section('Outflows to label');
    const [row] = screen.getAllByRole('listitem');
    openTradeDetails(row);
    const received = within(row).getByRole('textbox', { name: 'EUR received' });
    fireEvent.focus(received);
    fireEvent.change(received, { target: { value: '590' } });
    fireEvent.blur(received);
    const premium = within(row).getByRole('textbox', { name: 'Premium %' });
    fireEvent.focus(premium);
    fireEvent.change(premium, { target: { value: '25' } });
    fireEvent.blur(premium);
    fireEvent.click(within(row).getByRole('button', { name: /^Trade details/ }));
    const fee = within(row).getByRole('textbox', { name: 'Fee' });
    fireEvent.focus(fee);
    fireEvent.change(fee, { target: { value: '59' } });
    fireEvent.blur(fee);
    // 0.59 BTC sold for 590 EUR: 1,000 EUR/BTC, 900 after the fee, 800 at market.
    expect(within(row).getByText(/incl\. fee .*900/)).toBeDefined();
    expect(within(row).getByText(/market .*800/)).toBeDefined();
  });

  it('keeps only the name and local fingerprint of an evidence file', async () => {
    render(createElement(Harness));
    section('Inflows to label');
    const [row] = screen.getAllByRole('listitem');
    openTradeDetails(row);
    fireEvent.click(within(row).getByRole('button', { name: /^Trade details/ }));
    const file = new File(['abc'], 'kraken-trade.pdf', { type: 'application/pdf' });
    fireEvent.change(within(row).getByLabelText('Add evidence file'), {
      target: { files: [file] },
    });
    const evidence = await within(row).findByText('kraken-trade.pdf');
    expect(evidence).toBeDefined();
    expect(within(row).getByTitle(/^SHA-256 ba7816bf8f01cfea/)).toBeDefined();
    fireEvent.click(within(row).getByRole('button', { name: 'Remove kraken-trade.pdf' }));
    expect(within(row).queryByText('kraken-trade.pdf')).toBeNull();
  });

  it('refuses an evidence file over the size limit without reading it', async () => {
    render(createElement(Harness));
    section('Inflows to label');
    const [row] = screen.getAllByRole('listitem');
    openTradeDetails(row);
    fireEvent.click(within(row).getByRole('button', { name: /^Trade details/ }));
    const file = new File(['abc'], 'statement-archive.zip');
    Object.defineProperty(file, 'size', { value: 4_000_000_000 });
    const read = vi.spyOn(file, 'arrayBuffer');
    const slice = vi.spyOn(file, 'slice');
    fireEvent.change(within(row).getByLabelText('Add evidence file'), {
      target: { files: [file] },
    });
    expect((await within(row).findByRole('alert')).textContent).toBe(
      'Could not add the evidence file: The file is larger than 1 GB.',
    );
    expect(read).not.toHaveBeenCalled();
    expect(slice).not.toHaveBeenCalled();
    expect(within(row).queryByText('statement-archive.zip')).toBeNull();
  });
});

/** The outflow in `fixture()` pays 0.59 BTC out; a day later 0.58705 BTC (0.5% less) returns. */
function swapFixture() {
  const workspace = classified();
  workspace.chainData.transactions[id(4)] = tx(4, [external(4, 0.6)], [out(0, 1, 0.58705)]);
  // Far outside the 48 hour window: never offered.
  workspace.chainData.transactions[id(9)] = tx(9, [external(9, 0.6)], [out(0, 3, 0.587)]);
  return workspace;
}

describe('Provenance links to outflows', () => {
  function bisqWorkspace() {
    const party = '30000000-0000-4000-8000-000000000001';
    const workspace = saveCounterparty(classified(), { id: party, name: 'Bisq' });
    workspace.chainData.transactions[id(3)] = tx(
      3,
      [{ txid: id(1), vout: 0 }, external(3, 0.6)],
      [out(0, 2, 0.84), out(1, 60, 0.75)],
    );
    workspace.chainData.transactions[id(4)] = tx(
      4,
      [{ txid: id(3), vout: 1 }],
      [out(0, 1, 0.65), out(1, 61, 0.09)],
    );
    workspace.trades = {
      entries: [
        {
          id: '30000000-0000-4000-8000-000000000002',
          source: 'bisq',
          kind: 'buy',
          reportedTxid: id(4),
          sats: 50_000_000,
          counterpartyId: party,
          occurredAt: '2023-11-18T00:00:00.000Z',
        },
      ],
    };
    return workspace;
  }

  it('shows the Bisq purchase and returned deposit after linking without a Lightning ledger', () => {
    const workspace = bisqWorkspace();
    render(createElement(Harness, { initial: workspace }));
    section('Inflows to label');
    fireEvent.click(screen.getByRole('button', { name: /^Link Bisq payout/ }));
    section('Accounts and swaps');
    const linked = within(screen.getByRole('list', { name: 'Coins that came back' }));
    const exact = { collapseWhitespace: false };
    expect(linked.getByText(formatBitcoinAmount(50_000_000), exact)).toBeDefined();
    expect(linked.getByText(formatBitcoinAmount(15_000_000), exact)).toBeDefined();
    expect(linked.getByText('KYC')).toBeDefined();
    section('Sources');
    const bisq = within(screen.getByRole('listitem', { name: 'Bisq' }));
    expect(bisq.getByText(formatBitcoinAmount(50_000_000), exact)).toBeDefined();
    expect(bisq.queryByText(formatBitcoinAmount(65_000_000), exact)).toBeNull();
  });

  it('keeps known holdings and their sort order when a deposit share is unknown', () => {
    const workspace = bisqWorkspace();
    const [buy] = workspace.trades!.entries;
    buy.txid = id(4);
    delete buy.sats;
    render(createElement(Harness, { initial: workspace }));
    section('Inflows to label');
    fireEvent.click(screen.getByRole('button', { name: /^Link Bisq payout/ }));
    section('Sources');
    const funding = `Unlabelled inflow ${short(id(1))}:0`;
    const smaller = `Unlabelled inflow ${short(id(2))}:0`;
    const source = within(screen.getByRole('listitem', { name: funding }));
    expect(
      source.getByText(formatBitcoinAmount(84_000_000), { collapseWhitespace: false }),
    ).toBeDefined();
    expect(source.getByText(/at least/i)).toBeDefined();
    expect(rows().indexOf(funding)).toBeLessThan(rows().indexOf(smaller));
    const bisq = within(screen.getByRole('listitem', { name: 'Bisq' }));
    expect(bisq.getByText(/unknown value/i)).toBeDefined();
  });

  it('offers only matching outflows, links the confirmed one and explains the inflow', () => {
    const onNotice = vi.fn();
    render(createElement(Harness, { initial: swapFixture(), onNotice }));
    section('Inflows to label');
    const swapIn = () =>
      screen
        .queryAllByRole('listitem')
        .find((item) => item.getAttribute('aria-label')?.endsWith(id(4).slice(-8)));
    fireEvent.click(within(swapIn()!).getByRole('button', { name: /to an outflow$/ }));
    const dialog = screen.getByRole('dialog', { name: 'Link to outflow' });
    const candidates = within(dialog).getAllByRole('checkbox');
    expect(candidates).toHaveLength(1);
    expect(candidates[0].getAttribute('aria-label')).toContain(id(3).slice(-8));
    expect(within(dialog).getByText(/0\.5% fee · 24 h before/)).toBeDefined();
    const link = within(dialog).getByRole('button', { name: 'Link' });
    expect((link as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(candidates[0]);
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Service' }), {
      target: { value: 'sideswap' },
    });
    fireEvent.click(link);
    expect(onNotice).toHaveBeenCalledWith(expect.stringMatching(/^Linked/));
    expect(swapIn()).toBeUndefined();

    section('Outflows to label');
    expect(screen.getByText('Every outflow has a recipient.')).toBeDefined();
    section('Accounts and swaps');
    const [bridged] = screen.getAllByRole('listitem');
    expect(within(bridged).getByText(/SideSwap/)).toBeDefined();
    // Both inflows feeding the outflow (KYC and noKYC) come with it.
    expect(within(bridged).getByText(/Unlabelled inflow.*\+.*Unlabelled inflow/)).toBeDefined();
    fireEvent.click(within(bridged).getByRole('button', { name: /^Unlink/ }));
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    section('Inflows to label');
    expect(swapIn()).toBeDefined();
  });

  it('shows the pool an inflow from an own account still inherits from', () => {
    const workspace = phoenixPool();
    render(createElement(Harness, { initial: workspace }));
    section('Accounts and swaps');
    const [bridged] = within(
      screen.getByRole('list', { name: 'Coins that came back' }),
    ).getAllByRole('listitem');
    expect(within(bridged).getByText('Phoenix')).toBeDefined();
    expect(within(bridged).getByText(/^Unlabelled inflow/)).toBeDefined();
    expect(within(bridged).queryByRole('button', { name: /^Unlink/ })).toBeNull();
  });

  it('shows a deposit into an own account apart from the recipients a source reached', () => {
    render(createElement(Harness, { initial: phoenixPool() }));
    section('Sources');
    const funded = screen
      .getAllByRole('listitem')
      .find((item) => item.getAttribute('aria-label')?.endsWith(`${id(1).slice(-8)}:0`))!;
    const deposit = within(funded).getByText('Deposited into own account').parentElement!;
    expect(within(deposit).getByText('Phoenix')).toBeDefined();
    const reached = within(funded).getByText('Reached').parentElement!;
    expect(within(reached).queryByText('Phoenix')).toBeNull();
  });

  it('explains why a withdrawal from an own account with nothing paid in still needs a class', () => {
    // Phoenix pays inflow 1 before the only deposit into it (outflow 3).
    const workspace = phoenixPool();
    workspace.counterparties!.links[1] = {
      kind: 'wallet-transaction',
      counterpartyId: workspace.counterparties!.links[1].counterpartyId,
      walletId: SAVINGS.id,
      transactionId: id(1),
      direction: 'received',
      walletOutputIds: [`out:${id(1)}:0`],
    };
    render(
      createElement(Harness, {
        initial: setProvenanceClass(workspace, [`tx:${id(1)}`], undefined, colors),
      }),
    );
    section('Inflows to label');
    const withdrawal = screen
      .getAllByRole('listitem')
      .find((item) => item.getAttribute('aria-label')?.endsWith(id(1).slice(-8)))!;
    expect(within(withdrawal).getByText(/No deposits before this withdrawal/)).toBeDefined();
    // Classifying the withdrawal answers it.
    fireEvent.click(within(withdrawal).getByRole('button', { name: /^KYC/ }));
    expect(screen.queryByText(/No deposits before this withdrawal/)).toBeNull();
  });

  it('sums EUR paid on a pooled withdrawal for the account, not the pooled sources', () => {
    render(
      createElement(Harness, {
        initial: setTransactionFiat(phoenixPool(), id(4), { amount: 300 }),
      }),
    );
    section('Sources');
    const recorded = screen.getAllByText(/in 1 recorded inflow/);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].closest('li')?.getAttribute('aria-label')).toBe('Phoenix');
  });
});

function phoenixPool() {
  let workspace = swapFixture();
  const venue = '20000000-0000-4000-8000-000000000009';
  workspace = saveCounterparty(workspace, { id: venue, name: 'Phoenix' });
  workspace.counterparties!.definitions = [{ id: venue, rampKind: 'own-account' }];
  workspace.counterparties!.links = [
    {
      kind: 'wallet-transaction',
      counterpartyId: venue,
      walletId: SAVINGS.id,
      transactionId: id(3),
      direction: 'sent',
      walletOutputIds: [`out:${id(1)}:0`],
    },
    {
      kind: 'wallet-transaction',
      counterpartyId: venue,
      walletId: SAVINGS.id,
      transactionId: id(4),
      direction: 'received',
      walletOutputIds: [`out:${id(4)}:0`],
    },
  ];
  return workspace;
}

describe('Provenance disclosures', () => {
  it('lists noKYC coins paid to a KYC venue beside the mixing events', () => {
    let workspace = classified();
    const exchange = '20000000-0000-4000-8000-000000000008';
    workspace = saveCounterparty(workspace, { id: exchange, name: 'Kraken' });
    workspace = setProvenanceClass(workspace, [`party:${exchange}`], 'kyc', colors);
    workspace.counterparties!.links.push({
      kind: 'wallet-transaction',
      counterpartyId: exchange,
      walletId: SAVINGS.id,
      transactionId: id(3),
      direction: 'sent',
      walletOutputIds: [`out:${id(1)}:0`],
    });
    render(createElement(Harness, { initial: workspace }));
    section('KYC + noKYC combined');
    const disclosures = screen.getByRole('list', { name: /^noKYC coins revealed/ });
    const [row] = within(disclosures).getAllByRole('listitem');
    expect(within(row).getByText('To Kraken')).toBeDefined();
  });
});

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

describe('Provenance black boxes', () => {
  const card = (name: string) => screen.getByRole('listitem', { name });

  it('records a balance as one undoable edit and shows what was spent inside', () => {
    render(createElement(UndoHarness, { initial: phoenixPool() }));
    section('Accounts and swaps');
    const phoenix = card('Phoenix');
    // Named like the Phoenix template, so it is a Lightning wallet until the user says otherwise.
    expect(
      (within(phoenix).getByRole('combobox', { name: 'Kind of Phoenix' }) as HTMLSelectElement)
        .value,
    ).toBe('lightning');
    expect(within(phoenix).getByRole('img', { name: 'Lightning wallet' })).toBeDefined();
    // 0.59 deposited, 0.58705 withdrawn: 0.00295 left.
    expect(within(phoenix).getByText('Balance').nextSibling?.textContent).toMatch(/^0\.00\s295/);
    fireEvent.click(within(phoenix).getByRole('button', { name: 'Recorded balances (0)' }));
    const form = within(phoenix).getByRole('form', { name: 'Record a balance of Phoenix' });
    fireEvent.change(within(form).getByLabelText('Date'), { target: { value: '2023-11-20' } });
    fireEvent.change(within(form).getByLabelText('Balance in BTC'), { target: { value: 'abc' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Record balance' }));
    expect(within(form).getByRole('alert').textContent).toMatch(/BTC amount/);
    fireEvent.change(within(form).getByLabelText('Balance in BTC'), { target: { value: '0' } });
    fireEvent.change(within(form).getByLabelText('Note'), { target: { value: 'App shows 0' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Record balance' }));
    const updated = card('Phoenix');
    expect(within(updated).getByRole('button', { name: 'Recorded balances (1)' })).toBeDefined();
    expect(within(updated).getByText('App shows 0')).toBeDefined();
    expect(within(updated).getAllByText(/^Spent inside/).length).toBeGreaterThan(0);
    expect(within(updated).getByText('Balance').nextSibling?.textContent).toMatch(
      /^0\.00\s000\s000\sBTC/,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Test undo' }));
    expect(
      within(card('Phoenix')).getByRole('button', { name: /^Recorded balances/ }).textContent,
    ).toBe('Recorded balances (0)');
  });

  it('lists deposits and withdrawals and assigns a receipt as a withdrawal', () => {
    const workspace = phoenixPool();
    workspace.counterparties!.links.pop();
    render(createElement(UndoHarness, { initial: workspace }));
    section('Accounts and swaps');
    fireEvent.click(
      within(card('Phoenix')).getByRole('button', { name: 'Deposits and withdrawals (1)' }),
    );
    const form = within(card('Phoenix')).getByRole('form', {
      name: 'Add a deposit or withdrawal to Phoenix',
    });
    fireEvent.change(within(form).getByRole('combobox', { name: 'Direction' }), {
      target: { value: 'received' },
    });
    const receipt = within(form).getByRole('combobox', { name: 'Receipt into your wallets' });
    const option = within(receipt)
      .getAllByRole('option')
      .find((entry) => (entry as HTMLOptionElement).value === id(4)) as HTMLOptionElement;
    fireEvent.change(receipt, { target: { value: option.value } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add' }));
    const phoenix = card('Phoenix');
    expect(
      within(phoenix).getByRole('button', { name: 'Deposits and withdrawals (2)' }),
    ).toBeDefined();
    expect(
      within(phoenix).getByText('Withdrawal', { selector: '.black-box-movement-kind' }),
    ).toBeDefined();
    fireEvent.click(within(phoenix).getByRole('button', { name: /^Remove Withdrawal/ }));
    expect(
      within(card('Phoenix')).getByRole('button', { name: 'Deposits and withdrawals (1)' }),
    ).toBeDefined();
  });

  it('adds accounts from a template or by name and changes their kind', () => {
    render(createElement(UndoHarness, { initial: phoenixPool() }));
    section('Accounts and swaps');
    fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
    const dialog = screen.getByRole('dialog', { name: 'Add account' });
    // Phoenix already exists, so its template is not offered again.
    expect(within(dialog).queryByRole('button', { name: /^Phoenix/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: /^Aqua/ }));
    const aqua = card('Aqua');
    const kind = within(aqua).getByRole('combobox', { name: 'Kind of Aqua' }) as HTMLSelectElement;
    expect(kind.value).toBe('liquid');
    fireEvent.change(kind, { target: { value: 'ecash' } });
    expect(
      (within(card('Aqua')).getByRole('combobox', { name: 'Kind of Aqua' }) as HTMLSelectElement)
        .value,
    ).toBe('ecash');
    fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
    const again = screen.getByRole('dialog', { name: 'Add account' });
    fireEvent.change(within(again).getByLabelText('Account name'), {
      target: { value: 'Family mint' },
    });
    fireEvent.change(within(again).getByRole('combobox', { name: 'Kind of the new account' }), {
      target: { value: 'ecash' },
    });
    fireEvent.click(within(again).getByRole('button', { name: 'Add' }));
    expect(within(card('Family mint')).getByRole('img', { name: 'Ecash wallet' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Test undo' }));
    expect(screen.queryByRole('listitem', { name: 'Family mint' })).toBeNull();
  });

  it('names the own account a linked swap went through', () => {
    let workspace = swapFixture();
    workspace = saveCounterparty(workspace, {
      id: '20000000-0000-4000-8000-00000000000a',
      name: 'Aqua',
    });
    workspace.counterparties!.definitions[0].rampKind = 'own-account';
    workspace.annotations.bridges = [
      {
        id: '30000000-0000-4000-8000-000000000001',
        kind: 'link',
        outflowOutputIds: [`out:${id(3)}:1`],
        inflowTransactionIds: [id(4)],
        provider: 'sideswap',
      },
    ];
    render(createElement(UndoHarness, { initial: workspace }));
    section('Accounts and swaps');
    expect(
      within(card('Aqua')).getByRole('button', { name: 'Deposits and withdrawals (0)' }),
    ).toBeDefined();
    fireEvent.change(screen.getByRole('combobox', { name: /^Own account between/ }), {
      target: { value: '20000000-0000-4000-8000-00000000000a' },
    });
    const aqua = card('Aqua');
    fireEvent.click(within(aqua).getByRole('button', { name: 'Deposits and withdrawals (2)' }));
    expect(within(card('Aqua')).getByText('Swap in, SideSwap')).toBeDefined();
    expect(within(card('Aqua')).getByText('Swap out, SideSwap')).toBeDefined();
  });
});
