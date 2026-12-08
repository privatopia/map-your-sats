// @vitest-environment jsdom
import { createElement, useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { buildTradeLedger, type PriceAt } from '../../../../Core/Workspace/Trades/ledger';
import { computeLedgerLots } from '../../../../Core/Workspace/Trades/ledgerLots';
import {
  createVenueAccount,
  saveTrade,
  setCostBasisMethod,
} from '../../../../Core/Workspace/Trades/tradeEdits';
import type { Trade } from '../../../../Core/Workspace/Trades/tradeRecords';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { TradesWorkbenchView } from './TradesWorkbench';

afterEach(cleanup);

const downloads = vi.hoisted(() => [] as string[]);
vi.mock('../../../../Core/Browser/download', () => ({
  download: (_name: string, content: string) => downloads.push(content),
}));

const ACCOUNT = '60000000-0000-4000-8000-000000000801';
const id = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function workspaceWith(trades: Omit<Trade, 'accountId'>[]): Workspace {
  let workspace = createVenueAccount(createWorkspace('Tax questions fixture', 'testnet4'), {
    id: ACCOUNT,
    name: 'Example venue',
    counterpartyId: id(900),
    colors: { kyc: '#444444', noKyc: '#888888' },
  });
  // Imported trades: German FIFO leaves out trades entered by hand.
  for (const trade of trades)
    workspace = saveTrade(workspace, { source: 'csv', ...trade, accountId: ACCOUNT });
  return workspace;
}

/** The view over live state; undo steps are counted as the session counts them. `apply`
 * changes the workspace from outside the view, as another workbench or an import would. */
function mount(initial: Workspace, priceAt?: PriceAt) {
  const state = {
    current: initial,
    undoSteps: 0,
    apply: (_update: (workspace: Workspace) => Workspace) => {},
  };
  function Host() {
    const [workspace, setWorkspace] = useState(initial);
    const change = (update: (workspace: Workspace) => Workspace) =>
      setWorkspace((current) => {
        const next = update(current);
        if (next !== current && next !== state.current) state.undoSteps++;
        state.current = next;
        return next;
      });
    useEffect(() => {
      state.apply = (update) => act(() => change(update));
    });
    return createElement(TradesWorkbenchView, {
      workspace,
      shown: true,
      active: true,
      priceAt,
      onChange: change,
      onNotice: () => {},
      onOpenRecord: () => {},
    });
  }
  render(createElement(Host));
  return state;
}

const tradeOf = (state: { current: Workspace }, tradeId: string) =>
  state.current.trades!.entries.find((trade) => trade.id === tradeId)!;
const questions = () => screen.queryByRole('region', { name: /Questions/ });
const yearRow = (year: number) =>
  screen.getByRole('button', { name: `View tax year ${year}` }).closest('tr')!;

// 0.1 BTC bought on 2024-01-10 and 0.05 BTC sold on 2024-03-01, neither with a EUR value.
const unvalued = () =>
  workspaceWith([
    { id: id(1), kind: 'buy', occurredAt: '2024-01-10', sats: 10_000_000 },
    { id: id(2), kind: 'sell', occurredAt: '2024-03-01', sats: 5_000_000 },
  ]);
const prices: PriceAt = (date) => (date.getUTCMonth() === 0 ? 40_000 : 60_000);

it('asks for missing EUR values with the market price as proposal and marks the year meanwhile', () => {
  mount(unvalued(), prices);
  const block = within(questions()!);
  const items = block.getAllByRole('listitem');
  expect(items).toHaveLength(2);
  expect(items[0].textContent).toContain('€4,000.00');
  expect(items[0].textContent).toContain('€40,000');
  expect(items[1].textContent).toContain('€3,000.00');
  // The calculation already uses the proposals: €3,000 proceeds less €2,000 cost.
  expect(yearRow(2024).textContent).toContain('€1,000.00 profit');
  expect(yearRow(2024).textContent).toMatch(/market price used/i);
});

it('accepts the market price for all bookings in one undo step and freezes the values', () => {
  const state = mount(unvalued(), prices);
  fireEvent.click(within(questions()!).getByRole('button', { name: /for all \(2\)/ }));
  expect(state.undoSteps).toBe(1);
  expect(tradeOf(state, id(1))).toMatchObject({
    fiatAmount: 4000,
    fiatCurrency: 'EUR',
    fiatAmountSource: 'market-price',
  });
  expect(tradeOf(state, id(2))).toMatchObject({
    fiatAmount: 3000,
    fiatAmountSource: 'market-price',
  });
  expect(questions()).toBeNull();
  expect(yearRow(2024).textContent).not.toMatch(/market price used/i);
  // A later price change no longer moves the result.
  const { rows } = buildTradeLedger(state.current, undefined, () => 1);
  const lots = computeLedgerLots(state.current, rows, [], undefined, 'fifo', () => 1);
  expect(lots.disposals[0]).toMatchObject({ proceeds: 3000, cost: 2000, gain: 1000 });
  expect(lots.marketPriced).toEqual([]);
});

it('stores one accepted market price and uses an entered amount in FIFO', () => {
  const state = mount(unvalued(), prices);
  const [buy] = within(questions()!).getAllByRole('listitem');
  fireEvent.click(within(buy).getByRole('button', { name: 'Use market price' }));
  expect(tradeOf(state, id(1))).toMatchObject({
    fiatAmount: 4000,
    fiatAmountSource: 'market-price',
  });
  expect(state.undoSteps).toBe(1);

  const [sale] = within(questions()!).getAllByRole('listitem');
  fireEvent.click(within(sale).getByRole('button', { name: 'Enter amount' }));
  const input = within(sale).getByRole('textbox');
  fireEvent.change(input, { target: { value: '12.345' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(within(sale).getByRole('alert')).toBeTruthy();
  expect(tradeOf(state, id(2)).fiatAmount).toBeUndefined();
  fireEvent.change(input, { target: { value: '3500,50' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(tradeOf(state, id(2))).toMatchObject({ fiatAmount: 3500.5, fiatAmountSource: 'entered' });
  expect(questions()).toBeNull();
  expect(yearRow(2024).textContent).toContain('€1,500.50 profit');
});

it('requires an amount when no market price covers the day and leaves the result unknown', () => {
  const state = mount(unvalued(), (date) => (date.getUTCMonth() === 0 ? 40_000 : undefined));
  const [, sale] = within(questions()!).getAllByRole('listitem');
  expect(within(sale).queryByRole('button', { name: 'Use market price' })).toBeNull();
  expect(yearRow(2024).textContent).toContain('Amount unknown');
  fireEvent.change(within(sale).getByRole('textbox'), { target: { value: '2500' } });
  fireEvent.click(within(sale).getByRole('button', { name: 'Save' }));
  expect(tradeOf(state, id(2))).toMatchObject({ fiatAmount: 2500, fiatAmountSource: 'entered' });
  // The buy still uses its market price and is marked.
  expect(yearRow(2024).textContent).toContain('€500.00 profit');
  expect(yearRow(2024).textContent).toMatch(/market price used/i);
});

const oversold = () =>
  workspaceWith([
    {
      id: id(1),
      kind: 'buy',
      occurredAt: '2024-01-10',
      sats: 5_000_000,
      fiatAmount: 1000,
    },
    {
      id: id(2),
      kind: 'sell',
      occurredAt: '2024-06-01',
      sats: 8_000_000,
      fiatAmount: 4000,
    },
  ]);
const uncovered = () => screen.queryByRole('region', { name: /Sold more than bought/ });

it('warns about a sale only when it exceeds the purchases before it', () => {
  mount(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: '2024-01-10',
        sats: 8_000_000,
        fiatAmount: 1000,
      },
      {
        id: id(2),
        kind: 'sell',
        occurredAt: '2024-06-01',
        sats: 8_000_000,
        fiatAmount: 4000,
      },
    ]),
  );
  expect(uncovered()).toBeNull();
  cleanup();
  mount(oversold());
  const warning = uncovered()!;
  expect(warning.textContent?.replace(/\s/g, '')).toContain('0.03000000BTC');
  expect(within(yearRow(2024)).getByRole('img', { name: /Sold more than bought/ })).toBeTruthy();
  // Until answered: cost 0 within one year. €2,500 for 0.05 less €1,000, plus €1,500.
  expect(yearRow(2024).textContent).toContain('€3,000.00 profit');
});

it('enters a purchase for the uncovered BTC, which changes the gain and holding period', () => {
  const state = mount(oversold());
  fireEvent.click(within(uncovered()!).getByRole('button', { name: 'Enter the purchase' }));
  const form = within(uncovered()!);
  fireEvent.change(form.getByLabelText('Purchase date'), { target: { value: '2024-07-01' } });
  fireEvent.change(form.getByLabelText(/Total cost/), { target: { value: '600' } });
  fireEvent.click(form.getByRole('button', { name: 'Save purchase' }));
  expect(form.getByRole('alert')).toBeTruthy();
  expect(state.current.trades!.entries).toHaveLength(2);

  fireEvent.change(form.getByLabelText('Purchase date'), { target: { value: '2023-01-02' } });
  fireEvent.click(form.getByRole('button', { name: 'Save purchase' }));
  expect(state.undoSteps).toBe(1);
  const added = state.current.trades!.entries[2];
  expect(added).toMatchObject({
    kind: 'buy',
    occurredAt: '2023-01-02',
    sats: 3_000_000,
    fiatAmount: 600,
    source: 'manual',
  });
  expect(uncovered()).toBeNull();
  // FIFO now sells the 2023 purchase first, held over one year; the rest is the 2024 buy.
  const { rows } = buildTradeLedger(state.current, undefined);
  expect(rows.find((row) => row.id === added.id)?.issues).toEqual([]);
  const lots = computeLedgerLots(state.current, rows, [], undefined, 'fifo');
  expect(lots.disposals[0].slices).toMatchObject([
    { lotId: added.id, sats: 3_000_000, cost: 600, heldOverOneYear: true },
    { lotId: id(1), sats: 5_000_000, cost: 1000, heldOverOneYear: false },
  ]);
  expect(yearRow(2024).textContent).toContain('€1,500.00 profit');
});

it('collapses an acknowledged uncovered sale to a note', () => {
  const state = mount(oversold());
  fireEvent.click(within(uncovered()!).getByRole('button', { name: 'Count with purchase cost 0' }));
  expect(tradeOf(state, id(2)).uncoveredAcknowledged).toBe(true);
  expect(state.undoSteps).toBe(1);
  expect(uncovered()).toBeNull();
  expect(within(yearRow(2024)).queryByRole('img')).toBeNull();
  expect(screen.getByText(/Notes on the calculation \(1\)/)).toBeTruthy();
  expect(yearRow(2024).textContent).toContain('€3,000.00 profit');
});

it('opens the CSV import from an uncovered sale without storing an answer', () => {
  const state = mount(oversold());
  fireEvent.click(within(uncovered()!).getByRole('button', { name: 'Import the missing CSV' }));
  expect(screen.getByRole('dialog', { name: 'Import CSV' })).toBeTruthy();
  expect(state.undoSteps).toBe(0);
});

it('marks a year with a sale of unknown BTC amount as incomplete in the overview', () => {
  mount(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: '2024-01-10',
        sats: 10_000_000,
        fiatAmount: 1000,
      },
      { id: id(2), kind: 'sell', occurredAt: '2024-03-01', fiatAmount: 500 },
    ]),
  );
  expect(yearRow(2024).textContent).not.toMatch(/No sales within one year/);
  expect(yearRow(2024).textContent).toMatch(/Result incomplete/);
  cleanup();
  mount(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: '2024-01-10',
        sats: 10_000_000,
        fiatAmount: 1000,
      },
      { id: id(2), kind: 'sell', occurredAt: '2024-03-01', fiatAmount: 500 },
      {
        id: id(3),
        kind: 'sell',
        occurredAt: '2024-04-01',
        sats: 5_000_000,
        fiatAmount: 800,
      },
    ]),
  );
  // The known gain stays visible, marked as partial.
  expect(yearRow(2024).textContent).toContain('€300.00 profit');
  expect(yearRow(2024).textContent).toMatch(/Result incomplete/);
});

it('corrects and clears a confirmed EUR value of a trade in another currency', () => {
  const state = mount(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: '2024-01-10',
        sats: 10_000_000,
        fiatAmount: 1000,
        fiatCurrency: 'USD',
        eurValue: 900,
        fiatAmountSource: 'market-price',
      },
    ]),
  );
  const row = screen.getAllByRole('row').find((entry) => within(entry).queryByText(/\$1,000/))!;
  fireEvent.click(within(row).getByRole('button', { name: /Edit buy/ }));
  const field = screen.getByRole('textbox', { name: 'Value in EUR' }) as HTMLInputElement;
  expect(field.value).toMatch(/^900/);
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: '850' } });
  fireEvent.blur(field);
  expect(tradeOf(state, id(1))).toMatchObject({
    fiatAmount: 1000,
    fiatCurrency: 'USD',
    eurValue: 850,
    // Typed over the confirmed market price, the value is the user's own entry.
    fiatAmountSource: 'entered',
  });
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: '' } });
  fireEvent.blur(field);
  expect(tradeOf(state, id(1)).eurValue).toBeUndefined();
  // Cleared, the EUR value is a question again.
  expect(questions()).toBeTruthy();
});

it('shows a withdrawal sent to someone else beside the sales of its year', () => {
  mount(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: '2024-01-10',
        sats: 10_000_000,
        fiatAmount: 4000,
      },
      {
        id: id(2),
        kind: 'withdrawal',
        occurredAt: '2024-03-01T10:00:00Z',
        sats: 2_000_000,
        sentToSomeoneElse: true,
      },
    ]),
    () => 60_000,
  );
  // €1,200 at the market price less €800 cost; no sale in the year.
  expect(yearRow(2024).textContent).toContain('No sales within one year');
  expect(yearRow(2024).textContent).toContain('Other disposals: €400.00 profit');
  const lots = screen.getByText('Other disposals (1 lot)').closest('details')!;
  expect(lots.open).toBe(true);
});

/** The §23 annual calculation of the selected year, opened. */
function annualCalculation() {
  const summary = screen.getByText('Annual calculation under §23').closest('summary')!;
  const details = summary.closest('details')!;
  if (!details.open) fireEvent.click(summary);
  return { summary, details };
}

it('marks the annual result provisional while a market price or cost 0 waits for an answer', () => {
  mount(unvalued(), prices);
  expect(annualCalculation().summary.textContent).toMatch(/provisional/i);
  fireEvent.click(within(questions()!).getByRole('button', { name: /for all \(2\)/ }));
  expect(annualCalculation().summary.textContent).not.toMatch(/provisional/i);
  cleanup();

  mount(oversold());
  expect(annualCalculation().summary.textContent).toMatch(/provisional/i);
  fireEvent.click(within(uncovered()!).getByRole('button', { name: 'Count with purchase cost 0' }));
  // Accepted cost 0 is an answer: the same result is no longer provisional.
  expect(annualCalculation().summary.textContent).not.toMatch(/provisional/i);
  expect(yearRow(2024).textContent).toContain('€3,000.00 profit');
});

it('exports the year with the accepted cost 0 and the venue by name', () => {
  mount(oversold());
  const exportYear = () => {
    fireEvent.click(screen.getByRole('button', { name: /Export unencrypted FIFO CSV/ }));
    return downloads.at(-1)!;
  };
  expect(exportYear()).toContain('Cost 0 assumed: awaiting answer');
  fireEvent.click(within(uncovered()!).getByRole('button', { name: 'Count with purchase cost 0' }));
  const csv = exportYear();
  expect(csv).toContain('Cost 0 accepted by user');
  expect(csv).not.toContain('awaiting answer');
  expect(csv).toContain(',Example venue,');
  expect(csv).not.toContain('account:' + ACCOUNT); // FIFO step by step exports the same answer.
  fireEvent.click(screen.getByRole('button', { name: /Show FIFO step by step/ }));
  const steps = within(screen.getByRole('dialog', { name: /FIFO step by step/ }));
  fireEvent.click(steps.getByRole('button', { name: /Download unencrypted CSV/ }));
  expect(downloads.at(-1)).toContain('Cost 0 accepted by user');
});

// 0.1 BTC bought at €40,000 per BTC; 0.05 BTC sold for €3,000 with a 0.001 BTC fee; 0.01 BTC
// sent to someone else at €60,000. Bought in 2022, everything is held over one year.
const withFees = (bought = '2024-01-10') =>
  setCostBasisMethod(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: bought,
        sats: 10_000_000,
        fiatAmount: 4000,
      },
      {
        id: id(2),
        kind: 'sell',
        occurredAt: '2024-03-01',
        sats: 5_000_000,
        fiatAmount: 3000,
        feeCurrency: 'BTC',
        feeAmount: 100_000,
      },
      {
        id: id(3),
        kind: 'withdrawal',
        occurredAt: '2024-04-01T10:00:00Z',
        sats: 1_000_000,
        sentToSomeoneElse: true,
      },
    ]),
    'fifo',
  );

it("includes a sale's own BTC fee in its result so sales and other disposals add up to the year", () => {
  mount(withFees(), () => 60_000);
  // Sale: €3,000 less the €60 fee, less €2,000 cost = €940; its fee: €60 less €40 cost = €20.
  expect(yearRow(2024).textContent).toContain('€960.00 profit');
  // Sent: €600 at the market price less €400 cost.
  expect(yearRow(2024).textContent).toContain('Other disposals: €200.00 profit');
  const report = within(screen.getByRole('region', { name: 'German FIFO report' }));
  const sale = report.getByRole('region', { name: 'Sales in the tax year' });
  expect(sale.textContent).toContain('€960.00 profit');
  expect(annualCalculation().details.textContent).toContain('€1,160.00 profit');
  const chart = within(screen.getByRole('figure', { name: 'Profit or loss on BTC sales' }));
  expect(chart.getByRole('row', { name: /2024/ }).textContent).toContain('€960.00');
});

it('counts a separately booked BTC fee tied to a sale in that sale, like a fee on the sale', () => {
  const at = '2024-03-01T10:00:00Z';
  mount(
    setCostBasisMethod(
      workspaceWith([
        {
          id: id(1),
          kind: 'buy',
          occurredAt: '2024-01-10',
          sats: 10_000_000,
          fiatAmount: 4000,
        },
        {
          id: id(2),
          kind: 'sell',
          occurredAt: at,
          sats: 5_000_000,
          fiatAmount: 3000,
        },
        {
          id: id(4),
          kind: 'fee',
          occurredAt: at,
          sats: 100_000,
          feeCurrency: 'BTC',
          feeAmount: 100_000,
        },
        {
          id: id(3),
          kind: 'withdrawal',
          occurredAt: '2024-04-01T10:00:00Z',
          sats: 1_000_000,
          sentToSomeoneElse: true,
        },
      ]),
      'fifo',
    ),
    () => 60_000,
  );
  // As with the fee on the sale: €940 for the sale and €20 for its fee; the fee booking is no
  // other disposal, only the BTC sent is.
  expect(yearRow(2024).textContent).toContain('€960.00 profit');
  expect(yearRow(2024).textContent).toContain('Other disposals: €200.00 profit');
  const report = within(screen.getByRole('region', { name: 'German FIFO report' }));
  const sale = within(report.getByRole('region', { name: 'Sales in the tax year' }));
  expect(sale.getByText(/€960\.00 profit/)).toBeTruthy();
  expect(sale.getAllByRole('listitem')).toHaveLength(2);
  expect(report.getByText('Other disposals (1 lot)')).toBeTruthy();
  const chart = within(screen.getByRole('figure', { name: 'Profit or loss on BTC sales' }));
  expect(chart.getByRole('row', { name: /2024/ }).textContent).toContain('€960.00');
});

it('counts only sold BTC as sold after one year, not BTC fees or BTC sent to someone else', () => {
  mount(withFees('2022-01-10'), () => 60_000);
  const kpi = screen.getByText('Sold after one year').closest('div')!;
  expect(kpi.querySelector('dd')!.textContent?.replace(/\s/g, '')).toContain('0.05000000BTC');
});

it('lists a fee booking tied to no trade with its EUR amount', async () => {
  mount(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: '2024-01-10',
        sats: 10_000_000,
        fiatAmount: 4000,
      },
      { id: id(5), kind: 'fee', occurredAt: '2024-02-01', feeCurrency: 'EUR', feeAmount: 2.5 },
    ]),
  );
  const notes = screen.getByText(/Notes on the calculation/).closest('details')!;
  fireEvent.click(notes.querySelector('summary')!);
  expect((await within(notes).findByRole('listitem')).textContent).toContain('€2.50');
});

it('asks again for a credit answered before a BTC fee booking was tied to it', () => {
  const at = '2024-02-01T10:00:00Z';
  const state = mount(
    workspaceWith([{ id: id(1), kind: 'rebate-credit', occurredAt: at, sats: 90_000 }]),
    () => 50_000,
  );
  const [credit] = within(questions()!).getAllByRole('listitem');
  fireEvent.click(within(credit).getByRole('button', { name: 'Use market price' }));
  expect(tradeOf(state, id(1))).toMatchObject({ creditBasisEur: 45, creditBasisSats: 90_000 });
  expect(questions()).toBeNull();
  // A fee booking at the credit's account and time is withheld from it: the gross receipt grows.
  state.apply((current) =>
    saveTrade(current, {
      id: id(2),
      kind: 'fee',
      source: 'csv',
      accountId: ACCOUNT,
      occurredAt: at,
      sats: 10_000,
      feeCurrency: 'BTC',
      feeAmount: 10_000,
    }),
  );
  const [again] = within(questions()!).getAllByRole('listitem');
  expect(again.textContent!.replace(/\s/g, '')).toContain('0.00100000BTC');
});

it('leaves a sale entered by hand out of the tax result and lists it in the notes', async () => {
  const trades: Omit<Trade, 'accountId'>[] = [
    { id: id(1), kind: 'buy', occurredAt: '2024-01-10', sats: 10_000_000, fiatAmount: 400 },
    {
      id: id(2),
      kind: 'sell',
      source: undefined,
      occurredAt: '2024-06-01',
      sats: 10_000_000,
      fiatAmount: 1500,
    },
  ];
  mount(workspaceWith(trades));
  expect(yearRow(2024).textContent).toContain('No sales within one year');
  expect(annualCalculation().details.textContent).toMatch(/Tax-free.*€0\.00/i);
  const notes = screen.getByText(/Notes on the calculation \(1\)/).closest('details')!;
  fireEvent.click(notes.querySelector('summary')!);
  expect(await within(notes).findByText(/Entered by hand, not counted for tax/)).toBeTruthy();
  // The sale stays in Buys & sells, and the overview's profit chart keeps it.
  expect(screen.getAllByRole('button', { name: /Edit sell/ }).length).toBeGreaterThan(0);
  const chart = within(screen.getByRole('figure', { name: 'Profit or loss on BTC sales' }));
  expect(chart.getByRole('row', { name: /2024/ }).textContent).toContain('€1,100.00');
  cleanup();
  // Imported, the same sale is taxable.
  mount(workspaceWith(trades.map(({ source: _source, ...trade }) => trade)));
  expect(yearRow(2024).textContent).toContain('€1,100.00 profit');
});

it('asks again for a typed credit basis once a BTC fee booking is tied to the credit', () => {
  const at = '2024-02-01T10:00:00Z';
  const state = mount(
    workspaceWith([{ id: id(1), kind: 'rebate-credit', occurredAt: at, sats: 90_000 }]),
    () => 50_000,
  );
  expect(questions()).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Edit btc rebate/ }));
  const field = screen.getByRole('textbox', { name: 'Acquisition basis (EUR)' });
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: '45' } });
  fireEvent.blur(field);
  // The typed basis covers the credit's gross receipt as it is now.
  expect(tradeOf(state, id(1))).toMatchObject({ creditBasisEur: 45, creditBasisSats: 90_000 });
  expect(questions()).toBeNull();
  state.apply((current) =>
    saveTrade(current, {
      id: id(2),
      kind: 'fee',
      source: 'csv',
      accountId: ACCOUNT,
      occurredAt: at,
      sats: 10_000,
      feeCurrency: 'BTC',
      feeAmount: 10_000,
    }),
  );
  const [again] = within(questions()!).getAllByRole('listitem');
  expect(again.textContent!.replace(/\s/g, '')).toContain('0.00100000BTC');
});
