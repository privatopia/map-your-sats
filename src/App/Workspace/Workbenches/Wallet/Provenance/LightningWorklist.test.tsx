// @vitest-environment jsdom
import { createElement, useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash } from '../../../../../Core/Bitcoin';
import { createWorkspace } from '../../../../../Core/Workspace/createWorkspace';
import { saveCounterparty } from '../../../../../Core/Workspace/Counterparties/counterparties';
import { importLightningEntries } from '../../../../../Core/Workspace/Lightning/ledger';
import type { LightningEntry } from '../../../../../Core/Workspace/Lightning/lightningRecords';
import type { Wallet } from '../../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { setLocale } from '../../../../i18n';
import { lightningAnswerOf, SmallPaymentsLine } from './LightningExplain';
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
  setLocale('en');
});

const id = (n: number) => n.toString(16).padStart(64, '0');
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n;
  bytes[2] = 11;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const SAVINGS: Wallet = {
  id: '11000000-0000-4000-8000-000000000001',
  name: 'Savings',
  key: '',
  color: '#336699',
  scriptType: 'p2wpkh',
  addresses: [1].map((address, index) => ({
    address: addressOf(address),
    scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
};
const PHOENIX = '21000000-0000-4000-8000-000000000001';
const BLINK = '21000000-0000-4000-8000-000000000002';
const FRIEND = '21000000-0000-4000-8000-000000000003';
const HASH = 'c3'.repeat(32);

const entry = (
  entryId: string,
  time: string,
  sats: number,
  extra: Partial<LightningEntry> = {},
): LightningEntry => ({
  id: entryId,
  time,
  msat: sats * 1000,
  feeMsat: 0,
  kind: sats > 0 ? 'receipt' : 'payment',
  ...extra,
});

/**
 * Two Lightning accounts. Phoenix pays Blink 21,000 sats with no hash (a likely transfer by
 * amount and time) and 10,000 sats with the same payment hash on both sides (a transfer in
 * force); it also received 50,000 sats from someone and paid 30,000 sats that came back to
 * Blink as 29,000 sats weeks later (a round trip).
 */
function fixture(): Workspace {
  let workspace = createWorkspace('Lightning worklist', 'mainnet');
  workspace.wallets.definitions = [SAVINGS];
  workspace.chainData.transactions = {
    [id(1)]: {
      txid: id(1),
      vin: [
        {
          txid: id(900),
          vout: 0,
          prevout: {
            value: 0.011,
            scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(90))) },
          },
        },
      ],
      vout: [
        {
          n: 0,
          value: 0.01,
          scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(1))) },
        },
      ],
      status: { kind: 'confirmed', blockHeight: 830_000, blocktime: 1_709_000_000 },
    },
  };
  workspace = saveCounterparty(workspace, { id: PHOENIX, name: 'Phoenix' });
  workspace = saveCounterparty(workspace, { id: BLINK, name: 'Blink' });
  workspace = saveCounterparty(workspace, { id: FRIEND, name: 'Friend' });
  workspace.counterparties!.definitions = [
    { id: PHOENIX, rampKind: 'own-account', boxKind: 'lightning' },
    { id: BLINK, rampKind: 'own-account', boxKind: 'lightning' },
    { id: FRIEND },
  ];
  workspace = importLightningEntries(workspace, PHOENIX, [
    entry('p1', '2024-03-01T10:00:00Z', -21_000),
    entry('p2', '2024-03-02T10:00:00Z', -10_000, { paymentHash: HASH }),
    entry('r1', '2024-03-03T10:00:00Z', 50_000, { note: 'Robosats' }),
    entry('p3', '2024-03-04T10:00:00Z', -30_000, { note: 'Swap to XMR' }),
  ]).workspace;
  workspace = importLightningEntries(workspace, BLINK, [
    entry('b1', '2024-03-01T10:02:00Z', 21_000),
    entry('b2', '2024-03-02T10:00:30Z', 10_000, { paymentHash: HASH }),
    entry('b3', '2024-03-28T10:00:00Z', 29_000, { note: 'XMR back' }),
  ]).workspace;
  return workspace;
}

let latest: Workspace;
function Harness({ initial }: { initial: Workspace }) {
  const [workspace, setWorkspace] = useState(initial);
  return createElement(ProvenanceWorkbenchView, {
    workspace,
    shown: true,
    active: true,
    busy: false,
    onChange: (update) =>
      setWorkspace((current) => {
        latest = update(current);
        return latest;
      }),
    onNotice: () => {},
    onOpenRecord: () => {},
    onAddWallet: () => {},
  });
}

function open(workspace = fixture()) {
  latest = workspace;
  render(createElement(Harness, { initial: workspace }));
  fireEvent.click(
    within(screen.getByRole('navigation', { name: 'Provenance sections' })).getByRole('button', {
      name: /^Accounts and swaps/,
    }),
  );
}
const card = (name: string) => screen.getByRole('listitem', { name });

describe('Lightning payments to explain', () => {
  it('maps each answer to the stored explanation', () => {
    expect(lightningAnswerOf({ kind: 'sender', id: FRIEND }, 'receipt')).toEqual({
      senderId: FRIEND,
    });
    expect(lightningAnswerOf({ kind: 'own', id: BLINK }, 'receipt')).toEqual({ senderId: BLINK });
    expect(lightningAnswerOf({ kind: 'own', id: BLINK }, 'payment')).toEqual({
      recipientId: BLINK,
    });
    expect(lightningAnswerOf({ kind: 'someone-else' }, 'payment')).toEqual({
      sentToSomeoneElse: true,
    });
    expect(lightningAnswerOf({ kind: 'someone-else', id: FRIEND }, 'payment')).toEqual({
      recipientId: FRIEND,
      sentToSomeoneElse: true,
    });
    expect(lightningAnswerOf({ kind: 'ignore' }, 'payment')).toEqual({
      sentToSomeoneElse: false,
    });
    expect(() => lightningAnswerOf({ kind: 'ignore' }, 'receipt')).toThrow();
  });

  it('names the sender of a receipt, and the receipt leaves the list', () => {
    open();
    fireEvent.click(within(card('Phoenix')).getByRole('button', { name: /^To explain/ }));
    const list = screen.getByRole('region', { name: 'Lightning payments to explain in Phoenix' });
    const receipt = within(list)
      .getAllByTestId('lightning-explain-row')
      .find((row) => row.textContent?.includes('Robosats'))!;
    fireEvent.change(within(receipt).getByRole('combobox'), {
      target: { value: `sender:${FRIEND}` },
    });
    expect(latest.lightning?.explanations).toEqual([
      { counterpartyId: PHOENIX, entryId: 'r1', senderId: FRIEND },
    ]);
    expect(screen.queryByText('Robosats')).toBeNull();
  });

  it('ignores a payment, sums it up and asks again on request', () => {
    open();
    fireEvent.click(within(card('Phoenix')).getByRole('button', { name: /^To explain/ }));
    const list = screen.getByRole('region', { name: 'Lightning payments to explain in Phoenix' });
    const payment = within(list)
      .getAllByTestId('lightning-explain-row')
      .find((row) => row.textContent?.includes('Swap to XMR'))!;
    fireEvent.change(within(payment).getByRole('combobox'), { target: { value: 'ignore' } });
    expect(latest.lightning?.explanations).toEqual([
      { counterpartyId: PHOENIX, entryId: 'p3', sentToSomeoneElse: false },
    ]);
    const summary = screen.getByTestId('lightning-ignored');
    expect(summary.textContent).toMatch(/1 payment answered as ignored/);
    fireEvent.click(within(summary).getByRole('button', { name: /Ask again/ }));
    expect(latest.lightning?.explanations).toBeUndefined();
    expect(screen.getByText('Swap to XMR')).toBeDefined();
  });

  it('answers several selected rows of one direction at once', () => {
    open();
    fireEvent.click(within(card('Blink')).getByRole('button', { name: /^To explain/ }));
    const list = screen.getByRole('region', { name: 'Lightning payments to explain in Blink' });
    const rows = within(list).getAllByTestId('lightning-explain-row');
    for (const row of rows) fireEvent.click(within(row).getByRole('checkbox'));
    const bulk = within(list).getByRole('combobox', { name: 'Answer for the selected entries' });
    fireEvent.change(bulk, { target: { value: `sender:${FRIEND}` } });
    expect(latest.lightning?.explanations?.length).toBe(rows.length);
    expect(latest.lightning?.explanations?.every((answer) => answer.senderId === FRIEND)).toBe(
      true,
    );
  });
});

describe('Small-payment threshold', () => {
  it('shows the default of a first import and says that prices are missing', () => {
    open();
    const group = screen.getByRole('group', { name: 'Ignore Lightning payments under' });
    expect(
      within(group).getByRole('button', { name: '100 EUR' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.getByText(/No EUR prices are loaded/)).toBeDefined();
    fireEvent.click(within(group).getByRole('button', { name: 'Off' }));
    expect(latest.lightning?.settings?.ignoreBelowEur).toBe(0);
    fireEvent.click(within(group).getByRole('button', { name: '1,000 EUR' }));
    expect(latest.lightning?.settings?.ignoreBelowEur).toBe(1000);
  });

  it('is not chosen for a workspace whose ledgers predate the setting', () => {
    const workspace = fixture();
    delete workspace.lightning!.settings;
    open(workspace);
    const group = screen.getByRole('group', { name: 'Ignore Lightning payments under' });
    expect(within(group).getByRole('button', { name: 'Off' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByText('Not chosen yet, so no payment is ignored.')).toBeDefined();
  });

  it('sums up the small payments and shows the guard marker', () => {
    const summary = {
      counterpartyId: PHOENIX,
      count: 37,
      receipts: 30,
      payments: 7,
      inSats: 41_200,
      outSats: 12_900,
      enteredSats: 500_000,
      guard: true,
    };
    render(createElement(SmallPaymentsLine, { summary }));
    expect(screen.getByTestId('lightning-small-payments').textContent).toMatch(
      /37 small payments under the threshold:.*in,.*out, not classified\./,
    );
    expect(screen.getByTestId('lightning-small-guard').textContent).toMatch(
      /\+ small unclassified receipts.*more than 5%/,
    );
    cleanup();
    setLocale('de');
    render(createElement(SmallPaymentsLine, { summary: { ...summary, guard: false } }));
    expect(screen.getByTestId('lightning-small-payments').textContent).toMatch(
      /37 kleine Zahlungen unter der Schwelle/,
    );
    expect(screen.queryByTestId('lightning-small-guard')).toBeNull();
  });
});

describe('Transfers between your accounts', () => {
  const section = () => screen.getByRole('region', { name: 'Transfers between your accounts' });

  it('previews the lost sale before enabling automatic matches from a legacy ledger', () => {
    const initial = fixture();
    for (const ledger of initial.lightning!.ledgers) ledger.deferHashTransfers = true;
    const ref = { counterpartyId: PHOENIX, entryId: 'p2' };
    initial.lightning!.explanations = [{ ...ref, sentToSomeoneElse: true }];
    initial.trades = {
      entries: [
        {
          id: crypto.randomUUID(),
          source: 'lightning-payment',
          kind: 'sell',
          sats: 10000,
          lightningEntry: ref,
          occurredAt: '2024-03-02T10:00:00Z',
        },
      ],
    };
    open(initial);
    const proposed = within(section()).getByRole('list', { name: 'Proposed transfers' });
    expect(within(proposed).getAllByTestId('lightning-transfer-row')).toHaveLength(1);
    expect(within(section()).getByText(/Sale removed from FIFO/)).toBeTruthy();
    expect(within(section()).queryByRole('list', { name: 'Confirmed transfers' })).toBeNull();
    fireEvent.click(within(section()).getByRole('button', { name: /Apply transfers/ }));
    expect(within(section()).getByRole('list', { name: 'Confirmed transfers' })).toBeTruthy();
    expect(within(section()).queryByRole('list', { name: 'Proposed transfers' })).toBeNull();
  });

  it('confirms a likely transfer with one click', () => {
    open();
    const likely = within(section()).getByRole('list', { name: 'Likely transfers' });
    fireEvent.click(within(likely).getByRole('button', { name: /^Confirm transfer Phoenix/ }));
    expect(latest.lightning?.transfers).toEqual([
      expect.objectContaining({
        from: { counterpartyId: PHOENIX, entryId: 'p1' },
        to: { counterpartyId: BLINK, entryId: 'b1' },
        basis: 'amount-time',
        status: 'confirmed',
      }),
    ]);
    const confirmed = within(section()).getByRole('list', { name: 'Confirmed transfers' });
    expect(within(confirmed).getAllByTestId('lightning-transfer-row')).toHaveLength(2);
  });

  it('rejects a payment-hash match and undoes the rejection', () => {
    open();
    const confirmed = within(section()).getByRole('list', { name: 'Confirmed transfers' });
    const row = within(confirmed)
      .getAllByTestId('lightning-transfer-row')
      .find((item) => item.dataset.basis === 'payment-hash')!;
    fireEvent.click(within(row).getByRole('button', { name: /^Not mine/ }));
    expect(latest.lightning?.transfers).toEqual([
      expect.objectContaining({ basis: 'payment-hash', status: 'rejected' }),
    ]);
    const rejected = within(section()).getByRole('list', { name: 'Not transfers' });
    fireEvent.click(within(rejected).getByRole('button', { name: /^Undo for/ }));
    expect(latest.lightning?.transfers).toBeUndefined();
  });

  it('pairs a payment with a receipt by hand', () => {
    open();
    fireEvent.click(
      within(section()).getByRole('button', { name: 'Pair a payment with a receipt by hand…' }),
    );
    const form = within(section()).getByRole('form', { name: 'Pair a payment with a receipt' });
    fireEvent.change(within(form).getByRole('combobox', { name: 'Payment' }), {
      target: { value: `${PHOENIX}|p3` },
    });
    fireEvent.change(within(form).getByRole('combobox', { name: 'Receipt on another account' }), {
      target: { value: `${BLINK}|b3` },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm transfer' }));
    expect(latest.lightning?.transfers).toEqual([
      expect.objectContaining({
        from: { counterpartyId: PHOENIX, entryId: 'p3' },
        to: { counterpartyId: BLINK, entryId: 'b3' },
        basis: 'manual',
        status: 'confirmed',
      }),
    ]);
  });
});

describe('Round trips', () => {
  it('links a Lightning payment and a later receipt through Monero, with the marker', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Link a round trip' }));
    const form = screen.getByRole('form', { name: 'Link a round trip' });
    const outgoing = within(form).getByRole('group', { name: 'Outgoing payments' });
    fireEvent.click(within(outgoing).getByRole('checkbox', { name: /Swap to XMR/ }));
    const incoming = within(form).getByRole('group', { name: 'Incoming payments' });
    fireEvent.change(
      within(form)
        .getByRole('search', { name: 'Search incoming payments' })
        .querySelector('input[type="search"]')!,
      {
        target: { value: 'xmr' },
      },
    );
    fireEvent.click(within(incoming).getByRole('checkbox', { name: /XMR back/ }));
    fireEvent.change(within(form).getByRole('combobox', { name: 'What was in between?' }), {
      target: { value: 'monero' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Link' }));
    const [link] = latest.annotations.bridges ?? [];
    expect(link).toEqual(
      expect.objectContaining({
        medium: 'monero',
        outflowOutputIds: [],
        inflowTransactionIds: [],
        outflowEntries: [{ counterpartyId: PHOENIX, entryId: 'p3' }],
        inflowEntries: [{ counterpartyId: BLINK, entryId: 'b3' }],
      }),
    );
    expect(link.inherit).toBeUndefined();
    const trip = screen.getByTestId('round-trip');
    expect(within(trip).getByTestId('round-trip-marker').textContent).toBe('via Monero');
    expect(trip.textContent).toMatch(/0\.00\s001\s000/);

    fireEvent.change(within(trip).getByRole('combobox', { name: /carry$/ }), {
      target: { value: 'none' },
    });
    expect(latest.annotations.bridges?.[0].inherit).toBe(false);
    expect(within(trip).queryByTestId('round-trip-marker')).toBeNull();

    fireEvent.click(within(trip).getByRole('button', { name: /^Remove round trip/ }));
    expect(latest.annotations.bridges).toBeUndefined();
  });

  it('refuses a round trip without a medium', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Link a round trip' }));
    const form = screen.getByRole('form', { name: 'Link a round trip' });
    fireEvent.click(
      within(within(form).getByRole('group', { name: 'Outgoing payments' })).getByRole('checkbox', {
        name: /Swap to XMR/,
      }),
    );
    fireEvent.click(
      within(within(form).getByRole('group', { name: 'Incoming payments' })).getByRole('checkbox', {
        name: /XMR back/,
      }),
    );
    fireEvent.click(within(form).getByRole('button', { name: 'Link' }));
    expect(within(form).getByRole('alert').textContent).toBe(
      'Choose what the value was in between.',
    );
    expect(latest.annotations.bridges).toBeUndefined();
  });
});
