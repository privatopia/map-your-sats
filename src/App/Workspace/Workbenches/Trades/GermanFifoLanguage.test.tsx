// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { setLocale } from '../../../i18n';
import { GermanFifoYearsOverview } from './GermanFifoYearsOverview';
import { computeLots } from '../../../../Core/Workspace/Trades/lots';

afterEach(() => {
  cleanup();
  setLocale('en');
});

it('switches the open year, help and notes between German and English while keeping references literal', async () => {
  const lots = {
    ...computeLots(
      [
        {
          kind: 'acquire',
          at: '2024-02-02',
          pool: 'wallet:example',
          sats: 100000000,
          cost: 1000,
          id: 'buy',
        },
        {
          kind: 'dispose',
          at: '2025-03-03',
          pool: 'wallet:example',
          sats: 100000000,
          proceeds: 2500,
          id: 'sale',
        },
      ],
      'fifo',
    ),
    review: [],
    skipped: [],
    unrecorded: new Map(),
    marketPriced: [],
    notes: [
      { kind: 'missing-eur' as const, id: 'credit-ref', at: '2024-01-01' },
      { kind: 'unlinked-fee' as const, id: 'fee-ref', at: '2024-05-05', sats: 1000 },
    ],
  };
  setLocale('de');
  function Example() {
    const [year, selectYear] = useState<number>();
    return (
      <GermanFifoYearsOverview
        rows={[]}
        lots={lots}
        location={() => 'Tax years'}
        selectedYear={year}
        selectYear={selectYear}
      />
    );
  }
  render(<Example />);
  fireEvent.click(screen.getByRole('button', { name: 'So liest du den Bericht' }));
  expect(screen.getByText(/FIFO ordnet jedem Verkauf/)).toBeTruthy();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button'));
  fireEvent.click(screen.getByRole('button', { name: 'Steuerjahr 2025 anzeigen' }));
  fireEvent.click(screen.getByText('Hinweise zur Berechnung (2)'));
  expect((await screen.findByText('credit-ref')).parentElement?.textContent).toContain(
    '01.01.2024',
  );
  expect(screen.getByText(/^Gebühr keinem Kauf/)).toBeTruthy();
  expect(screen.getByText('fee-ref').parentElement?.textContent).toContain('05.05.2024');
  fireEvent.click(screen.getByText(/Weitere Veräußerungen|Andere Veräußerungen/));
  const report = within(screen.getByRole('region', { name: 'Deutscher FIFO-Bericht' }));
  expect(report.getByText('03.03.2025')).toBeTruthy();
  expect(report.getByRole('cell', { name: /^2\.500,00\s€$/ })).toBeTruthy();
  act(() => setLocale('en'));
  expect(screen.getByLabelText('Tax year')).toHaveProperty('value', '2025');
  expect(screen.getByRole('button', { name: 'How to read this report' })).toBeTruthy();
  expect(screen.getByText('2025-03-03')).toBeTruthy();
  expect(report.getByRole('cell', { name: '€2,500.00' })).toBeTruthy();
  expect(screen.getByText('Notes on the calculation (2)')).toBeTruthy();
  expect(screen.getByText('credit-ref').parentElement?.textContent).toContain('2024-01-01');
  expect(screen.getByText(/^Fee not linked to a buy/)).toBeTruthy();
});

it('shows calculated zero, unpriced disposals and partially known holdings separately', () => {
  const sats = 100_000_000;
  const pool = 'wallet:example';
  const lots = {
    ...computeLots(
      [
        { kind: 'acquire', id: 'old', at: '2022-01-01', pool, sats, cost: 1000 },
        { kind: 'acquire', id: 'recent', at: '2024-06-02', pool, sats },
        { kind: 'dispose', id: 'sale', at: '2024-08-01', pool, sats: 2 * sats, proceeds: 2000 },
        { kind: 'acquire', id: 'remaining-priced', at: '2024-09-01', pool, sats, cost: 2500 },
        { kind: 'acquire', id: 'remaining-unpriced', at: '2024-10-01', pool, sats },
      ],
      'fifo',
    ),
    review: [],
    skipped: [],
    unrecorded: new Map(),
    marketPriced: [],
    notes: [],
  };
  render(
    <GermanFifoYearsOverview rows={[]} lots={lots} location={(id) => id} selectYear={() => {}} />,
  );
  const overview = within(screen.getByRole('region', { name: 'Tax years' }));
  const yearRow = within(
    overview.getByRole('button', { name: 'View tax year 2024' }).closest('tr')!,
  );
  const detail = within(screen.getByRole('region', { name: 'German FIFO report' }));
  // These disposals have no corresponding sell order in the ledger.
  expect(yearRow.queryByText(/€0.00/)).toBeNull();
  fireEvent.click(detail.getByText(/Other disposals/));
  expect(detail.getByRole('cell', { name: '€0.00' })).toBeTruthy();
  expect(detail.getAllByRole('cell', { name: 'Unknown' }).length).toBeGreaterThan(0);
});

it('qualifies other disposals valued for only part of their BTC', () => {
  const sats = 100_000_000;
  const pool = 'wallet:example';
  const lots = {
    ...computeLots(
      [
        { kind: 'acquire', id: 'unpriced', at: '2024-01-01', pool, sats },
        { kind: 'acquire', id: 'priced', at: '2024-01-02', pool, sats, cost: 1000 },
        { kind: 'dispose', id: 'sent', at: '2024-06-01', pool, sats: 2 * sats, proceeds: 3000 },
      ],
      'fifo',
    ),
    review: [],
    skipped: [],
    unrecorded: new Map(),
    marketPriced: [],
    notes: [],
  };
  render(
    <GermanFifoYearsOverview rows={[]} lots={lots} location={(id) => id} selectYear={() => {}} />,
  );
  const yearRow = screen.getByRole('button', { name: 'View tax year 2024' }).closest('tr')!;
  const other = within(yearRow).getByText(/Other disposals/);
  expect(other.textContent!.replace(/\s/g, '')).toMatch(/€500\.00.*1\.00000000.*2\.00000000BTC/);
});

it('lists only the first notes of a kind, and only while the notes are open', async () => {
  const lots = {
    ...computeLots([], 'fifo'),
    review: [],
    skipped: [],
    unrecorded: new Map(),
    marketPriced: [],
    notes: Array.from({ length: 250 }, (_, i) => ({
      kind: 'unlinked-fee' as const,
      id: 'fee-' + i,
      at: '2024-05-05',
      sats: 1000,
    })),
  };
  setLocale('de');
  render(
    <GermanFifoYearsOverview rows={[]} lots={lots} location={(id) => id} selectYear={() => {}} />,
  );
  const notes = screen.getByText(/\(250\)/).closest('details')!;
  expect(within(notes).queryAllByRole('listitem')).toHaveLength(0);
  fireEvent.click(within(notes).getByText(/\(250\)/));
  expect(await within(notes).findAllByRole('listitem')).toHaveLength(100);
  expect(within(notes).getByText(/150/)).toBeTruthy();
  act(() => setLocale('en'));
  expect(within(notes).getByText(/150 more/)).toBeTruthy();
});

it('lists a year that has only Lightning payments left out of FIFO', () => {
  const pool = 'wallet:example';
  const lots = {
    ...computeLots(
      [
        { kind: 'acquire', id: 'buy', at: '2024-02-02', pool, sats: 100_000, cost: 100 },
        { kind: 'dispose', id: 'sale', at: '2025-03-03', pool, sats: 100_000, proceeds: 200 },
      ],
      'fifo',
    ),
    review: [],
    skipped: [],
    unrecorded: new Map(),
    marketPriced: [],
    notes: [],
  };
  const lightningPayments = new Map([
    [
      2026,
      {
        year: 2026,
        count: 3,
        sats: 30_000,
        eur: 30,
        unpriced: 0,
        ignored: 0,
        unanswered: 3,
        unconfirmed: 0,
        thresholdEur: 0,
      },
    ],
  ]);
  render(
    <GermanFifoYearsOverview
      rows={[]}
      lots={lots}
      location={(id) => id}
      selectedYear={2026}
      selectYear={() => {}}
      lightningPayments={lightningPayments}
    />,
  );
  const overview = within(screen.getByRole('region', { name: 'Tax years' }));
  expect(overview.getByRole('button', { name: 'View tax year 2026' })).toBeTruthy();
  expect(screen.getByLabelText('Tax year')).toHaveProperty('value', '2026');
  expect(screen.getByText(/^Not counted in 2026: 3 Lightning payments/)).toBeTruthy();
});
