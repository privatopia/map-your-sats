import { describe, expect, it } from 'vitest';
import type { FifoYear, TaxSlice } from './germanFifo';
import { exportFifoAllYears, exportFifoYear, type FifoYearExportOptions } from './tradeExports';

/** RFC 4180 records of a CSV file, with quoted commas and line breaks kept in their cell. */
function records(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted && char === '"' && text[i + 1] === '"') {
      value += '"';
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (quoted || (char !== ',' && char !== '\r' && char !== '\n')) {
      value += char;
    } else if (char === ',' || char === '\n') {
      row.push(value);
      value = '';
      if (char === '\n') {
        rows.push(row);
        row = [];
      }
    }
  }
  return rows;
}

const slice = (fields: Partial<TaxSlice> & Pick<TaxSlice, 'sale' | 'sold' | 'sats'>): TaxSlice => ({
  pool: 'all',
  period: 'Within one year',
  movement: 'sell',
  places: ['account:venue'],
  ...fields,
});

// Synthetic years: 2023 with a gain and a market price, 2024 with a left-out booking, and
// 2025 with a §23 loss and an accepted cost 0.
const reports: FifoYear[] = [
  {
    year: 2025,
    slices: [
      slice({
        sale: 'sell-25',
        sold: '2025-04-02',
        acquisition: 'buy-24',
        acquired: '2024-12-01',
        sats: 1_000_000,
        proceeds: 500,
        cost: 900,
        gain: -400,
      }),
      slice({
        sale: 'sell-25b',
        sold: '2025-06-10',
        sats: 10_000,
        proceeds: 10,
        cost: 0,
        gain: 10,
        assumedZeroCost: true,
      }),
    ],
    review: [],
    within: -390,
    over: 0,
    unresolvedSats: 0,
  },
  {
    year: 2023,
    slices: [
      slice({
        sale: 'sell-23',
        sold: '2023-05-01',
        acquisition: 'buy-21',
        acquired: '2021-03-01',
        sats: 2_000_000,
        proceeds: 600,
        cost: 400,
        gain: 200,
        period: 'Over one year',
      }),
      slice({
        sale: 'sell-23b',
        sold: '2023-08-01',
        acquisition: 'buy-23',
        acquired: '2023-02-01',
        sats: 3_000_000,
        proceeds: 1200,
        cost: 700,
        gain: 500,
      }),
    ],
    review: [],
    within: 500,
    over: 200,
    unresolvedSats: 0,
  },
  {
    year: 2024,
    slices: [
      slice({
        sale: 'sell-24',
        sold: '2024-09-09',
        acquisition: 'buy-23',
        acquired: '2023-02-01',
        sats: 500_000,
        proceeds: 300,
        cost: 100,
        gain: 200,
      }),
    ],
    review: [{ id: 'undated', at: '2024-10-01T10:00:00Z', reason: 'BTC amount missing' }],
    within: 200,
    over: 0,
    unresolvedSats: 0,
  },
];
const marketPriced = new Set(['buy-23']);
const sources = new Map([['sell-23b', 'entered' as const]]);
const options: FifoYearExportOptions = {
  acknowledged: new Set(['sell-25b']),
  location: (place) => (place === 'account:venue' ? 'Example venue' : place),
  appVersion: '9.9.9-test',
  priceSource: 'Example prices',
};
const otherGains: Record<number, number> = { 2023: 0, 2024: 0, 2025: -100 };

describe('exportFifoAllYears', () => {
  const all = records(
    exportFifoAllYears(reports, (year) => otherGains[year], marketPriced, sources, options),
  );
  const single = (year: number) =>
    records(
      exportFifoYear(
        reports.find((report) => report.year === year)!,
        otherGains[year],
        marketPriced,
        sources,
        options,
      ),
    );
  const isMethod = (row: string[]) => row[7].startsWith('Method: ');

  it('writes each year with the rows, figures and status of its year export', () => {
    expect(all[0]).toEqual(single(2023)[0]);
    const body = all.slice(1).filter((row) => !isMethod(row));
    for (const year of [2023, 2024, 2025]) {
      const own = single(year)
        .slice(1)
        .filter((row) => !isMethod(row));
      expect(body.filter((row) => row[0] === String(year))).toEqual(own);
    }
    // Every year has a status, and the statuses differ as the years do.
    const status = (year: number) =>
      body.find((row) => row[0] === String(year) && row[7] === 'Status')![11];
    expect(status(2023)).toMatch(/^Provisional/);
    expect(status(2024)).toMatch(/^Incomplete/);
    expect(status(2025)).toMatch(/^Calculated.*cost 0 accepted by user/);
    expect(body.some((row) => row[0] === '2025' && row[7] === 'Net §23 loss')).toBe(true);
  });

  it('lists the detail rows by year before the summaries, and the method block once at the end', () => {
    const body = all.slice(1);
    const summaryStart = body.findIndex((row) => row[7].startsWith('Known '));
    const details = body.slice(0, summaryStart);
    const summaries = body.slice(summaryStart).filter((row) => !isMethod(row));
    expect(details.map((row) => row[0])).toEqual(['2023', '2023', '2024', '2024', '2025', '2025']);
    expect(details.every((row) => row[1])).toBe(true);
    expect([...new Set(summaries.map((row) => row[0]))]).toEqual(['2023', '2024', '2025']);
    expect(summaries.every((row) => !row[1])).toBe(true);

    const method = body.filter(isMethod);
    const singleMethod = single(2024).filter(isMethod);
    expect(method.map((row) => row[7])).toEqual(singleMethod.map((row) => row[7]));
    expect(body.slice(-method.length)).toEqual(method);
    expect(method.every((row) => row[0] === '')).toBe(true);
    const text = (rows: string[][], topic: string) =>
      rows.find((row) => row[7] === 'Method: ' + topic)![11];
    expect(text(method, 'App version')).toBe('9.9.9-test');
    expect(text(method, 'Price source')).toBe(text(singleMethod, 'Price source'));
    for (const year of [2023, 2024, 2025])
      expect(text(method, 'Freigrenze')).toContain(String(year));
  });

  it('gives every line the same number of columns', () => {
    expect(new Set(all.map((row) => row.length))).toEqual(new Set([all[0].length]));
  });
});
