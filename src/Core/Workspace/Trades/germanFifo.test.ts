import { expect, it } from 'vitest';
import { computeLots, heldOverOneYear } from './lots';
import {
  germanFifoYears,
  periodGain,
  remainingCostSummary,
  section23Assessment,
} from './germanFifo';
import { exportFifoYear } from './tradeExports';

it('issues no conclusion when only part of a sale has a basis', () => {
  const { disposals } = computeLots(
    [
      { id: 'old', kind: 'acquire', at: '2019-01-01', pool: 'all', sats: 50 },
      { id: 'new', kind: 'acquire', at: '2023-12-01', pool: 'all', cost: 100, sats: 100 },
      {
        id: 'sale',
        kind: 'dispose',
        at: '2023-12-31T23:30Z',
        pool: 'all',
        sats: 150,
        proceeds: 300,
      },
    ],
    'fifo',
  );
  const [y] = germanFifoYears(disposals, []);
  expect(y).toMatchObject({ year: 2024, within: 100, over: 0, unresolvedSats: 50 });
  expect(section23Assessment(y, 100)).toBeUndefined();
  expect(exportFifoYear(y)).toContain('Unresolved');
  expect(heldOverOneYear('2023-03-01T23:30Z', '2024-03-02T20:00Z')).toBe(false);
});
it('reconciles fractional cents across slices and carries earlier gaps to later reports only', () => {
  const { disposals } = computeLots(
    [
      ...['a', 'b', 'c'].map((id) => ({
        id,
        kind: 'acquire' as const,
        at: '2023-01-01',
        pool: 'w',
        cost: 1,
        sats: 1,
      })),
      { id: 's', kind: 'dispose', at: '2023-08-01', pool: 'w', sats: 3, proceeds: 603 },
    ],
    'fifo',
  );
  let [year] = germanFifoYears(disposals, [
    { id: 'late', at: '2024-01-01', reason: 'missing wallet' },
  ]).filter((y) => y.year === 2023);
  expect(section23Assessment(year, 0)).toBe(600);
  disposals[0].proceeds = 1;
  [year] = germanFifoYears(disposals, [
    { id: 'early', at: '2022-01-01', reason: 'missing wallet' },
  ]);
  expect(year.slices.map((s) => s.proceeds)).toEqual([0.33, 0.34, 0.33]);
  expect(year.within).toBe(-2);
  expect(section23Assessment(year, 10000)).toBeUndefined();
});

it('uses distinct denominators for open inventory, and preserves documented zero cost', () => {
  const cost = remainingCostSummary([
    { pool: 'A', sats: 25000000, cost: 5000 },
    { pool: 'B', sats: 25000000, cost: 10000 },
    { pool: 'C', sats: 50000000 },
  ]);
  expect(cost).toEqual({
    totalSats: 1e8,
    knownSats: 5e7,
    unknownSats: 5e7,
    knownCostEur: 15000,
    average: 30000,
  });
  expect(remainingCostSummary([]).average).toBeUndefined();
  expect(remainingCostSummary([{ pool: 'w', sats: 100, cost: 0 }]).average).toBe(0);
});
it('distinguishes unvalued old coins, genuine break-even and a period without disposals in the export', () => {
  const sales = computeLots(
    [
      { id: 'old', kind: 'acquire', at: '2021-03-01', pool: 'A', sats: 100 },
      { id: 'young', kind: 'acquire', at: '2024-04-01', pool: 'A', sats: 100, cost: 10 },
      { id: 'sell', kind: 'dispose', at: '2024-05-01', pool: 'A', sats: 200, proceeds: 20 },
    ],
    'fifo',
  ).disposals;
  const [year, empty] = germanFifoYears(sales, [], ['2023-01-01']);
  expect(periodGain(year, 'Over one year')).toEqual({
    sats: 100,
    pricedSats: 0,
    gain: undefined,
    partial: true,
  });
  expect(periodGain(year, 'Within one year')).toEqual({
    sats: 100,
    pricedSats: 100,
    gain: 0,
    partial: false,
  });
  expect(periodGain(empty, 'Over one year')).toEqual({
    sats: 0,
    pricedSats: 0,
    gain: undefined,
    partial: false,
  });
  expect(exportFifoYear(year)).toContain('100,Known over one year,,,,Gain unknown');
  // The year's unvalued old coins leave it incomplete, also where a period's gain is known.
  expect(exportFifoYear(year)).toContain('100,Known within one year,,,0,Incomplete');
});

it('counts sats sold beyond the recorded purchases at cost 0 within one year', () => {
  const [year] = germanFifoYears(
    [
      {
        eventId: 'sale',
        at: '2024-06-01',
        pool: 'all',
        sats: 300,
        proceeds: 30,
        cost: 5,
        gain: 25,
        slices: [
          { lotId: 'old', acquiredAt: '2020-01-01', sats: 100, cost: 5, heldOverOneYear: true },
          { sats: 200, cost: 0, heldOverOneYear: false, assumedZeroCost: true },
        ],
        taxFreeSats: 100,
        taxableSats: 200,
        unknownDateSats: 0,
        unknownBasisSats: 0,
      },
    ],
    [],
  );
  expect(year).toMatchObject({ year: 2024, over: 5, within: 20, unresolvedSats: 0 });
  expect(year.slices[1]).toMatchObject({
    period: 'Within one year',
    cost: 0,
    gain: 20,
    assumedZeroCost: true,
  });
  expect(section23Assessment(year, 0)).toBe(0);
});

it('names the cost 0 and market price assumptions in the exported CSV', () => {
  const [year] = germanFifoYears(
    [
      {
        eventId: 'sale',
        at: '2024-03-01',
        pool: 'all',
        sats: 200,
        proceeds: 4,
        cost: 1,
        gain: 3,
        slices: [
          { lotId: 'buy', acquiredAt: '2024-01-01', sats: 100, cost: 1, heldOverOneYear: false },
          { sats: 100, cost: 0, heldOverOneYear: false, assumedZeroCost: true },
        ],
        taxFreeSats: 0,
        taxableSats: 200,
        unknownDateSats: 0,
        unknownBasisSats: 0,
      },
    ],
    [],
  );
  const csv = exportFifoYear(year, undefined, new Set(['buy']));
  expect(csv).toContain('2,1,1,Market price used');
  expect(csv).toContain('2,0,2,Cost 0 assumed: awaiting answer');
});

it('keeps the source of a confirmed EUR value on both sides of a slice in the CSV', () => {
  const [year] = germanFifoYears(
    [
      {
        eventId: 'sale',
        at: '2024-03-01',
        pool: 'all',
        sats: 100,
        proceeds: 200,
        cost: 120,
        gain: 80,
        slices: [
          { lotId: 'buy', acquiredAt: '2024-01-01', sats: 100, cost: 120, heldOverOneYear: false },
        ],
        taxFreeSats: 0,
        taxableSats: 100,
        unknownDateSats: 0,
        unknownBasisSats: 0,
      },
    ],
    [],
  );
  const sources = new Map([
    ['buy', 'market-price' as const],
    ['sale', 'entered' as const],
  ]);
  expect(exportFifoYear(year, undefined, new Set(), sources)).toContain(
    '200,120,80,Sale: EUR value entered; Purchase: market price confirmed',
  );
});
