// @vitest-environment jsdom
import { createElement, useState, type ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../../../../Core/Bitcoin';
import type { Transaction } from '../../../../../Core/ChainData';
import { createWorkspace } from '../../../../../Core/Workspace/createWorkspace';
import { setProvenanceClass } from '../../../../../Core/Workspace/Provenance/provenanceTags';
import { saveCounterparty } from '../../../../../Core/Workspace/Counterparties/counterparties';
import type { Wallet } from '../../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { ProvenanceWorkbenchView } from './ProvenanceWorkbench';
import { TransactionFiatFields } from '../../../../Controls/Metadata/FiatFields';
import { setTransactionFiat } from '../../../../../Core/Workspace/Annotations/fiat';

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
      name: new RegExp(`^${name}`),
    }),
  );
const rows = () => screen.queryAllByRole('listitem').map((item) => item.getAttribute('aria-label'));

describe('Provenance inflows', () => {
  it('lists every unlabelled inflow across wallets and removes it once labelled', () => {
    render(createElement(Harness));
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
    expect(rows()).toEqual([]);
    expect(screen.getByText(/2 of 2 labelled/)).toBeDefined();
  });
});

describe('Provenance outflows', () => {
  it('assigns a recipient and shows the inherited funding sources', () => {
    render(createElement(Harness, { initial: classified() }));
    section('Outflows to label');
    const [row] = screen.getAllByRole('listitem');
    expect(within(row).getByText(/Unlabeled inflow/)).toBeDefined();
    fireEvent.click(within(row).getByRole('button', { name: /^Edit recipients/ }));
    const dialog = screen.getByRole('dialog', { name: 'Recipients' });
    const search = within(dialog).getByRole('searchbox', { name: 'Search counterparties' });
    fireEvent.change(search, { target: { value: 'Joe' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(rows()).toEqual([]);
    expect(screen.getByText('Every outflow has a recipient.')).toBeDefined();
  });
});

describe('Provenance coins, mixing and sources', () => {
  it('totals coins by status and filters by status and wallet', () => {
    render(createElement(Harness, { initial: classified() }));
    section('Coins');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    const status = screen.getByRole('group', { name: 'Coin status' });
    expect(within(status).getByRole('button', { name: /MIXED/ }).textContent).toContain('1');
    fireEvent.click(within(status).getByRole('button', { name: /^KYC/ }));
    expect(screen.getByText('No coins match these filters.')).toBeDefined();
    fireEvent.click(within(status).getByRole('button', { name: /MIXED/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(screen.getByRole('combobox', { name: 'Wallet' }), {
      target: { value: COLD.id },
    });
    expect(screen.getByText('No coins match these filters.')).toBeDefined();
  });

  it('lists a mixing event and hands it to Graph', () => {
    const onOpenRecord = vi.fn();
    render(createElement(Harness, { initial: classified(), onOpenRecord }));
    section('Mixing');
    const [event] = screen.getAllByRole('listitem');
    fireEvent.click(within(event).getByRole('button', { name: /on graph$/ }));
    expect(onOpenRecord).toHaveBeenCalledWith([`tx:${id(3)}`], 'show');
    fireEvent.click(within(event).getByRole('button', { name: /^Inspect/ }));
    expect(onOpenRecord).toHaveBeenLastCalledWith([`tx:${id(3)}`], 'inspect');
  });

  it('shows no mixing for unclassified coins', () => {
    render(createElement(Harness));
    section('Mixing');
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
    const [row] = screen.getAllByRole('listitem');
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
  });

  it('records EUR received on an outflow row against the external output value', () => {
    render(createElement(Harness, { initial: classified() }));
    section('Outflows to label');
    const [row] = screen.getAllByRole('listitem');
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
    expect(update(workspace).annotations.fiat).toEqual({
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
    expect(within(suggestion).getByRole('list', { name: /^Score factors/ })).toBeDefined();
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
    const row = rowOf(8)!;
    fireEvent.click(within(row).getByRole('button', { name: /^This is mine/ }));
    expect(rowOf(8)).toBeUndefined();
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
