import { describe, expect, it } from 'vitest';
import { fifoSteps, ledgerFifoSteps } from './fifoSteps';
import { germanFifoYears, remainingCostSummary } from './germanFifo';
import { tradeTime, type LedgerRow, type PriceAt } from './ledger';
import { taxFreeFrom } from './lots';
import { exportFifoSteps } from './tradeExports';
import { computePooledFifo } from './pooledFifo';
import type { Trade } from './tradeRecords';

/** A synthetic ledger row; amounts in sats and EUR. */
function row(
  id: string,
  kind: LedgerRow['kind'],
  occurredAt: string,
  sats: number,
  fields: Omit<Partial<LedgerRow>, 'trade'> & { trade?: Partial<Trade> } = {},
): LedgerRow {
  const { trade, ...rest } = fields;
  return {
    trade: { id, kind, source: 'csv', ...trade } as Trade,
    id,
    kind,
    occurredAt,
    time: tradeTime(occurredAt),
    sats,
    fiatCurrency: 'EUR',
    ...(rest.fiatAmount !== undefined ? { price: (rest.fiatAmount * 1e8) / sats } : {}),
    walletIds: [],
    kycGroup: 'unknown',
    link: 'account',
    accountId: 'venue-a',
    issues: [],
    warnings: [],
    ...rest,
  };
}
const buy = (id: string, at: string, sats: number, eur: number, fields = {}) =>
  row(id, 'buy', at, sats, { fiatAmount: eur, ...fields });
const sell = (id: string, at: string, sats: number, eur: number, fields = {}) =>
  row(id, 'sell', at, sats, { fiatAmount: eur, ...fields });

const BTC = 100_000_000;

describe('FIFO step by step', () => {
  const history = [
    buy('b1', '2021-03-01T10:00:00Z', BTC, 40_000),
    buy('b2', '2022-05-01T10:00:00Z', BTC / 2, 15_000, { feeSats: 10_000 }),
    sell('s1', '2022-06-01T10:00:00Z', BTC / 4, 6_000),
    row('credit', 'affiliate-credit', '2022-07-01T10:00:00Z', 20_000, {
      trade: { creditBasisEur: 5 },
    }),
    sell('s2', '2023-04-01T10:00:00Z', BTC, 25_000),
    buy('b3', '2024-02-29T09:00:00Z', BTC / 10, 4_000),
    sell('s3', '2025-03-01T12:00:00Z', BTC / 20, 3_000),
  ];

  it('ends with the open lots of the calculation and reports its disposals', () => {
    const trace = fifoSteps(history);
    const plain = computePooledFifo(history);
    expect(trace.result).toEqual(plain);
    const last = trace.poolAfter(trace.steps.length - 1);
    expect(
      last.lots.map((lot) => ({ id: lot.lotId, sats: lot.remainingSats, cost: lot.remainingCost })),
    ).toEqual(plain.open.map((lot) => ({ id: lot.lotId, sats: lot.sats, cost: lot.cost })));
    const summary = remainingCostSummary(plain.open);
    expect(last).toMatchObject({ sats: summary.totalSats, knownCost: summary.knownCostEur });
    expect(trace.steps.filter((step) => step.disposal).map((step) => step.id)).toEqual(
      plain.disposals.map((disposal) => disposal.eventId),
    );
    expect(trace.steps.map((step) => step.movement)).toEqual([
      'buy',
      'buy',
      'btc-fee',
      'sell',
      'btc-credit',
      'sell',
      'buy',
      'sell',
    ]);
  });

  it('adds up to the tax years', () => {
    const trace = fifoSteps(history);
    const plain = computePooledFifo(history);
    for (const year of germanFifoYears(plain.disposals, plain.review)) {
      let within = 0;
      let over = 0;
      for (const step of trace.steps.filter((entry) => entry.year === year.year))
        for (const slice of step.disposal?.slices ?? []) {
          if (slice.period === 'Over one year') over += Math.round(slice.gain! * 100);
          else within += Math.round(slice.gain! * 100);
        }
      expect({ year: year.year, within: within / 100, over: over / 100 }).toEqual({
        year: year.year,
        within: year.within,
        over: year.over,
      });
    }
  });

  it('uses two lots for one sale and shows the pool after it', () => {
    const trace = fifoSteps([
      buy('first', '2023-01-02T10:00:00Z', BTC, 10_000),
      buy('second', '2023-02-02T10:00:00Z', BTC, 20_000),
      sell('sale', '2024-01-15T10:00:00Z', 1.5 * BTC, 45_000),
    ]);
    const sale = trace.steps[2];
    expect(sale.disposal).toMatchObject({
      proceeds: 45_000,
      cost: 20_000,
      gain: 25_000,
      taxFreeSats: BTC,
      taxableSats: BTC / 2,
      uncoveredSats: 0,
      slices: [
        {
          lot: { number: 1, lotId: 'first', taxFreeFrom: '2024-01-03' },
          sats: BTC,
          cost: 10_000,
          proceeds: 30_000,
          gain: 20_000,
          period: 'Over one year',
          usedUp: true,
        },
        {
          lot: { number: 2, lotId: 'second' },
          sats: BTC / 2,
          cost: 10_000,
          proceeds: 15_000,
          gain: 5_000,
          period: 'Within one year',
          usedUp: false,
        },
      ],
    });
    expect(trace.poolAfter(1).lots.map((lot) => [lot.lotId, lot.change])).toEqual([
      ['first', undefined],
      ['second', 'new'],
    ]);
    expect(trace.poolAfter(2)).toEqual({
      lots: [
        expect.objectContaining({
          lotId: 'second',
          remainingSats: BTC / 2,
          remainingCost: 10_000,
          costPerBtc: 20_000,
          change: 'reduced',
        }),
      ],
      openLots: 1,
      sats: BTC / 2,
      knownSats: BTC / 2,
      knownCost: 10_000,
      averageCost: 20_000,
    });
  });

  it('runs a date-only day as acquisitions, timed bookings, then disposals', () => {
    const trace = fifoSteps([
      sell('date-sale', '2024-05-10', BTC / 4, 15_000),
      buy('timed-buy', '2024-05-10T12:00:00Z', BTC / 2, 30_000),
      sell('timed-sale', '2024-05-10T08:00:00Z', BTC / 4, 15_000),
      buy('date-buy', '2024-05-10', BTC / 2, 29_000),
    ]);
    expect(trace.steps.map((step) => step.id)).toEqual([
      'date-buy',
      'timed-sale',
      'timed-buy',
      'date-sale',
    ]);
    expect(trace.steps[3].disposal?.slices.map((slice) => slice.lot?.lotId)).toEqual(['date-buy']);
  });

  it('keeps the import order at the same moment', () => {
    const at = '2024-01-01T10:00:00Z';
    const rows = [buy('one', at, BTC, 40_000), buy('two', at, BTC, 41_000)];
    const workspace = {
      trades: { entries: [{ id: 'two' }, { id: 'one' }] },
    } as unknown as Parameters<typeof ledgerFifoSteps>[0];
    expect(fifoSteps(rows).steps.map((step) => step.id)).toEqual(['one', 'two']);
    expect(ledgerFifoSteps(workspace, rows).steps.map((step) => step.id)).toEqual(['two', 'one']);
  });

  it('counts a sale beyond the recorded purchases with cost 0 within one year', () => {
    const trace = fifoSteps([
      buy('small', '2020-01-01T10:00:00Z', BTC / 2, 4_000),
      sell('big', '2024-01-01T10:00:00Z', BTC, 40_000),
    ]);
    expect(trace.steps[1].disposal).toMatchObject({
      uncoveredSats: BTC / 2,
      cost: 4_000,
      slices: [
        { lot: { lotId: 'small' }, period: 'Over one year', usedUp: true },
        { sats: BTC / 2, cost: 0, period: 'Within one year', assumedZeroCost: true },
      ],
    });
    expect(trace.steps[1].disposal?.slices[1].lot).toBeUndefined();
    expect(trace.poolAfter(1)).toMatchObject({ lots: [], sats: 0 });
  });

  it('disposes of a withdrawal sent to someone else at the market price', () => {
    const priceAt: PriceAt = () => 50_000;
    const trace = fifoSteps(
      [
        buy('buy', '2023-01-01T10:00:00Z', BTC, 20_000),
        row('gift', 'withdrawal', '2023-06-01T10:00:00Z', BTC / 4, {
          withdrawalOwner: 'rejected',
        }),
        row('own', 'withdrawal', '2023-07-01T10:00:00Z', BTC / 4),
      ],
      priceAt,
    );
    expect(trace.steps).toHaveLength(2);
    expect(trace.steps[1]).toMatchObject({
      movement: 'sent',
      tradeId: 'gift',
      eur: 12_500,
      eurPerBtc: 50_000,
      eurSource: 'market-price',
      disposal: { cost: 5_000, gain: 7_500 },
    });
  });

  it("shows a fee booking as its trade's fee and leaves out one tied to no trade", () => {
    const priceAt: PriceAt = () => 50_000;
    const fee = (id: string, at: string) =>
      row(id, 'fee', at, 10_000, { feeSats: 10_000, trade: { source: 'csv' } });
    const rows = [
      buy('buy', '2023-01-01T10:00:00Z', BTC, 20_000),
      fee('own', '2023-01-01T10:00:00Z'),
      fee('loose', '2023-02-01T10:00:00Z'),
    ];
    const trace = fifoSteps(rows, priceAt);
    expect(trace.result).toEqual(computePooledFifo(rows, priceAt));
    expect(trace.steps.map((step) => [step.movement, step.tradeId])).toEqual([
      ['buy', 'buy'],
      ['btc-fee', 'own'],
    ]);
    expect(trace.result.notes).toEqual([
      { kind: 'unlinked-fee', id: 'loose', at: '2023-02-01T10:00:00Z', sats: 10_000 },
    ]);
    expect(trace.poolAfter(1).sats).toBe(BTC - 10_000);
  });

  it('names the source of each EUR value and the fees included', () => {
    const priceAt: PriceAt = () => 30_000;
    const trace = fifoSteps(
      [
        buy('imported', '2024-01-01T10:00:00Z', BTC, 30_000, { feeFiat: 15 }),
        row('unpriced', 'buy', '2024-01-02T10:00:00Z', BTC),
        buy('confirmed', '2024-01-03T10:00:00Z', BTC, 30_000, {
          trade: { fiatAmountSource: 'market-price' },
        }),
        buy('entered', '2024-01-04T10:00:00Z', BTC, 31_000, {
          trade: { source: 'manual', fiatAmountSource: 'entered' },
        }),
      ],
      priceAt,
    );
    expect(
      trace.steps.map(({ movement, eurSource, feeEur, eur }) => ({
        movement,
        eurSource,
        feeEur,
        eur,
      })),
    ).toEqual([
      { movement: 'buy', eurSource: 'recorded', feeEur: 15, eur: 30_015 },
      { movement: 'buy', eurSource: 'market-price', feeEur: 0, eur: 30_000 },
      { movement: 'buy', eurSource: 'market-price-confirmed', feeEur: 0, eur: 30_000 },
      { movement: 'entered-buy', eurSource: 'entered', feeEur: 0, eur: 31_000 },
    ]);
  });

  it('dates tax freedom from the day after the first anniversary', () => {
    expect(taxFreeFrom('2024-02-29T09:00:00Z')).toBe('2025-03-01');
    expect(taxFreeFrom('2023-12-31T23:30:00Z')).toBe('2025-01-02');
    expect(taxFreeFrom('2023-06-15')).toBe('2024-06-16');
    // An accepted far-future date keeps its whole year.
    expect(taxFreeFrom('9999-02-01')).toBe('+010000-02-02');
  });

  it('keeps the market price per BTC of a fee too small to book a cent', () => {
    const trace = fifoSteps([buy('buy', '2024-01-01T10:00:00Z', BTC, 50_000, { feeSats: 1 })]);
    const fee = trace.steps.find((step) => step.movement === 'btc-fee')!;
    expect(fee).toMatchObject({ sats: 1, eur: 0, eurPerBtc: 50_000 });
    const line = exportFifoSteps(trace, [fee]).trim().split('\r\n')[1].split(',');
    expect(line.slice(7, 10)).toEqual(['1', '0', '50000']);
  });

  it('marks a sale whose own proceeds are an unconfirmed market price', () => {
    const trace = fifoSteps(
      [buy('b', '2024-01-01T10:00:00Z', BTC, 1_000), row('s', 'sell', '2024-03-01T10:00:00Z', BTC)],
      () => 1_200,
    );
    expect(trace.steps[1]).toMatchObject({
      eurSource: 'market-price',
      disposal: { proceeds: 1_200, gain: 200, marketPriced: true },
    });
  });

  it('shows a separately booked fee like the fee on its trade', () => {
    const sale = sell('s', '2024-06-01T10:00:00Z', 0.99 * BTC, 1_100);
    const inline = fifoSteps([
      buy('b', '2024-01-01T10:00:00Z', BTC, 1_000, { feeSats: BTC / 100 }),
      sale,
    ]);
    const linked = fifoSteps([
      buy('b', '2024-01-01T10:00:00Z', BTC, 1_000),
      row('f', 'fee', '2024-01-01T10:00:00Z', BTC / 100, { feeSats: BTC / 100 }),
      sale,
    ]);
    const shown = (trace: ReturnType<typeof fifoSteps>) =>
      trace.steps.map((step) => [
        step.movement,
        step.sats,
        step.eur,
        step.eurSource,
        step.feeEur,
        step.disposal?.gain,
      ]);
    expect(shown(linked)).toEqual(shown(inline));
    expect(shown(linked)[0]).toEqual(['buy', BTC, 1_010, 'recorded', 10, undefined]);
    expect(linked.steps[1]).toMatchObject({ id: 'f:fee', tradeId: 'f', eur: 10 });
    for (const trace of [inline, linked])
      expect(trace.steps.flatMap((step) => step.disposal?.gain ?? [])).toEqual(
        trace.result.disposals.map((d) => d.gain),
      );
  });

  it('marks costs from a lot valued at an unconfirmed market price', () => {
    const priceAt: PriceAt = () => 10_000;
    const trace = fifoSteps(
      [
        row('estimated', 'buy', '2024-01-01T10:00:00Z', BTC),
        buy('recorded', '2024-01-02T10:00:00Z', BTC, 11_000),
        sell('sale', '2024-03-01T10:00:00Z', 1.5 * BTC, 18_000),
        sell('later', '2024-04-01T10:00:00Z', BTC / 2, 6_000),
      ],
      priceAt,
    );
    expect(trace.result.marketPriced).toEqual(['estimated']);
    expect(trace.lots.map((lot) => [lot.lotId, lot.marketPriced])).toEqual([
      ['estimated', true],
      ['recorded', undefined],
    ]);
    const [, , sale, later] = trace.steps;
    expect(sale.disposal).toMatchObject({ marketPriced: true, cost: 15_500 });
    expect(sale.disposal!.slices.map((slice) => slice.lot?.marketPriced)).toEqual([
      true,
      undefined,
    ]);
    expect(later.disposal!.marketPriced).toBeUndefined();
    // A disposal-only export keeps the qualification on every line of the sale.
    const lines = exportFifoSteps(trace, [sale, later]).trim().split('\r\n');
    const header = lines[0].split(',');
    const columns = (line: string) => {
      const cells = line.split(',');
      return [
        cells[header.indexOf('lot')],
        cells[header.indexOf('lot_cost_source')],
        cells[header.indexOf('disposal_cost_source')],
      ];
    };
    expect(lines.slice(1).map(columns)).toEqual([
      ['1', 'market-price-unconfirmed', 'market-price-unconfirmed'],
      ['2', '', 'market-price-unconfirmed'],
      ['2', '', ''],
    ]);
  });

  it('keeps a small balance exact after very large closed trades', () => {
    const big = 21_000_000 * BTC;
    const rows: LedgerRow[] = [];
    for (let i = 0; i < 5; i++) {
      rows.push(buy('buy-' + i, `2024-01-0${i + 1}T10:00:00Z`, big, 1_000_000_000_000));
      rows.push(sell('sell-' + i, `2024-01-0${i + 1}T11:00:00Z`, big, 1_000_000_000_000));
    }
    rows.push(buy('small', '2024-02-01T10:00:00Z', 1, 0.01));
    const trace = fifoSteps(rows);
    const last = trace.steps.length - 1;
    expect(trace.result.open.map((lot) => lot.sats)).toEqual([1]);
    expect(trace.totalsAfter(last)).toMatchObject({
      openLots: 1,
      sats: 1,
      knownSats: 1,
      knownCost: 0.01,
    });
    expect(trace.poolAfter(last)).toMatchObject({ sats: 1, lots: [{ remainingSats: 1 }] });
  });
});

describe('FIFO steps CSV', () => {
  it('lists each acquisition and each lot a sale used, with the pool after the step', () => {
    const trace = fifoSteps([
      buy('first', '2023-01-02T10:00:00Z', BTC, 10_000),
      buy('second', '2023-02-02T10:00:00Z', BTC, 20_000),
      sell('sale', '2023-06-15T10:00:00Z', 1.5 * BTC, 20_000),
    ]);
    const lines = exportFifoSteps(trace, trace.steps, () => 'Venue A')
      .trim()
      .split('\r\n');
    expect(lines).toHaveLength(5);
    expect(lines[4].split(',')).toEqual([
      '3',
      '2023-06-15',
      '2023-06-15T10:00:00Z',
      'sell',
      'sale',
      'Venue A',
      'csv',
      '150000000',
      '20000',
      '13333.33',
      'recorded',
      '0',
      '2',
      '2023-02-02',
      '50000000',
      '10000',
      '6666.67',
      '-3333.33',
      '133',
      'Within one year',
      '2024-02-03',
      '',
      '50000000',
      '10000',
      '50000000',
      '',
      '',
      '',
    ]);
  });
});

describe('steps without a disposal and cost 0 answers', () => {
  it("shows a withdrawal's network fee using a lot, without proceeds or gain", () => {
    const trace = fifoSteps([
      buy('b', '2024-01-01T10:00:00Z', BTC, 50_000),
      row('w', 'withdrawal', '2024-02-01T10:00:00Z', BTC / 2, { feeSats: 10_000 }),
    ]);
    expect(trace.steps.map((step) => [step.movement, step.kind])).toEqual([
      ['buy', 'acquire'],
      ['network-fee', 'outflow'],
    ]);
    expect(trace.steps[1]).toMatchObject({
      outflow: { cost: 5, slices: [{ lot: { lotId: 'b' }, sats: 10_000, usedUp: false }] },
    });
    expect(trace.steps[1].disposal).toBeUndefined();
    expect(trace.totalsAfter(1)).toMatchObject({ sats: BTC - 10_000, knownCost: 49_995 });
    expect(trace.poolAfter(1).lots).toMatchObject([{ lotId: 'b', change: 'reduced' }]);
    const line = exportFifoSteps(trace).trim().split('\r\n')[2];
    // Lot 1, 10,000 sats at 5 EUR, no proceeds or gain, pool after it.
    expect(line).toContain(
      ',1,2024-01-01,10000,5,,,,No disposal,,"Network fee: leaves the pool, no disposal",99990000,49995,',
    );
  });

  it('marks cost 0 as accepted or awaiting an answer', () => {
    const trace = fifoSteps([sell('s', '2024-02-01T10:00:00Z', 1000, 10)]);
    expect(exportFifoSteps(trace)).toContain('Cost 0 assumed: awaiting answer');
    expect(exportFifoSteps(trace, trace.steps, () => '', new Set(['s']))).toContain(
      'Cost 0 accepted by user',
    );
  });
});
