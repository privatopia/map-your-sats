// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { createVenueAccount, saveTrade } from '../../../../Core/Workspace/Trades/tradeEdits';
import type { PriceAt } from '../../../../Core/Workspace/Trades/ledger';
import type { Trade } from '../../../../Core/Workspace/Trades/tradeRecords';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { TradesWorkbenchView } from './TradesWorkbench';

afterEach(cleanup);

const ACCOUNT = '60000000-0000-4000-8000-000000000801';
const id = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function workspaceWith(trades: Omit<Trade, 'accountId'>[]): Workspace {
  let workspace = createVenueAccount(createWorkspace('FIFO steps fixture', 'testnet4'), {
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

const eur = { fiatCurrency: 'EUR' as const };
// Two purchases and one sale that uses all of the first and half of the second.
const history = () =>
  workspaceWith([
    {
      id: id(1),
      kind: 'buy',
      occurredAt: '2022-01-10',
      sats: 100_000_000,
      fiatAmount: 30_000,
      ...eur,
    },
    {
      id: id(2),
      kind: 'buy',
      occurredAt: '2023-06-01',
      sats: 100_000_000,
      fiatAmount: 20_000,
      ...eur,
    },
    {
      id: id(3),
      kind: 'sell',
      occurredAt: '2023-09-01',
      sats: 150_000_000,
      fiatAmount: 36_000,
      externalRef: 'SALE-REF',
      ...eur,
    },
  ]);

function mount(workspace: Workspace, priceAt?: PriceAt) {
  const view = (prices?: PriceAt) =>
    createElement(TradesWorkbenchView, {
      workspace,
      shown: true,
      active: true,
      onChange: () => {},
      onNotice: () => {},
      onOpenRecord: () => {},
      ...(prices && { priceAt: prices }),
    });
  const { rerender } = render(view(priceAt));
  return { refreshPrices: (prices: PriceAt) => rerender(view(prices)) };
}

/** Trades on consecutive days from `from`, in EUR. */
const days = (from: string, count: number, trade: (n: number, day: string) => Partial<Trade>) =>
  Array.from({ length: count }, (_, n) => {
    const day = new Date(Date.parse(from) + n * 86_400_000).toISOString().slice(0, 10);
    return { id: id(100 + n), occurredAt: day, ...eur, ...trade(n, day) } as Trade;
  });

/** Open FIFO step by step at the sale with this reference in the tax report. */
function jumpToSale(reference: string) {
  const summary = screen
    .getByText(reference, { selector: 'summary *', exact: false })
    .closest('summary')!;
  fireEvent.click(summary);
  fireEvent.click(
    within(summary.parentElement!).getByRole('button', { name: /Show in FIFO steps/ }),
  );
}

const dialog = () => screen.getByRole('dialog', { name: /FIFO step by step/ });
const steps = () => within(dialog()).getAllByRole('heading', { level: 3 });
/** Text without the digit grouping spaces of BTC amounts. */
const text = (element: Element) => element.textContent!.replace(/\s/g, '');

it('shows each buy and sale with the lots used and the pool after it', () => {
  mount(history());
  fireEvent.click(screen.getByRole('button', { name: /Show FIFO step by step/ }));
  expect(steps()).toHaveLength(3);
  const sale = steps()[2].closest('li')!;
  const used = within(sale).getByRole('table', { name: /Lots used/ });
  const usedRows = within(used).getAllByRole('row').slice(1);
  expect(usedRows.map(text)).toEqual([
    expect.stringMatching(/Lot1Usedup.*2022-01-10.*1\.00000000.*€30,000\.00.*€24,000\.00.*/),
    expect.stringMatching(/Lot2.*2023-06-01.*0\.50000000.*€10,000\.00.*€12,000\.00.*€2,000\.00/),
  ]);
  const pool = within(sale).getByRole('table', { name: /Pool after this step/ });
  const poolRows = within(pool).getAllByRole('row').slice(1);
  expect(poolRows).toHaveLength(2);
  expect(text(poolRows[0])).toMatch(/^Lot1.*Usedup$/);
  expect(text(poolRows[1])).toMatch(/Lot2.*0\.50000000.*€10,000\.00.*2024-06-02.*Reduced/);

  fireEvent.change(within(dialog()).getByRole('combobox', { name: /Year/ }), {
    target: { value: '2022' },
  });
  expect(steps()).toHaveLength(1);
  fireEvent.change(within(dialog()).getByRole('combobox', { name: /Year/ }), {
    target: { value: '' },
  });
  fireEvent.click(within(dialog()).getByRole('checkbox', { name: /Only sales/ }));
  expect(steps()).toHaveLength(1);
  expect(text(steps()[0])).toMatch(/Sell/);
});

it('jumps from a sale in the tax report to its step and opens the entry from there', () => {
  mount(history());
  jumpToSale('SALE-REF');
  const target = document.activeElement as HTMLElement;
  expect(dialog().contains(target)).toBe(true);
  expect(text(target)).toMatch(/2023-09-01Sell.*1\.50000000/);
  fireEvent.click(within(target.closest('li')!).getByRole('button', { name: /Open entry/ }));
  expect(screen.queryByRole('dialog', { name: /FIFO step by step/ })).toBeNull();
  expect(screen.getByRole('button', { name: /Close editor/ })).toBeTruthy();
});

it('returns focus to the FIFO launcher when an entry opened from the steps closes', () => {
  mount(history());
  const launcher = screen.getByRole('button', { name: /Show FIFO step by step/ });
  fireEvent.click(launcher);
  fireEvent.click(within(steps()[0].closest('li')!).getByRole('button', { name: /Open entry/ }));
  fireEvent.click(screen.getByRole('button', { name: /Close editor/ }));
  expect(document.activeElement).toBe(launcher);
});

it('opens a late sale on a bounded page that contains it', () => {
  const buys = days('2023-01-01', 120, () => ({ kind: 'buy', sats: 1_000_000, fiatAmount: 200 }));
  mount(
    workspaceWith([
      ...buys,
      {
        id: id(1),
        kind: 'sell',
        occurredAt: '2023-12-20',
        sats: 500_000,
        fiatAmount: 150,
        externalRef: 'LATE-SALE',
        ...eur,
      },
    ]),
  );
  jumpToSale('LATE-SALE');
  expect(steps().length).toBeLessThanOrEqual(50);
  const target = document.activeElement as HTMLElement;
  expect(text(target)).toMatch(/^121.*2023-12-20Sell/);
  fireEvent.click(within(dialog()).getByRole('button', { name: /earlier/ }));
  expect(steps().length).toBeLessThanOrEqual(100);
  expect(text(steps()[0])).toMatch(/^51/);
});

it('keeps the sale highlighted when prices arrive', () => {
  const { refreshPrices } = mount(history());
  jumpToSale('SALE-REF');
  const highlighted = () =>
    [...dialog().querySelectorAll('.fifo-step.is-target h3')].map((step) => text(step));
  expect(highlighted()).toEqual([expect.stringMatching(/2023-09-01Sell/)]);
  refreshPrices(() => 30_000);
  expect(highlighted()).toEqual([expect.stringMatching(/2023-09-01Sell/)]);
});

it('lists the first lots of a large sale and the rest on request', () => {
  const buys = days('2022-01-01', 30, () => ({ kind: 'buy', sats: 1_000_000, fiatAmount: 200 }));
  mount(
    workspaceWith([
      ...buys,
      {
        id: id(1),
        kind: 'sell',
        occurredAt: '2023-06-01',
        sats: 30_000_000,
        fiatAmount: 9_000,
        ...eur,
      },
    ]),
  );
  fireEvent.click(screen.getByRole('button', { name: /Show FIFO step by step/ }));
  fireEvent.click(within(dialog()).getByRole('checkbox', { name: /Only sales/ }));
  const sale = steps()[0].closest('li')!;
  const used = () => within(sale).getAllByRole('table', { name: /Lots used/ })[0];
  expect(within(used()).getAllByRole('row')).toHaveLength(21);
  // The used-up lots are not repeated in the pool, which is now empty.
  expect(within(sale).queryByRole('table', { name: /Pool after this step/ })).toBeNull();
  fireEvent.click(within(sale).getByRole('button', { name: /30/ }));
  expect(within(used()).getAllByRole('row')).toHaveLength(31);
});

it('qualifies costs from an unconfirmed market price and an average of part of the pool', () => {
  mount(
    workspaceWith([
      { id: id(1), kind: 'buy', occurredAt: '2023-01-10', sats: 100_000_000 },
      {
        id: id(2),
        kind: 'sell',
        occurredAt: '2023-03-01',
        sats: 50_000_000,
        fiatAmount: 6_000,
        ...eur,
      },
    ]),
    () => 10_000,
  );
  fireEvent.click(screen.getByRole('button', { name: /Show FIFO step by step/ }));
  const sale = steps()[1].closest('li')!;
  const used = within(sale).getByRole('table', { name: /Lots used/ });
  expect(text(within(used).getAllByRole('row')[1])).toMatch(/€5,000\.00Marketpriceused/);
  expect(text(sale.querySelector('.fifo-step-result')!)).toMatch(/Marketpriceused/);
});

it('asks to confirm the market price used for sale proceeds', () => {
  mount(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: '2023-01-10',
        sats: 100_000_000,
        fiatAmount: 1_000,
        ...eur,
      },
      { id: id(2), kind: 'sell', occurredAt: '2023-03-01', sats: 100_000_000 },
    ]),
    () => 1_200,
  );
  fireEvent.click(screen.getByRole('button', { name: /Show FIFO step by step/ }));
  const result = steps()[1].closest('li')!.querySelector('.fifo-step-result')!;
  expect(text(result)).toMatch(/€200\.00.*Marketpriceused,pleaseconfirm/);
});

it('names the known part of the pool behind its average cost', () => {
  mount(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: '2023-01-10',
        sats: 100_000_000,
        fiatAmount: 20_000,
        ...eur,
      },
      { id: id(2), kind: 'buy', occurredAt: '2023-02-10', sats: 100_000_000 },
    ]),
  );
  fireEvent.click(screen.getByRole('button', { name: /Show FIFO step by step/ }));
  const average = steps()[1].closest('li')!.querySelector('.fifo-step-average')!;
  expect(text(average)).toMatch(/€20,000\.00.*1\.00000000of2\.00000000BTC/);
});

it('does not mark a far-future tax-free date as reached', () => {
  mount(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: '9999-02-01',
        sats: 100_000_000,
        fiatAmount: 1,
        ...eur,
      },
    ]),
  );
  fireEvent.click(screen.getByRole('button', { name: /Show FIFO step by step/ }));
  const pool = within(dialog()).getByRole('table', { name: /Pool after this step/ });
  const row = within(pool).getAllByRole('row')[1];
  expect(text(row)).toMatch(/\+010000-02-02/);
  expect(text(row)).not.toMatch(/reached/);
});

it("shows a withdrawal's network fee with the lots it used, as no disposal", () => {
  mount(
    workspaceWith([
      {
        id: id(1),
        kind: 'buy',
        occurredAt: '2024-01-10',
        sats: 10_000,
        fiatAmount: 5,
        ...eur,
      },
      {
        id: id(2),
        kind: 'buy',
        occurredAt: '2024-01-20',
        sats: 100_000,
        fiatAmount: 60,
        ...eur,
      },
      {
        id: id(3),
        kind: 'withdrawal',
        occurredAt: '2024-02-01T10:00:00Z',
        sats: 50_000,
        feeCurrency: 'BTC',
        feeAmount: 20_000,
      },
    ]),
  );
  fireEvent.click(screen.getByRole('button', { name: /Show FIFO step by step/ }));
  const fee = steps()[2].closest('li')!;
  expect(text(steps()[2])).toMatch(/Networkfee.*0\.00020000/);
  // All of lot 1 (€5) and 0.0001 BTC of lot 2 (€6): no proceeds and no gain.
  const used = within(fee).getByRole('table', { name: /Lots used/ });
  expect(within(used).getAllByRole('row').slice(1).map(text)).toEqual([
    expect.stringMatching(/Lot1Usedup.*0\.00010000.*€5\.00/),
    expect.stringMatching(/Lot2.*0\.00010000.*€6\.00/),
  ]);
  expect(text(fee)).toMatch(/Cost:€11\.00/);
  expect(within(fee).queryByText(/profit|loss/)).toBeNull();
  const pool = within(fee).getByRole('table', { name: /Pool after this step/ });
  expect(within(pool).getAllByRole('row').slice(1).map(text)).toEqual([
    expect.stringMatching(/^Lot1.*Usedup$/),
    expect.stringMatching(/^Lot2.*0\.00090000.*Reduced$/),
  ]);
  // A network fee is no disposal: the disposals filter leaves it out.
  fireEvent.click(within(dialog()).getByRole('checkbox', { name: /Only sales/ }));
  expect(within(dialog()).queryByRole('heading', { level: 3 })).toBeNull();
});
