// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import {
  createVenueAccount,
  pairVenueTransfers,
  saveTrade,
} from '../../../../Core/Workspace/Trades/tradeEdits';
import type { Trade } from '../../../../Core/Workspace/Trades/tradeRecords';
import { setLocale } from '../../../i18n';
import { TradesWorkbenchView } from './TradesWorkbench';

afterEach(() => {
  cleanup();
  setLocale('en');
});

function accounts() {
  let workspace = createWorkspace('FIFO sale evidence', 'testnet4');
  const source = crypto.randomUUID();
  const destination = crypto.randomUUID();
  for (const [id, name] of [
    [source, 'Example source'],
    [destination, 'Example destination'],
  ]) {
    workspace = createVenueAccount(workspace, {
      id,
      name,
      counterpartyId: crypto.randomUUID(),
      colors: { kyc: '#444444', noKyc: '#888888' },
    });
  }
  return { workspace, source, destination };
}

function trade(
  kind: Trade['kind'],
  accountId: string | undefined,
  occurredAt: string,
  externalRef: string,
  sats?: number,
  fiatAmount?: number,
): Trade {
  return {
    kind,
    accountId,
    occurredAt,
    externalRef,
    sats,
    fiatAmount,
    id: crypto.randomUUID(),
    fiatCurrency: 'EUR',
    source: 'csv',
  };
}

function showTax(workspace: ReturnType<typeof createWorkspace>) {
  render(
    <TradesWorkbenchView
      workspace={workspace}
      active
      shown
      onChange={() => {}}
      onNotice={() => {}}
      onOpenRecord={() => {}}
    />,
  );
}

function saleDisclosure(ref: string) {
  const summary = screen
    .getByText(ref, { selector: 'summary, summary *', exact: false })
    .closest('summary')!;
  const details = summary.parentElement as HTMLDetailsElement;
  return { details, summary };
}

it('matches sales on any venue to the oldest purchase across all imports and ignores transfers', () => {
  const { workspace, source, destination } = accounts();
  const withdrawal = trade('withdrawal', source, '2025-01-01', 'OUT-001', 10_000_000);
  const deposit = trade('deposit', destination, '2025-01-03', 'IN-001', 10_000_000);
  const rows = [
    trade('buy', source, '2023-06-01', 'PURCHASE-OLD', 20_000_000, 4000),
    withdrawal,
    deposit,
    trade('buy', destination, '2025-03-01', 'PURCHASE-RECENT', 10_000_000, 4000),
    trade('sell', destination, '2025-06-01', 'SALE-MIXED', 15_000_000, 9000),
    trade('sell', source, '2025-07-01', 'SALE-LOCAL', 10_000_000, 4000),
  ];
  showTax(pairVenueTransfers(rows.reduce(saveTrade, workspace), withdrawal.id, deposit.id));
  // SALE-MIXED takes 0.15 of the 2023 purchase although it was sold on the other venue.
  // SALE-LOCAL takes the remaining 0.05 of it and 0.05 of the 2025 purchase at cost.
  const year = screen.getByRole('button', { name: 'View tax year 2025' }).closest('tr')!;
  expect(year.textContent).toContain('Break-even (€0.00)');
  expect(year.textContent?.replace(/\s/g, '')).toContain('0.05000000BTC');
  const mixed = saleDisclosure('SALE-MIXED');
  expect(mixed.summary.textContent).toContain('All BTC held over one year');
  fireEvent.click(mixed.summary);
  expect(mixed.details.textContent).toContain('2023-06-01');
  expect(mixed.details.textContent).not.toContain('2025-03-01');
  expect(mixed.details.textContent).toContain('€3,000.00');
  expect(mixed.details.textContent).toContain('€6,000.00');
  expect(mixed.details.textContent).not.toContain('OUT-001');

  const local = saleDisclosure('SALE-LOCAL');
  fireEvent.click(local.summary);
  expect(local.details.textContent).toContain('2023-06-01');
  expect(local.details.textContent).toContain('2025-03-01');

  act(() => setLocale('de'));
  const translated = saleDisclosure('SALE-MIXED');
  expect(translated.details.open).toBe(true);
  expect(translated.details.textContent).toMatch(/3\.000,00\s*€/);
  expect(translated.details.textContent).toContain('01.06.2023');
  const purchase = within(translated.details)
    .getAllByRole('button')
    .find((button) => (button.textContent + button.title).includes('PURCHASE-OLD'));
  expect(purchase).toBeDefined();
  fireEvent.click(purchase!);
  expect(screen.getByDisplayValue('PURCHASE-OLD')).toBeTruthy();
});

it('keeps a dated sale with no account or BTC amount visible in its own year for correction', () => {
  const { workspace, source } = accounts();
  const rows = [
    trade('buy', source, '2023-12-01', 'OLDER-PURCHASE', 10_000_000, 1000),
    trade('sell', source, '2024-12-20', 'PRIOR-SALE', 5_000_000, 900),
    trade('sell', undefined, '2025-02-05', 'SALE-NEEDS-EVIDENCE', undefined, 330),
  ];
  showTax(rows.reduce(saveTrade, workspace));
  const incomplete = saleDisclosure('SALE-NEEDS-EVIDENCE');
  fireEvent.click(incomplete.summary);
  expect(incomplete.details.textContent).toMatch(/BTC amount|amount of BTC/i);
  expect(incomplete.details.textContent).not.toContain('€0.00');
  expect(screen.queryByText('PRIOR-SALE', { selector: 'summary *', exact: false })).toBeNull();
  act(() => setLocale('de'));
  const de = saleDisclosure('SALE-NEEDS-EVIDENCE');
  expect(de.details.textContent).toMatch(/BTC-(?:Menge|Betrag)|Menge in BTC/i);
  fireEvent.change(screen.getByLabelText('Steuerjahr'), { target: { value: '2024' } });
  const prior = saleDisclosure('PRIOR-SALE');
  expect(prior.summary.textContent).toMatch(/länger als ein Jahr/);
  fireEvent.click(prior.summary);
  expect(prior.details.textContent).toMatch(/400,00\s*€/);
  expect(
    screen.queryByText('SALE-NEEDS-EVIDENCE', { selector: 'summary *', exact: false }),
  ).toBeNull();
});

it('calculates BTC sold beyond the imported purchases with cost 0 within one year and warns', () => {
  const { workspace, source } = accounts();
  const rows = [
    trade('buy', source, '2023-01-01', 'PURCHASE', 5_000_000, 1000),
    trade('deposit', source, '2025-01-01', 'UNTRACED-DEPOSIT', 4_000_000),
    trade('sell', source, '2025-01-03', 'SALE-PARTIAL', 7_000_000, 1400),
  ];
  showTax(rows.reduce(saveTrade, workspace));
  // 0.05 BTC from the purchase break even over one year; 0.02 BTC have no purchase
  // in the imports (the deposit does not count) and gain their full proceeds of €400.
  const year = screen.getByRole('button', { name: 'View tax year 2025' }).closest('tr')!;
  expect(year.textContent).toContain('€400.00 profit');
  const partial = saleDisclosure('SALE-PARTIAL');
  expect(partial.summary.textContent).toMatch(/cost 0 assumed/i);
  fireEvent.click(partial.summary);
  expect(partial.details.textContent).toMatch(/no matching purchase/i);
  expect(partial.details.textContent).toContain('2023-01-01');
  const region = screen.getByRole('region', { name: /Sold more than bought/ });
  expect(region.textContent?.replace(/\s/g, '')).toContain('0.02000000BTC');
  expect(within(region).getByRole('button', { name: /SALE-PARTIAL/ })).toBeTruthy();
});

it("labels a net loss, counts only sold BTC in the headline, and includes the sale's BTC fee in its result", () => {
  const { workspace, source } = accounts();
  const rows = [
    trade('buy', source, '2025-02-10', 'BUY', 10_000_000, 2000),
    {
      ...trade('sell', source, '2025-05-12', 'LOSS', 4_000_000, 400),
      feeCurrency: 'BTC' as const,
      feeAmount: 1_000_000,
    },
  ];
  showTax(rows.reduce(saveTrade, workspace));
  const year = screen.getByRole('button', { name: 'View tax year 2025' }).closest('tr')!;
  // €300 proceeds after the fee less €800 cost, and the fee's 0.01 BTC: €100 value less €200.
  expect(year.textContent).toContain('€600.00 loss');
  expect(year.textContent).not.toContain('Other disposals');
  expect(year.textContent?.replace(/\s/g, '')).toContain('0.04000000BTC');
  act(() => setLocale('de'));
  expect(year.textContent).toMatch(/600,00\s*€ Verlust/);
  const annual = screen.getByText('Jahresberechnung nach § 23 EStG');
  fireEvent.click(annual);
  expect(annual.closest('details')!.textContent).toMatch(/600,00\s*€ Verlust/);
});

it('distinguishes break-even on priced sales from recent BTC whose proceeds are missing', () => {
  const { workspace, source } = accounts();
  const rows = [
    trade('buy', source, '2024-11-01', 'BUY', 10_000_000, 1000),
    trade('sell', source, '2024-12-01', 'EVEN', 2_000_000, 200),
    trade('sell', source, '2025-01-01', 'PRICELESS', 2_000_000),
  ];
  showTax(rows.reduce(saveTrade, workspace));
  const yearRow = (year: number) =>
    screen.getByRole('button', { name: 'View tax year ' + year }).closest('tr')!;
  expect(yearRow(2024).textContent).toContain('Break-even (€0.00)');
  expect(yearRow(2025).textContent).toContain('Amount unknown');
  expect(yearRow(2025).textContent).not.toContain('€0.00');
});
