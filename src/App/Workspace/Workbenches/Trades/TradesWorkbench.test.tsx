// @vitest-environment jsdom
import { counterpartyClass } from '../../../../Core/Workspace/Counterparties/rampProfiles';
import { address } from 'bitcoinjs-lib';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { StatementAddressList } from '../Graph/StatementAddressList';
import { createVenueAccount } from '../../../../Core/Workspace/Trades/tradeEdits';
import { setAddressOwnership } from '../../../../Core/Workspace/Annotations/ownWallets';
import { createElement, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  buildTestWorkspace,
  type TestWorkspaceStory,
} from '../../../../../tests/fixtures/test-workspace';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { transactionFiat } from '../../../../Core/Workspace/Trades/transactionTrade';
import { setLocale } from '../../../i18n';
import { TradesWorkbenchView } from './TradesWorkbench';
import { tradeNames } from '../../../../Core/Workspace/Trades/tradeExports';

import { addTradeDrafts } from '../../../../Core/Workspace/Trades/addTradeDrafts';
import { bitvavoImporter } from '../../../../Core/Workspace/Trades/import/bitvavo';
import { buildTradeLedger } from '../../../../Core/Workspace/Trades/ledger';
import { computeLedgerLots } from '../../../../Core/Workspace/Trades/ledgerLots';
import { venueAccountSummaries } from '../../../../Core/Workspace/Trades/venueAccounts';

let story: TestWorkspaceStory;
beforeAll(() => {
  story = buildTestWorkspace();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Renders the view over live state, so every edit lands in the next render. Edits that are
 * undo steps are counted apart from price updates, which are not. */
function mount(initial: Workspace) {
  const state = { current: initial, undoSteps: 0, notices: [] as string[] };
  function Host() {
    const [workspace, setWorkspace] = useState(initial);
    const apply = (update: (workspace: Workspace) => Workspace, undo: boolean) =>
      setWorkspace((current) => {
        const next = update(current);
        if (undo && next !== current && next !== state.current) state.undoSteps++;
        state.current = next;
        return next;
      });
    return createElement(TradesWorkbenchView, {
      workspace,
      shown: true,
      active: true,
      onChange: (update) => apply(update, true),
      onPrices: (update) => apply(update, false),
      onView: (update) => apply(update, false),
      onNotice: (message) => state.notices.push(message),
      onOpenRecord: () => {},
      onOpenBlackBoxes: () => state.notices.push('open black boxes'),
    });
  }
  render(createElement(Host));
  return state;
}

describe('Buys & sells workbench', () => {
  it('explains both blocked legs without offering to book either one', () => {
    const w = createWorkspace('Blocked round trip', 'mainnet');
    const account = crypto.randomUUID();
    const ref = { counterpartyId: account, entryId: 'sent' };
    const txid = 'a'.repeat(64);
    const time = '2025-03-03T10:00:00Z';
    w.counterparties = {
      definitions: [{ id: account, rampKind: 'own-account', boxKind: 'lightning' }],
      links: [],
    };
    w.lightning = {
      ledgers: [
        {
          counterpartyId: account,
          entries: [{ id: ref.entryId, time, kind: 'payment', msat: -50000000, feeMsat: 0 }],
        },
      ],
      explanations: [{ ...ref, sentToSomeoneElse: false }],
    };
    w.annotations.bridges = [
      {
        id: crypto.randomUUID(),
        kind: 'link',
        provider: 'other',
        medium: 'monero',
        outflowOutputIds: [],
        outflowEntries: [ref],
        inflowTransactionIds: [txid],
      },
    ];
    w.trades = {
      entries: [
        {
          id: crypto.randomUUID(),
          kind: 'buy',
          occurredAt: time,
          sats: 40000,
          source: 'bisq',
          externalRef: 'synthetic-order',
          reportedTxid: txid,
        },
      ],
    };
    mount(w);
    for (const reason of [/imported Bisq trade/i, /marked this payment as your own/i]) {
      const row = screen.getByText(reason).closest('li')!;
      expect(within(row).queryByRole('button')).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /record the whole round trip/i })).toBeNull();
  });

  it('switches the open ledger to German, keeping the active editor and explaining disposals', () => {
    const state = mount(story.workspace);
    fireEvent.click(screen.getByRole('button', { name: /Next missing/ }));
    try {
      act(() => setLocale('de'));
      expect(document.documentElement.lang).toBe('de');
      expect(localStorage.getItem('map-your-sats.language')).toBe('de');
      expect(screen.getByRole('heading', { name: 'Käufe & Verkäufe' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Editor schließen' })).toBeTruthy();
      const method = screen.getByRole('combobox', { name: 'Methode für Anschaffungskosten' });
      fireEvent.change(method, { target: { value: 'fifo' } });
      const help = screen.getByLabelText('Erläuterung zu „Veräußerungen“');
      fireEvent.click(help);
      expect(screen.getByRole('dialog').textContent).toContain('ein erfasster Verkauf');
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(state.current.trades!.entries.length).toBe(story.workspace.trades!.entries.length);
    } finally {
      act(() => setLocale('en'));
    }
  });

  it('shows each venue account with its kind and links to all black boxes', () => {
    const state = mount(story.workspace);
    const accounts = screen.getByRole('region', { name: 'Venue accounts' });
    expect(within(accounts).getByRole('button', { name: /Kraken account/ })).toBeTruthy();
    fireEvent.click(within(accounts).getByRole('button', { name: 'Open in Black boxes' }));
    expect(state.notices).toEqual(['open black boxes']);
  });

  it('saves, explicitly zeroes and clears the acquisition basis of a BTC credit', () => {
    const workspace = structuredClone(story.workspace);
    const trade = workspace.trades!.entries[0];
    trade.kind = 'rebate-credit';
    trade.fiatAmount = undefined;
    const state = mount(workspace);
    fireEvent.click(screen.getByRole('button', { name: /Edit btc rebate/ }));
    const field = screen.getByRole('textbox', { name: 'Acquisition basis (EUR)' });
    for (const [text, expected] of [
      ['12,45', 12.45],
      ['0', 0],
      ['', undefined],
    ] as const) {
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: text } });
      fireEvent.blur(field);
      expect(
        state.current.trades?.entries.find((entry) => entry.id === trade.id)?.creditBasisEur,
      ).toBe(expected);
    }
  });

  it('opens the next trade that needs information in its editor and saves its BTC amount', () => {
    const state = mount(story.workspace);
    fireEvent.click(screen.getByRole('button', { name: /Next missing/ }));
    const editor = screen.getByRole('region', { name: /Buy on 2026-09-20/ });
    const amount = within(editor).getByRole('textbox', { name: 'BTC' });
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: '0,0045' } });
    fireEvent.blur(amount);
    const trade = state.current.trades!.entries.find(
      (entry) => entry.id === story.scenarios.trades.unlinked,
    );
    expect(trade?.sats).toBe(450_000);
    // Only the link is missing now.
    expect(within(editor).getByText(/Link a transaction or venue account$/)).toBeTruthy();
  });

  it('edits a purchase recorded on a transaction through the same trade', () => {
    const state = mount(story.workspace);
    const txid = story.scenarios.trades.cashBuy;
    const row = screen.getAllByRole('row').find((entry) => within(entry).queryByText('€4,000.00'))!;
    fireEvent.click(within(row).getByRole('button', { name: /Edit buy/ }));
    const editor = screen.getByRole('region', { name: /Buy on/ });
    const premium = within(editor).getByRole('textbox', { name: 'Premium %' });
    fireEvent.focus(premium);
    fireEvent.change(premium, { target: { value: '5' } });
    fireEvent.blur(premium);
    expect(transactionFiat(state.current, txid)?.premiumPercent).toBe(5);
  });

  it('adds a cash meetup from a template and filters the ledger to it', () => {
    const state = mount(story.workspace);
    const before = state.current.trades!.entries.length;
    fireEvent.click(screen.getByRole('button', { name: 'Add trade' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cash meetup buy' }));
    const added = state.current.trades!.entries.at(-1)!;
    expect(state.current.trades!.entries).toHaveLength(before + 1);
    expect(added).toMatchObject({
      kind: 'buy',
      method: 'cash',
      paymentAccountId: story.scenarios.trades.paymentAccounts.cash,
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Needs information' }));
    const rows = within(screen.getAllByRole('table')[0]).getAllByRole('button', { name: /Edit/ });
    expect(rows).toHaveLength(2);
  });

  it('opens CSV in an empty workspace and creates only the confirmed destinations', async () => {
    const state = mount(createWorkspace('CSV import', 'mainnet'));
    const upload = async (csv: string) => {
      fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
      fireEvent.change(screen.getByTestId('trade-import-file'), {
        target: { files: [new File([csv], 'statement.csv')] },
      });
      await screen.findByLabelText('Add to');
    };
    const bitcoinDe =
      'Datum;Typ;Währung;BTC vor Gebühr;Menge nach Bitcoin.de-Gebühr;Zu- / Abgang\n2024-03-20;Einzahlung;BTC;;;0.01';
    const bitvavo =
      'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address\nUTC,2025-02-01,12:00:00,deposit,EUR,20,,,,,,,Completed,D,';
    await upload(bitcoinDe);
    expect((screen.getByLabelText('Account name') as HTMLInputElement).value).toBe('Bitcoin.de');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(state.current.trades?.venueAccounts ?? []).toHaveLength(0);
    for (const [csv, name] of [
      [bitcoinDe, 'Bitcoin.de'],
      [bitvavo, 'Bitvavo'],
    ]) {
      await upload(csv);
      expect((screen.getByLabelText('Account name') as HTMLInputElement).value).toBe(name);
      const classification = screen.getByRole('combobox', {
        name: 'Exchange account classification',
      }) as HTMLSelectElement;
      expect(classification.value).toBe('kyc');
      if (name === 'Bitvavo') fireEvent.change(classification, { target: { value: 'noKyc' } });
      fireEvent.click(screen.getByRole('button', { name: 'Import 1' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Import CSV' })).toBeNull());
      expect(
        tradeNames(state.current).account(state.current.trades!.entries.at(-1)!.accountId!),
      ).toBe(name);
      expect(
        counterpartyClass(
          state.current,
          state.current.trades!.venueAccounts!.at(-1)!.counterpartyId,
        ),
      ).toBe(name === 'Bitvavo' ? 'noKyc' : 'kyc');
    }
    expect(state.undoSteps).toBe(2);
    await upload(bitvavo);
    expect(screen.queryByLabelText('Account name')).toBeNull();
    expect(
      (screen.getByLabelText('Exchange account classification') as HTMLSelectElement).value,
    ).toBe('noKyc');
    expect(
      (screen.getByLabelText('Add to') as HTMLSelectElement).selectedOptions[0].textContent,
    ).toBe('Bitvavo');
    expect((screen.getByRole('button', { name: 'Import 0' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('imports reviewed CSV rows into a venue account as one undo step', async () => {
    const state = mount(story.workspace);
    const before = state.current.trades!.entries.length;
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
    const kraken = [
      '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"',
      '"TX1","O1","XXBTZEUR","2026-10-01 10:00:00","buy","limit","90000","900.00","1.44","0.01","0","",""',
      '"TX2","O2","XXBTZEUR","2026-10-02 10:00:00","buy","limit","90000","450.00","0.72","0.005","0","",""',
    ].join('\n');
    fireEvent.change(screen.getByTestId('trade-import-file'), {
      target: { files: [new File([kraken], 'kraken.csv', { type: 'text/csv' })] },
    });
    await screen.findByLabelText('Format');
    fireEvent.change(screen.getByLabelText('Add to'), {
      target: { value: story.scenarios.trades.krakenAccountId },
    });
    const steps = state.undoSteps;
    fireEvent.click(screen.getByRole('button', { name: /^Import 2$/ }));
    await waitFor(() => expect(state.current.trades!.entries).toHaveLength(before + 2));
    expect(state.undoSteps).toBe(steps + 1);
    expect(state.current.trades!.entries.slice(-2)).toEqual([
      expect.objectContaining({
        externalRef: 'TX1',
        accountId: story.scenarios.trades.krakenAccountId,
      }),
      expect.objectContaining({ externalRef: 'TX2', sats: 500_000 }),
    ]);
    // The same file again: both rows are flagged as already in the ledger.
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
    fireEvent.change(screen.getByTestId('trade-import-file'), {
      target: { files: [new File([kraken], 'kraken.csv', { type: 'text/csv' })] },
    });
    await screen.findByLabelText('Format');
    const boxes = within(
      within(screen.getByRole('dialog', { name: 'Import CSV' })).getByRole('table'),
    ).getAllByRole('checkbox');
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([false, false]);
  });

  it('links mapped names to new counterparties and payment accounts in the same undo step and reuses the template', async () => {
    const state = mount(story.workspace);
    const before = state.current.trades!.entries.length;
    const parties = state.current.counterparties?.definitions.length ?? 0;
    const csv = [
      'Datum;Art;BTC;Betrag;Verkäufer;Bezahlt mit',
      '01.10.2026 18:00;Kauf;0,001;95,00;Erika Muster;Bargeld Umschlag',
      '08.10.2026 18:00;Kauf;0,002;190,00;Erika Muster;Bargeld Umschlag',
    ].join('\n');
    const upload = () =>
      fireEvent.change(screen.getByTestId('trade-import-file'), {
        target: { files: [new File([csv], 'meetups.csv', { type: 'text/csv' })] },
      });
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
    upload();
    const dialog = await screen.findByRole('dialog', { name: 'Import CSV' });
    await within(dialog).findByLabelText('Format');
    // Unknown names are suggested as new entities; give the counterparty its ramp kind.
    const ramp = within(dialog).getByRole('combobox', { name: 'Ramp kind' });
    fireEvent.change(ramp, { target: { value: 'p2p-cash' } });
    fireEvent.change(within(dialog).getByLabelText('Add to'), {
      target: { value: story.scenarios.trades.krakenAccountId },
    });
    const steps = state.undoSteps;
    fireEvent.click(within(dialog).getByRole('button', { name: /^Import 2$/ }));
    await waitFor(() => expect(state.current.trades!.entries).toHaveLength(before + 2));
    expect(state.undoSteps).toBe(steps + 1);
    const names = tradeNames(state.current);
    const added = state.current.trades!.entries.slice(-2);
    expect(added.map((trade) => names.counterparty(trade.counterpartyId))).toEqual([
      'Erika Muster',
      'Erika Muster',
    ]);
    expect(added.map((trade) => names.paymentAccount(trade.paymentAccountId))).toEqual([
      'Bargeld Umschlag',
      'Bargeld Umschlag',
    ]);
    expect(state.current.counterparties!.definitions).toHaveLength(parties + 1);
    expect(state.current.counterparties!.definitions.at(-1)?.rampKind).toBe('p2p-cash');
    expect(state.current.trades!.paymentAccounts!.at(-1)?.type).toBe('cash');
    expect(state.current.trades!.importTemplates).toEqual([
      expect.objectContaining({ name: 'meetups' }),
    ]);

    // The next file with the same columns uses the template and the entities it created.
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
    upload();
    const again = await screen.findByRole('dialog', { name: 'Import CSV' });
    expect((await within(again).findByRole('status')).textContent).toContain('meetups');
    expect((within(again).getByLabelText('Add to') as HTMLSelectElement).value).toBe(
      story.scenarios.trades.krakenAccountId,
    );
    // Both rows are already imported now.
    const boxes = within(within(again).getAllByRole('table').at(-1)!).getAllByRole('checkbox');
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([false, false]);
  });

  it('refreshes prices through the backend and explains when they are not set up', async () => {
    const fetch = vi.fn(async (_url: string) =>
      Response.json({ code: 'prices_not_configured' }, { status: 404 }),
    );
    vi.stubGlobal('fetch', fetch);
    const state = mount(story.workspace);
    const hint = await screen.findByRole('link', { name: /How to set them up/ });
    expect(hint.getAttribute('href')).toContain('deployment.md#optional-historical-prices');
    expect(fetch).toHaveBeenCalledTimes(1);
    const start = Date.UTC(2024, 10, 1) / 1000;
    const prices = Array.from({ length: 800 * 24 }, (_, hour) => ({
      time: start + hour * 3_600,
      EUR: 80_000 + hour / 2.4,
    }));
    fetch.mockImplementation(async (_url: string) => Response.json({ prices }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));
    await waitFor(() => expect(state.current.view.prices?.series).toHaveLength(1));
    expect(state.current.view.prices?.series[0]).toMatchObject({
      currency: 'EUR',
      source: 'mempool',
    });
    expect(String(fetch.mock.calls.at(-1)?.[0])).toContain(
      '/api/prices?network=testnet4&currency=EUR',
    );
    // Stored prices are not an undo step, and they reach the ledger: derived premiums appear.
    expect(state.undoSteps).toBe(0);
    expect(await screen.findByText(/Market prices from your mempool, hourly/)).toBeTruthy();
    expect(screen.getAllByTitle('Derived from the market price').length).toBeGreaterThan(0);
  });
});

/** The fixture's trades as imported: German FIFO leaves out trades entered by hand. */
const imported = (workspace: Workspace): Workspace => ({
  ...workspace,
  trades: {
    ...workspace.trades!,
    entries: workspace.trades!.entries.map((trade) => ({ source: 'csv', ...trade })),
  },
});

it('sells the oldest purchase across wallets on March 1 in Berlin after one year and includes other annual private sales', async () => {
  const { germanFifoFixture } = await import('../../../../../tests/fixtures/german-fifo');
  const state = mount(imported(germanFifoFixture()));
  const years = within(screen.getByRole('region', { name: 'Tax years' }));
  const report = within(screen.getByRole('region', { name: 'German FIFO report' }));
  const yearRow = years.getByRole('button', { name: 'View tax year 2025' }).closest('tr')!;
  // The sale spent from the Spending wallet still takes the oldest purchase, made in Savings.
  expect(yearRow.textContent).toContain('No sales within one year');
  const saleDate = report.getByText('2025-03-01', { selector: 'summary *' });
  fireEvent.click(saleDate);
  const sale = within(saleDate.closest('details')!);
  expect(sale.getByRole('button', { name: '2024-02-29' })).toBeTruthy();
  expect(sale.queryByRole('button', { name: '2025-02-01' })).toBeNull();
  expect(sale.getByText('€24,000.00')).toBeTruthy();
  const annual = report.getByText('Annual calculation under §23');
  fireEvent.click(annual);
  const result = () => annual.closest('details')!.querySelector('strong')!;
  // Without other private sales the result is shown, counting them as 0.
  expect(result().textContent).toMatch(/tax-free.*€0\.00/i);
  expect(result().parentElement!.textContent).toMatch(/No other private sales/);
  const other = report.getByLabelText(/Other net §23/);
  fireEvent.change(other, { target: { value: '1000' } });
  expect(result().textContent).toMatch(/taxable.*€1,000\.00/i);
  fireEvent.change(other, { target: { value: '999.99' } });
  expect(result().textContent).toMatch(/tax-free.*€999\.99/i);
  fireEvent.click(years.getByRole('button', { name: 'View tax year 2024' }));
  expect(report.queryByText('2025-03-01')).toBeNull();
  expect(report.queryByRole('button', { name: 'Open sale entry' })).toBeNull();
  fireEvent.change(report.getByRole('combobox', { name: 'Tax year' }), {
    target: { value: '2025' },
  });
  expect(
    years.getByRole('button', { name: 'View tax year 2025' }).getAttribute('aria-pressed'),
  ).toBe('true');
  expect(screen.getByRole('button', { name: 'Add trade' })).toBeTruthy();
  expect(state.undoSteps).toBe(0);
});

it('opens the acquisition and sale records from a FIFO lot trace', async () => {
  const { germanFifoFixture } = await import('../../../../../tests/fixtures/german-fifo');
  const workspace = imported(germanFifoFixture());
  mount(workspace);
  const openLots = () => {
    const report = within(screen.getByRole('region', { name: 'German FIFO report' }));
    const date = report.getByText('2025-03-01', { selector: 'summary *' });
    if (!date.closest('details')!.open) fireEvent.click(date);
    return within(date.closest('details')!);
  };
  const lots = openLots();
  fireEvent.click(lots.getByRole('button', { name: '2024-02-29' }));
  expect(screen.getByRole('region', { name: /Buy on/ })).toBeTruthy();
  fireEvent.click(openLots().getByRole('button', { name: 'Open sale entry' }));
  expect(screen.getByRole('region', { name: /Sell on/ })).toBeTruthy();
});

it('opens a filtered-out sale from the tax warnings and keeps the selected tax year', () => {
  const accountId = story.scenarios.trades.krakenAccountId;
  const workspace = {
    ...story.workspace,
    trades: { ...story.workspace.trades!, entries: [] },
  };
  const result = addTradeDrafts(
    workspace,
    [
      {
        kind: 'sell',
        sats: 1200,
        fiatCurrency: 'EUR',
        fiatAmount: 30,
        occurredAt: '2024-01-10',
        externalRef: 'sample-sale',
        source: 'fixture',
      },
      {
        kind: 'buy',
        sats: 5000,
        fiatCurrency: 'EUR',
        fiatAmount: 100,
        occurredAt: '2025-01-01',
        source: 'fixture',
      },
    ],
    { accountId },
  );
  mount(result.workspace);
  fireEvent.change(within(screen.getByRole('group', { name: 'Filters' })).getByLabelText('Type'), {
    target: { value: 'buy' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'View tax year 2024' }));
  const warning = screen.getByRole('region', { name: /Sold more than bought/ });
  fireEvent.click(within(warning).getByRole('button', { name: /Edit .*sample-sale/ }));
  const editor = screen.getByRole('region', { name: /Sell on 2024-01-10/ });
  expect(editor.contains(document.activeElement)).toBe(true);
  expect(within(editor).getByDisplayValue('sample-sale')).toBeTruthy();
  const report = within(screen.getByRole('region', { name: 'German FIFO report' }));
  expect(report.getByLabelText('Tax year')).toHaveProperty('value', '2024');
});

it('keeps both venue movements and their reported addresses visible before wallet assignment', () => {
  const accountId = story.scenarios.trades.krakenAccountId;
  const workspace = {
    ...story.workspace,
    wallets: { ...story.workspace.wallets, definitions: [] },
    trades: { ...story.workspace.trades!, entries: [] },
  };
  const csv = [
    'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address',
    'UTC,2024-01-01,10:00:00,deposit,BTC,0.01,,,,,,,Completed,dep,reported-deposit-address',
    'UTC,2024-01-02,10:00:00,withdrawal,BTC,-0.004,,,,,,,Completed,out,reported-withdrawal-address',
    'UTC,2024-01-03,10:00:00,deposit,EUR,250,,,,,,,Completed,bank-in,',
  ].join('\n');
  const imported = addTradeDrafts(workspace, bitvavoImporter.parse(csv).drafts, { accountId });
  expect(imported.added).toHaveLength(3);
  const ledger = buildTradeLedger(imported.workspace, undefined);
  const accounts = venueAccountSummaries(imported.workspace, ledger.rows, undefined);
  expect(
    accounts
      .find(({ account }) => account.id === accountId)
      ?.movements.map((movement) => movement.sats),
  ).toEqual(expect.arrayContaining([1000000, -400000]));
  // Deposits and withdrawals neither add nor remove bitcoin for tax.
  const fifo = computeLedgerLots(imported.workspace, ledger.rows, accounts, undefined, 'fifo');
  expect(fifo.open).toEqual([]);
  expect(fifo.review).toEqual([]);
  expect(fifo.disposals).toEqual([]);
  mount(imported.workspace);
  const deposit = screen.getByText('reported-deposit-address').closest('tr')!;
  expect(within(deposit).getByText(/^From /)).toBeTruthy();
  expect(within(deposit).getByText(/Destination Kraken/)).toBeTruthy();
  const withdrawal = screen.getByText('reported-withdrawal-address').closest('tr')!;
  expect(within(withdrawal).getByText('Destination Still yours')).toBeTruthy();
  expect(within(withdrawal).getByText(/From Kraken/)).toBeTruthy();
  const type = within(screen.getByRole('group', { name: 'Filters' })).getByLabelText('Type');
  fireEvent.change(type, { target: { value: 'bank-transfers' } });
  expect(screen.getByRole('cell', { name: 'Fiat deposit' })).toBeTruthy();
  expect(screen.queryByText('reported-withdrawal-address')).toBeNull();
  fireEvent.change(type, { target: { value: 'btc-transfers' } });
  expect(screen.queryByRole('cell', { name: 'Fiat deposit' })).toBeNull();
  expect(screen.getByText('reported-deposit-address')).toBeTruthy();
  const years = within(screen.getByRole('region', { name: 'Tax years' }));
  expect(years.getByRole('button', { name: 'View tax year 2024' })).toBeTruthy();
  const sales = within(screen.getByRole('region', { name: 'Sales in the tax year' }));
  expect(sales.queryByText(/reported-(deposit|withdrawal)-address/)).toBeNull();
  expect(sales.getByText(/No sales recorded/)).toBeTruthy();
});

it('keeps imported trades visible and opens their shared address map on demand in the overview', async () => {
  let workspace = createWorkspace('Statement map fixture', 'testnet4');
  const venues = ['Bitcoin.de', 'Bitvavo'].map((name) => ({ id: crypto.randomUUID(), name }));
  for (const venue of venues)
    workspace = createVenueAccount(workspace, {
      ...venue,
      counterpartyId: crypto.randomUUID(),
      colors: { kyc: '#111111', noKyc: '#222222' },
    });
  const endpoint = address.toBech32(new Uint8Array(20).fill(1), 0, 'tb');
  const wrong = address.toBech32(new Uint8Array(20).fill(2), 0, 'bc');
  const state = mount(workspace);
  async function importCsv(csv: string, i: number, count: number) {
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
    fireEvent.change(screen.getByTestId('trade-import-file'), {
      target: { files: [new File([csv], 'exchange.csv', { type: 'text/csv' })] },
    });
    const target = await screen.findByLabelText('Add to');
    fireEvent.change(target, { target: { value: venues[i].id } });
    fireEvent.click(await screen.findByRole('button', { name: 'Import ' + count }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Import CSV' })).toBeNull());
  }
  await importCsv(
    [
      'Datum;Typ;Währung;BTC vor Gebühr;Menge nach Bitcoin.de-Gebühr;Zu- / Abgang;Referenz;BTC-Adresse',
      '2024-06-01;Auszahlung;BTC;;;-0.02;out;' + endpoint.toUpperCase(),
      '2024-06-02;Auszahlung;BTC;;;-0.01;overlong-address;' + 'x'.repeat(121),
    ].join('\n'),
    0,
    2,
  );
  // The import action keeps row-level feedback accessible in the overview.
  const rejected = await screen.findByRole('dialog', {
    name: 'Rows not added',
  });
  expect(within(rejected).getByText(/overlong-address/)).toBeTruthy();
  fireEvent.click(within(rejected).getByRole('button', { name: /Close/ }));
  expect(screen.queryByRole('navigation', { name: 'Trade views' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Trades overview' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: endpoint })).toBeNull();
  await importCsv(
    [
      'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address',
      'UTC,2024-06-02,10:00:00,deposit,BTC,0.02,,,,,,,Completed,in,' + endpoint,
      'UTC,2024-06-03,10:00:00,deposit,BTC,0.01,,,,,,,Completed,wrong,' + wrong,
    ].join('\n'),
    1,
    2,
  );
  const openBooking = vi.fn();
  render(
    <StatementAddressList
      workspace={state.current}
      openBooking={openBooking}
      openTransaction={() => {}}
    />,
  );
  await screen.findByRole('button', { name: endpoint });
  const map = within(screen.getByRole('region', { name: 'Address list' }));
  expect(map.getAllByRole('button', { name: endpoint })).toHaveLength(1);
  expect(map.queryByRole('button', { name: wrong })).toBeNull();
  const addressButton = map.getByRole('button', { name: endpoint });
  fireEvent.click(addressButton);
  expect(map.queryByRole('region', { name: 'Address bookings' })).toBeNull();
  fireEvent.click(addressButton);
  const bookings = within(map.getByRole('region', { name: 'Address bookings' }));
  expect(bookings.getByRole('cell', { name: 'Bitcoin.de' })).toBeTruthy();
  expect(bookings.getByRole('cell', { name: 'Bitvavo' })).toBeTruthy();
  fireEvent.change(map.getByLabelText('Exchange or wallet'), {
    target: { value: 'venue:' + venues[1].id },
  });
  expect(bookings.queryByRole('cell', { name: 'Bitcoin.de' })).toBeNull();
  fireEvent.click(map.getByText(/Bookings without a valid address/));
  expect(map.getByText(wrong)).toBeTruthy();
  expect(state.undoSteps).toBe(2);
  expect(Object.keys(state.current.chainData.transactions)).toHaveLength(0);
  fireEvent.click(bookings.getByRole('button', { name: 'in' }));
  expect(openBooking).toHaveBeenCalledWith(
    state.current.trades!.entries.find((entry) => entry.externalRef === 'in')!.id,
  );
});

it('treats a withdrawal as still yours until it is marked as sent to someone else, then as a sale at the market price', () => {
  const base = createWorkspace('Withdrawal fixture', 'testnet4');
  const venue = {
    id: crypto.randomUUID(),
    name: 'Example venue',
    counterpartyId: crypto.randomUUID(),
    colors: { kyc: '#111111', noKyc: '#222222' },
  };
  const seed = createVenueAccount(base, venue);
  const entries = [
    {
      id: crypto.randomUUID(),
      source: 'bitvavo',
      kind: 'buy' as const,
      occurredAt: '2024-01-01',
      sats: 1_000_000,
      fiatCurrency: 'EUR' as const,
      fiatAmount: 400,
      externalRef: 'sample-buy',
      accountId: venue.id,
    },
    {
      id: crypto.randomUUID(),
      source: 'bitvavo',
      kind: 'withdrawal' as const,
      occurredAt: '2024-03-01',
      sats: 500_000,
      externalRef: 'sample-withdrawal',
      accountId: venue.id,
    },
  ];
  const state = mount({ ...seed, trades: { ...seed.trades!, entries } });
  const row = () =>
    screen.getByText('sample-withdrawal', { selector: '.trade-ref' }).closest('tr')!;
  expect(within(row()).getByText('Destination Still yours')).toBeTruthy();
  const tax = within(screen.getByRole('region', { name: 'Tax' }));
  expect(tax.getByText(/No sales within one year/)).toBeTruthy();
  const sent = within(row()).getByRole('checkbox', { name: 'Sent to someone else' });
  expect((sent as HTMLInputElement).checked).toBe(false);
  fireEvent.click(sent);
  expect(state.undoSteps).toBe(1);
  const marked = () => state.current.trades!.entries.find((e) => e.id === entries[1].id)!;
  expect(marked().sentToSomeoneElse).toBe(true);
  expect(state.current.annotations.ownWallets ?? []).toEqual([]);
  expect(within(row()).getByText('Destination Someone else')).toBeTruthy();
  const priceAt = () => 60_000;
  const ledger = buildTradeLedger(state.current, undefined, priceAt);
  const lots = computeLedgerLots(state.current, ledger.rows, [], undefined, 'fifo', priceAt);
  expect(lots.disposals.map((d) => [d.eventId, d.sats, d.proceeds, d.cost])).toEqual([
    [entries[1].id, 500_000, 300, 200],
  ]);
  fireEvent.click(within(row()).getByRole('checkbox', { name: 'Sent to someone else' }));
  expect(marked().sentToSomeoneElse).toBe(false);
  expect(within(row()).getByText('Destination Still yours')).toBeTruthy();
});

it('collapses and remembers the overview and tax sheets, and a section link opens its sheet', () => {
  const state = mount(story.workspace);
  const toggle = (name: string) =>
    within(screen.getByRole('region', { name })).getByRole('button', { name });
  const content = (name: string) =>
    document.getElementById(toggle(name).getAttribute('aria-controls')!)!;
  for (const name of ['Trades overview', 'Tax']) {
    expect(toggle(name).getAttribute('aria-expanded')).toBe('true');
    expect(content(name).hidden).toBe(false);
  }
  fireEvent.click(toggle('Tax'));
  expect(toggle('Tax').getAttribute('aria-expanded')).toBe('false');
  expect(content('Tax').hidden).toBe(true);
  expect(content('Trades overview').hidden).toBe(false);
  expect(state.current.view.trades).toEqual({ collapsed: ['tax'] });
  expect(state.undoSteps).toBe(0);
  // The section link opens a collapsed sheet.
  const links = within(screen.getByRole('navigation', { name: 'Buys & sells' }));
  fireEvent.click(links.getByRole('link', { name: 'Tax' }));
  expect(content('Tax').hidden).toBe(false);
  expect(state.current.view.trades).toBeUndefined();
  // The choice is part of the workspace view, so a remount shows it again.
  fireEvent.click(toggle('Trades overview'));
  const saved = state.current;
  cleanup();
  mount(saved);
  expect(toggle('Trades overview').getAttribute('aria-expanded')).toBe('false');
  expect(content('Trades overview').hidden).toBe(true);
  expect(toggle('Tax').getAttribute('aria-expanded')).toBe('true');
});

it('shows a withdrawal to an address marked not yours as sent to someone else, and lets the withdrawal override it', () => {
  const venue = {
    id: crypto.randomUUID(),
    name: 'Example venue',
    counterpartyId: crypto.randomUUID(),
    colors: { kyc: '#111111', noKyc: '#222222' },
  };
  const recipient = address.toBech32(new Uint8Array(20).fill(31), 0, 'tb');
  const withdrawal = {
    id: crypto.randomUUID(),
    source: 'bitvavo',
    kind: 'withdrawal' as const,
    occurredAt: '2024-03-01',
    sats: 500_000,
    externalRef: 'sample-withdrawal',
    accountId: venue.id,
    address: recipient,
  };
  const seed = createVenueAccount(createWorkspace('Withdrawal fixture', 'testnet4'), venue);
  const state = mount(
    setAddressOwnership(
      { ...seed, trades: { ...seed.trades!, entries: [withdrawal] } },
      [recipient],
      'rejected',
    ),
  );
  const sent = () =>
    within(
      screen.getByText('sample-withdrawal', { selector: '.trade-ref' }).closest('tr')!,
    ).getByRole<HTMLInputElement>('checkbox', { name: 'Sent to someone else' });
  const owner = () =>
    buildTradeLedger(state.current, undefined).rows.find((row) => row.id === withdrawal.id)
      ?.withdrawalOwner;
  expect(sent().checked).toBe(true);
  expect(owner()).toBe('rejected');
  fireEvent.click(sent());
  expect(state.current.trades!.entries[0].sentToSomeoneElse).toBe(false);
  expect(sent().checked).toBe(false);
  expect(owner()).toBeUndefined();
  expect(state.current.annotations.ownWallets).toHaveLength(1);
  fireEvent.click(sent());
  expect(state.current.trades!.entries[0].sentToSomeoneElse).toBe(true);
  expect(sent().checked).toBe(true);
});

it('charts FIFO sale profit across filtered-out buys, including losses, break-even and incomplete months', () => {
  const empty = createWorkspace('Profit chart fixture', 'testnet4');
  const account = {
    id: crypto.randomUUID(),
    counterpartyId: crypto.randomUUID(),
    name: 'Venue',
    colors: { kyc: '#111111', noKyc: '#222222' },
  };
  const seed = createVenueAccount(empty, account);
  const booking = (
    kind: 'buy' | 'sell',
    occurredAt: string,
    sats: number,
    fiatAmount?: number,
  ) => ({
    id: crypto.randomUUID(),
    kind,
    source: 'csv',
    accountId: account.id,
    occurredAt,
    sats,
    fiatCurrency: 'EUR' as const,
    fiatAmount,
  });
  const entries = [
    booking('buy', '2022-01-12', 400, 200),
    booking('sell', '2024-01-12', 100, 90),
    booking('sell', '2024-03-15', 100, 30),
    booking('sell', '2024-04-18', 100, 50),
    booking('sell', '2024-05-06', 100, 65),
    booking('sell', '2024-05-07', 100, 75),
    booking('buy', '2025-01-01', 200, 100),
    booking('sell', '2025-02-01', 100, 70),
    booking('sell', '2025-03-01', 100, 40),
    booking('sell', '2026-03-01', 50),
  ];
  mount({ ...seed, trades: { ...seed.trades!, entries } });
  const filters = within(screen.getByRole('group', { name: 'Filters' }));
  fireEvent.change(filters.getByLabelText('Type'), { target: { value: 'sell' } });
  const chart = within(screen.getByRole('figure', { name: 'Profit or loss on BTC sales' }));
  const year = chart.getByRole('button', { name: '2024', expanded: false });
  expect(chart.queryByRole('row', { name: /January/ })).toBeNull();
  // The last 2024 sale exceeds the purchases and counts with cost 0.
  expect(chart.getByRole('row', { name: /2024/ }).textContent).toContain('€110.00');
  expect(chart.getByRole('row', { name: /2025/ }).textContent).toContain('€10.00');
  const unknown = chart.getByRole('row', { name: /2026/ });
  expect(unknown.textContent).toContain('Enter the sale proceeds in EUR.');
  expect(unknown.textContent).not.toContain('€0.00');
  const incomplete = within(unknown).getByText('Show incomplete sales').closest('details')!;
  fireEvent.click(within(incomplete).getByText('Show incomplete sales'));
  fireEvent.click(within(incomplete).getAllByRole('button')[0]);
  expect(document.querySelector('[id^="trade-editor-"]')).toBeTruthy();
  fireEvent.click(year);
  expect(chart.getByRole('row', { name: /January/ }).textContent).toContain('€40.00');
  expect(chart.getByRole('row', { name: /March/ }).textContent).toContain('-€20.00');
  expect(chart.getByRole('row', { name: /April/ }).textContent).toContain('€0.00');
  const may = chart.getByRole('row', { name: /May/ });
  expect(may.textContent).toContain('€90.00');
  expect(may.textContent).not.toContain('unresolved');
  fireEvent.click(year);
  expect(chart.queryByRole('row', { name: /January/ })).toBeNull();
  fireEvent.change(filters.getByLabelText('Type'), { target: { value: 'buy' } });
  expect(chart.queryByRole('row')).toBeNull();
  expect(chart.getByText('No BTC sales in the current selection.')).toBeTruthy();
});

it('calculates sales across exchanges without asking about transfers between them', () => {
  let w = createWorkspace('Exchange statements', 'testnet4');
  const a = crypto.randomUUID(),
    b = crypto.randomUUID();
  for (const [id, name] of [
    [a, 'Source'],
    [b, 'Destination'],
  ])
    w = createVenueAccount(w, {
      id,
      name,
      counterpartyId: crypto.randomUUID(),
      colors: { kyc: '#111111', noKyc: '#222222' },
    });
  const addr = address.toBech32(new Uint8Array(20).fill(1), 0, 'tb');
  const entries = [
    {
      kind: 'buy',
      occurredAt: '2024-06-01',
      sats: 10000,
      fiatAmount: 100,
      accountId: a,
      source: 'bitcoin-de',
    },
    {
      kind: 'withdrawal',
      occurredAt: '2024-07-01',
      sats: 10000,
      accountId: a,
      source: 'bitcoin-de',
      address: addr,
    },
    { kind: 'deposit', occurredAt: '2024-07-02', sats: 10000, accountId: b, source: 'bitvavo' },
    {
      kind: 'sell',
      occurredAt: '2025-02-01',
      sats: 10000,
      fiatAmount: 150,
      accountId: b,
      source: 'bitvavo',
    },
  ] as const;
  w = {
    ...w,
    trades: { ...w.trades!, entries: entries.map((e) => ({ ...e, id: crypto.randomUUID() })) },
  };
  const state = mount(w);
  const tax = within(screen.getByRole('region', { name: 'Tax' }));
  const year = tax.getByRole('button', { name: 'View tax year 2025' }).closest('tr')!;
  expect(year.textContent).toContain('€50.00 profit');
  expect(tax.queryByRole('button', { name: /question|confirm|answer/i })).toBeNull();
  expect(tax.getByText('Annual calculation under §23')).toBeTruthy();
  expect(state.undoSteps).toBe(0);
});

it('offers the German calendar year of a New Year trade in the year filter and finds it there', () => {
  const workspace = {
    ...story.workspace,
    trades: { ...story.workspace.trades!, entries: [] },
  };
  const result = addTradeDrafts(
    workspace,
    [
      {
        kind: 'buy',
        sats: 5000,
        fiatCurrency: 'EUR',
        fiatAmount: 100,
        // 00:30 on January 1 in Berlin, still the previous year in UTC.
        occurredAt: '2023-12-31T23:30:00.000Z',
        externalRef: 'new-year-buy',
        source: 'fixture',
      },
    ],
    { accountId: story.scenarios.trades.krakenAccountId },
  );
  mount(result.workspace);
  const year = within(screen.getByRole('group', { name: 'Filters' })).getByLabelText('Year');
  const options = within(year)
    .getAllByRole('option')
    .map((option) => option.textContent);
  expect(options).toContain('2024');
  expect(options).not.toContain('2023');
  fireEvent.change(year, { target: { value: '2024' } });
  const ledger = within(screen.getAllByRole('table')[0]);
  expect(ledger.getAllByRole('button', { name: /Edit/ })).toHaveLength(1);
});
