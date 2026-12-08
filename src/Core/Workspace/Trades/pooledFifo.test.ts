import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import {
  fifoYearStatus,
  germanFifoYears,
  section23Assessment,
  section23Limit,
  section23Result,
  soldOverOneYearSats,
} from './germanFifo';
import { ledgerKpis } from './ledgerQuery';
import { buildTradeLedger, seriesPriceAt } from './ledger';
import { createMappedImporter } from './import/mapped';
import { exportFifoSteps, exportFifoYear } from './tradeExports';
import { computeLedgerLots, currentCreditGross, fifoInputRows } from './ledgerLots';
import { blackBoxes } from './blackBoxes';
import {
  acknowledgeUncoveredSale,
  answerEurValues,
  enterCoveringPurchase,
  saveTrade,
} from './tradeEdits';
import { setTransactionFiat } from './transactionTrade';
import { addTradeDrafts } from './addTradeDrafts';
import { ledgerFifoSteps } from './fifoSteps';
import { tradeTime, type LedgerRow } from './ledger';
import { eurCents, type ReadonlyLotDisposal } from './lots';
import {
  ALL_POOL,
  computePooledFifo,
  eurValueQuestions,
  linkedFeeBookings,
  uncoveredSales,
} from './pooledFifo';
import type { Trade } from './tradeRecords';

const VENUE_A = 'venue-a';
const VENUE_B = 'venue-b';

/** A synthetic ledger row; amounts in sats and EUR. */
function row(
  id: string,
  kind: LedgerRow['kind'],
  occurredAt: string | undefined,
  sats: number | undefined,
  fields: Partial<LedgerRow> & { creditBasisEur?: number } = {},
): LedgerRow {
  const { creditBasisEur, ...rest } = fields;
  const fiatAmount = rest.fiatAmount;
  return {
    trade: {
      id,
      kind,
      source: 'csv',
      ...(creditBasisEur !== undefined && { creditBasisEur }),
    } as Trade,
    id,
    kind,
    occurredAt,
    time: tradeTime(occurredAt),
    sats,
    fiatCurrency: 'EUR',
    ...(fiatAmount !== undefined && sats ? { price: (fiatAmount * 1e8) / sats } : {}),
    walletIds: [],
    kycGroup: 'unknown',
    link: 'account',
    issues: [],
    warnings: [],
    ...rest,
  };
}

const buy = (id: string, at: string, sats: number, eur?: number, fields: Partial<LedgerRow> = {}) =>
  row(id, 'buy', at, sats, { accountId: VENUE_A, fiatAmount: eur, ...fields });
const sell = (
  id: string,
  at: string,
  sats: number,
  eur?: number,
  fields: Partial<LedgerRow> = {},
) => row(id, 'sell', at, sats, { accountId: VENUE_A, fiatAmount: eur, ...fields });

describe('pooled German FIFO', () => {
  it('sells the oldest purchase of any venue, so a sale on another exchange can be tax-free', () => {
    const result = computePooledFifo([
      buy('a-2020', '2020-03-01T10:00:00Z', 1_000_000, 100),
      buy('b-2024', '2024-01-10T10:00:00Z', 1_000_000, 400, { accountId: VENUE_B }),
      sell('b-sale', '2024-06-01T10:00:00Z', 1_000_000, 600, { accountId: VENUE_B }),
    ]);
    expect(result).toMatchObject({ method: 'fifo', review: [], notes: [] });
    expect(result.disposals).toMatchObject([
      {
        eventId: 'b-sale',
        pool: ALL_POOL,
        cost: 100,
        gain: 500,
        taxFreeSats: 1_000_000,
        slices: [{ lotId: 'a-2020', heldOverOneYear: true }],
      },
    ]);
    expect(result.open).toEqual([
      {
        lotId: 'b-2024',
        pool: ALL_POOL,
        acquiredAt: '2024-01-10T10:00:00Z',
        sats: 1_000_000,
        cost: 400,
      },
    ]);
    expect(germanFifoYears(result.disposals, result.review)[0]).toMatchObject({
      year: 2024,
      over: 500,
      within: 0,
      unresolvedSats: 0,
    });
  });

  it('ignores deposits, withdrawals and transfers between own places', () => {
    const trades = [
      buy('buy', '2022-01-01T10:00:00Z', 1_000_000, 100),
      sell('sale', '2023-06-01T10:00:00Z', 500_000, 90, { accountId: VENUE_B }),
    ];
    const moves = [
      row('out', 'withdrawal', '2022-02-01T10:00:00Z', 1_000_000, { accountId: VENUE_A }),
      row('in', 'deposit', '2022-02-02T10:00:00Z', 1_000_000, { accountId: VENUE_B }),
      row('own', 'withdrawal', '2022-03-01T10:00:00Z', 200_000, {
        accountId: VENUE_B,
        withdrawalOwner: 'confirmed',
      }),
      row('undated', 'deposit', undefined, 1),
    ];
    const plain = computePooledFifo(trades);
    expect(computePooledFifo([trades[0], ...moves, trades[1]])).toEqual(plain);
    expect(plain.disposals[0]).toMatchObject({ cost: 50, gain: 40 });
  });

  it('disposes of a withdrawal sent to someone else at the market price', () => {
    const result = computePooledFifo(
      [
        buy('buy', '2023-01-01T10:00:00Z', 1_000_000, 200),
        // A recorded fiat amount is no market price.
        row('gift', 'withdrawal', '2023-06-01T10:00:00Z', 400_000, {
          withdrawalOwner: 'rejected',
          fiatAmount: 1000,
          price: 250_000,
        }),
        row('paid', 'withdrawal', '2023-07-01T10:00:00Z', 100_000, {
          withdrawalOwner: 'rejected',
        }),
      ],
      () => 40_000,
    );
    expect(result.disposals).toMatchObject([
      { eventId: 'gift', sats: 400_000, proceeds: 160, cost: 80, gain: 80 },
      { eventId: 'paid', sats: 100_000, proceeds: 40, cost: 20, gain: 20 },
    ]);
    // Without a market price the proceeds stay unknown.
    const unpriced = computePooledFifo([
      buy('buy', '2023-01-01T10:00:00Z', 1_000_000, 200),
      row('gift', 'withdrawal', '2023-06-01T10:00:00Z', 400_000, {
        withdrawalOwner: 'rejected',
        fiatAmount: 1000,
        price: 250_000,
      }),
    ]);
    expect(unpriced.disposals[0].proceeds).toBeUndefined();
    expect(unpriced.notes).toMatchObject([{ kind: 'missing-eur', id: 'gift' }]);
  });

  it('values sats sold beyond the recorded purchases at cost 0, within one year, with a note', () => {
    const result = computePooledFifo([
      buy('buy', '2019-01-01', 100, 1),
      sell('sale', '2021-05-01', 300, 6),
    ]);
    expect(result.disposals[0]).toMatchObject({
      cost: 1,
      gain: 5,
      taxFreeSats: 100,
      taxableSats: 200,
      unknownDateSats: 0,
      unknownBasisSats: 0,
      slices: [
        { lotId: 'buy', sats: 100, heldOverOneYear: true },
        { sats: 200, cost: 0, heldOverOneYear: false, assumedZeroCost: true },
      ],
    });
    expect(result.review).toEqual([]);
    expect(result.notes).toEqual([
      { kind: 'uncovered-sale', id: 'sale', at: '2021-05-01', sats: 200 },
    ]);
    expect(germanFifoYears(result.disposals, result.review)[0]).toMatchObject({
      over: 1,
      within: 4,
      unresolvedSats: 0,
    });
  });

  it('runs acquisitions first on a German day with a date-only booking', () => {
    const covered = (rows: LedgerRow[]) => {
      const result = computePooledFifo([buy('old', '2020-01-01', 1000, 1), ...rows]);
      expect(result.notes).toEqual([]);
      return result.disposals[0].slices.map((slice) => slice.lotId);
    };
    // Both date-only, sale listed first.
    expect(
      covered([sell('sale', '2024-03-01', 1500, 30), buy('new', '2024-03-01', 1000, 20)]),
    ).toEqual(['old', 'new']);
    // A timed sale and a date-only purchase on the same day.
    expect(
      covered([sell('sale', '2024-03-01T08:00:00Z', 1500, 30), buy('new', '2024-03-01', 1000, 20)]),
    ).toEqual(['old', 'new']);
    // 23:30 UTC on 29 February is 1 March in Germany.
    expect(
      covered([sell('sale', '2024-02-29T23:30:00Z', 1500, 30), buy('new', '2024-03-01', 1000, 20)]),
    ).toEqual(['old', 'new']);
    // A different day keeps its own order.
    const earlier = computePooledFifo([
      sell('sale', '2024-02-29T20:00:00Z', 100, 2),
      buy('new', '2024-03-01', 1000, 20),
    ]);
    expect(earlier.notes).toMatchObject([{ kind: 'uncovered-sale', id: 'sale', sats: 100 }]);
  });

  it('keeps the ledger order for bookings at the same time', () => {
    const at = '2024-04-01T12:00:00Z';
    const result = computePooledFifo([
      buy('first', at, 1000, 10),
      buy('second', at, 1000, 30),
      sell('sale', at, 1000, 50),
    ]);
    expect(result.disposals[0]).toMatchObject({ cost: 10, slices: [{ lotId: 'first' }] });
    expect(result.notes).toEqual([]);
    // A sale listed before its purchase at the same time is not covered by it.
    const reversed = computePooledFifo([sell('sale', at, 1000, 50), buy('first', at, 1000, 10)]);
    expect(reversed.notes).toMatchObject([{ kind: 'uncovered-sale', sats: 1000 }]);
    expect(reversed.open).toMatchObject([{ lotId: 'first', sats: 1000 }]);
  });

  it('fills a missing or non-EUR amount from the price source and notes what has no price', () => {
    const rows = [
      buy('no-eur', '2024-01-01T10:00:00Z', 1_000_000),
      buy('usd', '2024-01-02T10:00:00Z', 1_000_000, 999, { fiatCurrency: 'USD', price: 99_900 }),
      sell('sale', '2024-02-01T10:00:00Z', 2_000_000),
    ];
    const priced = computePooledFifo(rows, () => 20_000);
    expect(priced.notes).toEqual([]);
    expect(priced.disposals[0]).toMatchObject({ proceeds: 400, cost: 400, gain: 0 });
    const unpriced = computePooledFifo(rows);
    expect(unpriced.notes.map((note) => [note.kind, note.id])).toEqual([
      ['missing-eur', 'no-eur'],
      ['missing-eur', 'usd'],
      ['missing-eur', 'sale'],
    ]);
    expect(unpriced.disposals[0]).toMatchObject({ unknownBasisSats: 2_000_000 });
    expect(unpriced.disposals[0].cost).toBeUndefined();
    expect(unpriced.disposals[0].proceeds).toBeUndefined();
  });

  it('splits a lot with cent-exact costs and proceeds', () => {
    const result = computePooledFifo([
      buy('a', '2024-01-01', 300, 1),
      buy('b', '2024-01-02', 100, 1),
      buy('c', '2024-01-03', 100, 1),
      sell('first', '2024-02-01', 100, 1),
      sell('second', '2024-03-01', 400, 10),
    ]);
    expect(result.disposals.map((d) => d.slices.map((s) => [s.lotId, s.sats, s.cost]))).toEqual([
      [['a', 100, 0.33]],
      [
        ['a', 200, 0.67],
        ['b', 100, 1],
        ['c', 100, 1],
      ],
    ]);
    const [year] = germanFifoYears(result.disposals, result.review);
    const second = year.slices.filter((slice) => slice.sale === 'second');
    expect(second.map((slice) => slice.proceeds)).toEqual([5, 2.5, 2.5]);
    // 1 - 0.33 on the first sale and 10 - (0.67 + 1 + 1) on the second.
    expect(year.within).toBe(8);
  });

  it('applies fiat and BTC fees, credits and skipped rows without questions', () => {
    const result = computePooledFifo(
      [
        buy('fiat-fee', '2024-01-01T10:00:00Z', 1_000_000, 100, { feeFiat: 1 }),
        buy('btc-fee', '2024-01-02T10:00:00Z', 1_000_000, 100, { feeSats: 1000 }),
        row('credit', 'rebate-credit', '2024-01-03T10:00:00Z', 900, {
          feeSats: 100,
          creditBasisEur: 0.5,
        }),
        row('free', 'affiliate-credit', '2024-01-04T10:00:00Z', 500),
        sell('sale', '2024-02-01T10:00:00Z', 1_000_000, 200, { feeFiat: 2 }),
        row('undated', 'buy', undefined, 1000, { fiatAmount: 1 }),
        row('no-amount', 'sell', '2024-03-01', undefined, { fiatAmount: 1 }),
      ],
      undefined,
    );
    expect(result.open.map((lot) => [lot.lotId, lot.sats, lot.cost])).toEqual([
      ['btc-fee', 998_900, 99.99],
      ['credit', 1000, 0.5],
      // A credit without a basis or a price has an unknown cost, not 0.
      ['free', 500, undefined],
    ]);
    expect(result.disposals.map((d) => [d.eventId, d.sats, d.proceeds, d.cost])).toEqual([
      // A BTC fee is valued at the trade price (and part of the purchase cost); like any
      // disposal it uses the oldest sats in the pool.
      ['btc-fee:fee', 1000, 0.1, 0.1],
      // A credit's BTC fee is valued at the credit's own rate: its basis per gross BTC.
      ['credit:fee', 100, 0.05, 0.01],
      ['sale', 1_000_000, 198, 101],
    ]);
    expect(result.skipped.map((r) => r.id)).toEqual(['undated', 'no-amount']);
    expect(result.notes.map((note) => [note.kind, note.id])).toEqual([
      ['missing-eur', 'free'],
      ['missing-date-or-amount', 'undated'],
      ['missing-date-or-amount', 'no-amount'],
    ]);
    // A dated sale of unknown quantity keeps its year incomplete, an undated booking every year.
    expect(result.review).toEqual([
      { id: 'undated', reason: 'Date missing' },
      { id: 'no-amount', at: '2024-03-01', reason: 'BTC amount missing' },
    ]);
    expect(result.unrecorded.size).toBe(0);
  });

  it('takes the BTC network fees of withdrawals out of the pool without a disposal, and ignores deposit fees', () => {
    const trades = [
      buy('buy', '2022-01-01T10:00:00Z', 1_000_000, 100),
      sell('sale', '2023-06-01T10:00:00Z', 500_000, 90),
    ];
    const at = '2022-05-01T10:00:00Z';
    const movementFee = (id: string, trade: Partial<Trade>, fields: Partial<LedgerRow> = {}) =>
      row(id, 'fee', at, 1000, { feeSats: 1000, ...fields, trade: { id, kind: 'fee', ...trade } });
    const moves = [
      row('out', 'withdrawal', at, 400_000, {
        accountId: VENUE_A,
        feeSats: 2000,
        trade: { id: 'out', kind: 'withdrawal', externalRef: 'withdrawal:w1' },
      }),
      row('in', 'deposit', '2022-05-02T10:00:00Z', 400_000, { accountId: VENUE_B, feeSats: 500 }),
      row('gift', 'withdrawal', '2022-07-01T10:00:00Z', 100_000, {
        withdrawalOwner: 'rejected',
        feeSats: 700,
      }),
      movementFee('by-source', { source: 'bitcoin-de' }),
      movementFee(
        'by-reference',
        { externalRef: 'fee:w1' },
        { accountId: VENUE_A, occurredAt: '2022-05-03T10:00:00Z' },
      ),
      movementFee('by-time', {}, { accountId: VENUE_A }),
    ];
    const result = computePooledFifo([trades[0], ...moves, trades[1]], () => 20_000);
    // Only the gift and the sale are disposals.
    expect(result.disposals.map((d) => [d.eventId, d.sats])).toEqual([
      ['gift', 100_000],
      ['sale', 500_000],
    ]);
    // The withdrawals' network fees, on them or booked separately, use the oldest lot at its
    // cost (100 EUR per 1,000,000 sats); the deposit's fee is no outflow of the user's. A fee
    // booking tied to a withdrawal leaves with it, directly after it, at its moment.
    expect(result.fees.map((f) => [f.eventId, f.sats, f.cost])).toEqual([
      ['out:fee', 2000, 0.2],
      ['by-reference:fee', 1000, 0.1],
      ['by-time:fee', 1000, 0.1],
      ['by-source:fee', 1000, 0.1],
      ['gift:fee', 700, 0.07],
    ]);
    expect(result.open).toMatchObject([{ lotId: 'buy', sats: 1_000_000 - 600_000 - 5700 }]);
    // The gift's and the sale's results do not change.
    const plain = computePooledFifo([...trades, moves[2]], () => 20_000);
    expect(result.disposals.map((d) => [d.proceeds, d.cost])).toEqual(
      plain.disposals.map((d) => [d.proceeds, d.cost]),
    );
    expect(result.notes).toEqual([]);
    // A fee booking that belongs to no movement and no trade is left out with a note.
    const loose = computePooledFifo([trades[0], movementFee('loose', {})], () => 20_000);
    expect(loose.disposals).toEqual([]);
    expect(loose.open).toMatchObject([{ lotId: 'buy', sats: 1_000_000 }]);
    expect(loose.notes).toEqual([{ kind: 'unlinked-fee', id: 'loose', at, sats: 1000 }]);
  });

  it('asks for missing EUR values, proposing the market price the calculation uses meanwhile', () => {
    const rows = [
      buy('bought', '2024-01-01T10:00:00Z', 1_000_000),
      row('credit', 'rebate-credit', '2024-01-05T10:00:00Z', 900, { feeSats: 100 }),
      sell('sold', '2024-02-01T10:00:00Z', 500_000),
      buy('valued', '2024-01-02T10:00:00Z', 1_000_000, 300),
      buy('undated', undefined as unknown as string, 1_000_000),
    ];
    const priceAt = (date: Date) => (date.getUTCMonth() === 0 ? 30_000 : undefined);
    expect(eurValueQuestions(rows, priceAt)).toEqual([
      {
        id: 'bought',
        kind: 'buy',
        at: '2024-01-01T10:00:00Z',
        sats: 1_000_000,
        price: 30_000,
        proposed: 300,
        imported: true,
      },
      {
        id: 'credit',
        kind: 'rebate-credit',
        at: '2024-01-05T10:00:00Z',
        sats: 1000,
        price: 30_000,
        proposed: 0.3,
        imported: true,
      },
      {
        id: 'sold',
        kind: 'sell',
        at: '2024-02-01T10:00:00Z',
        sats: 500_000,
        imported: true,
      },
    ]);
    const result = computePooledFifo(rows, priceAt);
    expect(result.marketPriced).toEqual(['bought', 'credit']);
    // Without a price the sale stays unknown, as a note.
    expect(result.notes).toMatchObject([{ kind: 'missing-eur', id: 'sold' }, { id: 'undated' }]);
    expect(result.disposals.find((d) => d.eventId === 'sold')?.proceeds).toBeUndefined();
  });

  it('stores an answer with its source, drops the source when the value changes, and stops asking', () => {
    let workspace = createWorkspace('EUR value answers', 'testnet4');
    const buyId = '50000000-0000-4000-8000-000000000101';
    const creditId = '50000000-0000-4000-8000-000000000102';
    workspace = saveTrade(workspace, {
      id: buyId,
      kind: 'buy',
      source: 'csv',
      occurredAt: '2024-01-01',
      sats: 1000,
    });
    workspace = saveTrade(workspace, {
      id: creditId,
      kind: 'affiliate-credit',
      source: 'csv',
      occurredAt: '2024-01-02',
      sats: 1000,
    });
    const priceAt = () => 50_000;
    workspace = answerEurValues(workspace, [
      { tradeId: buyId, eur: 0.5, source: 'market-price' },
      { tradeId: creditId, eur: 0.75, source: 'entered' },
    ]);
    const [bought, credited] = workspace.trades!.entries;
    expect(bought).toMatchObject({
      fiatAmount: 0.5,
      fiatCurrency: 'EUR',
      fiatAmountSource: 'market-price',
    });
    expect(credited).toMatchObject({ creditBasisEur: 0.75, fiatAmountSource: 'entered' });
    const { rows } = buildTradeLedger(workspace, undefined, priceAt);
    expect(eurValueQuestions(rows, priceAt)).toEqual([]);
    expect(rows[0].issues).not.toContain('fiat');
    // An answered booking is not asked again; editing its value drops the marker.
    expect(answerEurValues(workspace, [{ tradeId: buyId, eur: 9, source: 'entered' }])).toBe(
      workspace,
    );
    const edited = saveTrade(workspace, { ...bought, fiatAmount: 0.6 });
    expect(edited.trades!.entries[0].fiatAmountSource).toBeUndefined();
    expect(saveTrade(workspace, { ...bought, note: 'checked' }).trades!.entries[0]).toMatchObject({
      fiatAmountSource: 'market-price',
    });
  });

  it('lists an uncovered sale per booking only when sales exceed the earlier buys', () => {
    const covered = computePooledFifo([
      buy('buy', '2024-01-01', 1000, 10),
      sell('sale', '2024-02-01', 1000, 20),
    ]);
    expect(uncoveredSales(covered.notes, [])).toEqual([]);
    const rows = [
      buy('buy', '2024-01-01', 1000, 10),
      sell('sale', '2024-02-01', 1500, 30, { feeSats: 100 }),
      sell('known', '2024-03-01', 200, 4, {
        trade: {
          id: 'known',
          kind: 'sell',
          source: 'csv',
          uncoveredAcknowledged: true,
          uncoveredAcknowledgedSats: 200,
        },
      }),
      // Accepted before the quantity was stored: the user confirms again.
      sell('earlier', '2024-04-01', 100, 2, {
        trade: { id: 'earlier', kind: 'sell', source: 'csv', uncoveredAcknowledged: true },
      }),
    ];
    const result = computePooledFifo(rows, () => 2_000_000);
    expect(uncoveredSales(result.notes, rows)).toEqual([
      { id: 'sale', at: '2024-02-01', sats: 600, acknowledged: false },
      { id: 'known', at: '2024-03-01', sats: 200, acknowledged: true },
      { id: 'earlier', at: '2024-04-01', sats: 100, acknowledged: false },
    ]);
  });

  it('breaks a same-time tie by import order, not by trade ID', () => {
    const at = '2024-04-01T12:00:00Z';
    // The first imported purchase has the larger ID, so the ledger lists it second.
    const first = '50000000-0000-4000-8000-000000000009';
    const second = '50000000-0000-4000-8000-000000000001';
    let workspace = createWorkspace('Import order fixture', 'testnet4');
    for (const trade of [
      { id: first, kind: 'buy', source: 'csv', occurredAt: at, sats: 1000, fiatAmount: 10 },
      { id: second, kind: 'buy', source: 'csv', occurredAt: at, sats: 1000, fiatAmount: 30 },
      {
        id: '50000000-0000-4000-8000-000000000005',
        kind: 'sell',
        source: 'csv',
        occurredAt: '2024-05-01T12:00:00Z',
        sats: 1500,
        fiatAmount: 60,
      },
    ] as const)
      workspace = saveTrade(workspace, trade);
    const { rows } = buildTradeLedger(workspace, undefined);
    expect(rows.slice(0, 2).map((r) => r.id)).toEqual([second, first]);
    const lots = computeLedgerLots(workspace, rows, [], undefined, 'fifo');
    expect(lots.disposals[0].slices.map((s) => [s.lotId, s.sats, s.cost])).toEqual([
      [first, 1000, 10],
      [second, 500, 15],
    ]);
    expect(lots.open).toMatchObject([{ lotId: second, sats: 500, cost: 15 }]);
  });
});

describe('pooled German FIFO edge cases', () => {
  it('keeps timed bookings in time order on a day with a date-only booking', () => {
    const result = computePooledFifo([
      buy('date-only', '2024-03-01', 100, 1),
      sell('morning', '2024-03-01T08:00:00Z', 10_100, 101),
      buy('evening', '2024-03-01T16:00:00Z', 10_000, 100),
    ]);
    // The evening purchase does not cover the morning sale.
    expect(result.disposals[0].slices.map((s) => [s.lotId, s.sats])).toEqual([
      ['date-only', 100],
      [undefined, 10_000],
    ]);
    // A date-only sale runs after the day's timed purchases.
    const late = computePooledFifo([
      sell('date-only-sale', '2024-03-01', 1000, 10),
      buy('noon', '2024-03-01T11:00:00Z', 1000, 5),
    ]);
    expect(late.notes).toEqual([]);
  });

  it('assigns the same cost to a quantity however many fills sold it', () => {
    const fills = Array.from({ length: 500 }, (_, i) =>
      sell('fill' + i, '2024-02-01T10:00:00Z', 100, 0.01),
    );
    const result = computePooledFifo([buy('lot', '2024-01-01T10:00:00Z', 100_000, 1), ...fills]);
    const cost = result.disposals.reduce((sum, d) => sum + Math.round(d.cost! * 100), 0);
    expect(cost).toBe(50);
    expect(result.open).toMatchObject([{ lotId: 'lot', sats: 50_000, cost: 0.5 }]);
  });

  it('withholds the year of a dated sale whose BTC amount is missing', () => {
    const result = computePooledFifo([
      buy('buy', '2024-01-01', 1000, 10),
      row('unknown', 'sell', '2024-03-01', undefined, { fiatAmount: 1600 }),
    ]);
    const [year] = germanFifoYears(result.disposals, result.review, ['2024-03-01']);
    expect(year.review).toEqual([
      { id: 'unknown', at: '2024-03-01', reason: 'BTC amount missing' },
    ]);
    expect(section23Assessment(year, 0)).toBeUndefined();
    expect(exportFifoYear(year)).toContain('2024,unknown,2024-03-01,,,,,,,,,BTC amount missing');
  });

  it('values date-only bookings at the German day average, as the chart does', () => {
    // Midnight UTC at 10,000; the Berlin day's 24 hourly points average 21,500.
    const day = Date.parse('2024-02-29T23:00:00Z') / 1000;
    const series = {
      points: Array.from(
        { length: 25 },
        (_, i) => [day + i * 3600, i === 1 ? 1_000_000 : 2_200_000] as [number, number],
      ),
    };
    expect(seriesPriceAt(series)!(new Date('2024-03-01T00:00:00Z'))).toBe(10_000);
    const priceAt = seriesPriceAt(series)!;
    const credit = row('credit', 'rebate-credit', '2024-03-01', 1e8);
    const usd = buy('usd', '2024-03-01', 1e8, 20_000, { fiatCurrency: 'USD' });
    const result = computePooledFifo([credit, usd], priceAt);
    expect(result.open.map((lot) => lot.cost)).toEqual([21_500, 21_500]);
    expect(eurValueQuestions([credit], priceAt)).toMatchObject([{ price: 21_500 }]);
  });

  it('adds a fee charged in EUR to a trade settled in another currency', () => {
    const usd = buy('usd', '2024-01-01T10:00:00Z', 1e8, 1100, {
      fiatCurrency: 'USD',
      trade: { id: 'usd', kind: 'buy', source: 'csv', feeAmount: 10, feeCurrency: 'EUR' },
    });
    expect(computePooledFifo([usd], () => 1000).open[0].cost).toBe(1010);
  });

  it('ties a fee to a movement or trade only by a reference of the same importer and account', () => {
    const fee = row('fee', 'fee', '2024-03-01T10:00:00Z', 1000, {
      feeSats: 1000,
      accountId: VENUE_A,
      trade: { id: 'fee', kind: 'fee', source: 'csv', externalRef: 'fee:42' },
    });
    const withdrawal = row('out', 'withdrawal', '2024-01-01T10:00:00Z', 5000, {
      accountId: VENUE_B,
      trade: { id: 'out', kind: 'withdrawal', source: 'kraken', externalRef: 'withdrawal:42' },
    });
    const otherBuy = buy('other', '2024-01-01T10:00:00Z', 5000, 1, {
      accountId: VENUE_B,
      trade: { id: 'other', kind: 'buy', source: 'csv', externalRef: '42' },
    });
    const sameAccountBuy = buy('own', '2024-01-02T10:00:00Z', 5000, 1, {
      trade: { id: 'own', kind: 'buy', source: 'csv', externalRef: '42' },
    });
    // Neither the other importer's withdrawal nor the other account's buy claims the fee.
    const unlinked = computePooledFifo([withdrawal, otherBuy, fee], () => 20_000);
    expect(unlinked.disposals).toEqual([]);
    expect(unlinked.notes).toEqual([
      { kind: 'unlinked-fee', id: 'fee', at: '2024-03-01T10:00:00Z', sats: 1000 },
    ]);
    // The buy with the same reference at the same importer and account owns it, at any time.
    const tied = computePooledFifo([withdrawal, otherBuy, sameAccountBuy, fee], () => 20_000);
    expect(tied.disposals.map((d) => [d.eventId, d.sats])).toEqual([['fee:fee', 1000]]);
    expect(tied.notes).toEqual([]);
  });

  it("counts a fee booking at the account and time of a sale as that sale's fee", () => {
    const at = '2024-02-01T10:00:00Z';
    const fee = (id: string, fields: Partial<LedgerRow> = {}) =>
      row(id, 'fee', at, 1000, {
        feeSats: 1000,
        accountId: VENUE_A,
        trade: { id, kind: 'fee', source: 'csv', externalRef: id },
        ...fields,
      });
    const rows = [
      buy('buy', '2024-01-01T10:00:00Z', 1_000_000, 100),
      sell('sale', at, 500_000),
      fee('own'),
      fee('elsewhere', { accountId: VENUE_B }),
      fee('later', { occurredAt: '2024-02-01T10:00:01Z' }),
    ];
    const result = computePooledFifo(rows, () => 20_000);
    expect(result.disposals.map((d) => [d.eventId, d.sats])).toEqual([
      ['sale', 500_000],
      ['own:fee', 1000],
    ]);
    expect(result.notes.map((note) => [note.kind, note.id])).toEqual([
      ['unlinked-fee', 'elsewhere'],
      ['unlinked-fee', 'later'],
    ]);
    // A left-out fee asks for no EUR value; an undated one is no gap in any year.
    expect(eurValueQuestions(rows, () => 20_000).map((q) => q.id)).toEqual(['sale']);
    const undated = computePooledFifo(
      [rows[0], fee('undated', { occurredAt: undefined, time: undefined })],
      () => 20_000,
    );
    expect(undated.review).toEqual([]);
    expect(undated.skipped).toEqual([]);
    expect(undated.notes).toEqual([{ kind: 'unlinked-fee', id: 'undated', sats: 1000 }]);
  });

  it('leaves out a standalone BTC fee mapped from a CSV without a fee column', () => {
    const csv = 'date,type,btc\n2024-01-01 10:00,buy,0.01\n2024-02-01 10:00,fee,-0.001\n';
    const { drafts } = createMappedImporter({
      date: 'date',
      btc: 'btc',
      kind: 'type',
      kindValues: { buy: 'buy', fee: 'fee' },
      decimal: '.',
    }).parse(csv);
    expect(drafts[1]).toMatchObject({ kind: 'fee', sats: 100_000, feeAmount: 100_000 });
    let workspace = createWorkspace('Mapped fee', 'testnet4');
    // A fee saved earlier with only its BTC amount is read the same way.
    for (const [i, trade] of [
      { kind: 'buy', occurredAt: '2024-01-01T10:00:00Z', sats: 1_000_000, fiatAmount: 100 },
      { kind: 'fee', occurredAt: '2024-02-01T10:00:00Z', sats: 100_000 },
    ].entries())
      workspace = saveTrade(workspace, {
        id: '50000000-0000-4000-8000-00000000020' + i,
        source: 'csv',
        ...trade,
      } as Trade);
    const { rows } = buildTradeLedger(workspace, undefined);
    expect(rows[1].issues).not.toContain('sats');
    // Tied to no buy or sale, it is not a disposal; the note lists it.
    const lots = computeLedgerLots(workspace, rows, [], undefined, 'fifo');
    expect(lots.disposals).toEqual([]);
    expect(computePooledFifo(rows).notes).toEqual([
      { kind: 'unlinked-fee', id: rows[1].id, at: '2024-02-01T10:00:00Z', sats: 100_000 },
    ]);
    // At the account and time of the buy, it is the buy's own fee.
    const atBuy = rows.map((entry, i) => ({
      ...entry,
      accountId: VENUE_A,
      ...(i === 1 && { occurredAt: rows[0].occurredAt, time: rows[0].time }),
    }));
    expect(computePooledFifo(atBuy).disposals.map((d) => d.sats)).toEqual([100_000]);
  });
});

describe('German FIFO review round 2', () => {
  it('withholds the assessment for a purchase of unknown quantity and for an undated sale', () => {
    const rows = [
      row('unknown-buy', 'buy', '2025-01-10T10:00:00Z', undefined, { fiatAmount: 1500 }),
      sell('sale', '2025-02-01T10:00:00Z', 1e8, 1500),
    ];
    const result = computePooledFifo(rows);
    const [year] = germanFifoYears(result.disposals, result.review);
    // The known subtotal stays visible; the final assessment is withheld.
    expect(year.within).toBe(1500);
    expect(section23Assessment(year, 0)).toBeUndefined();

    const complete = computePooledFifo([
      buy('buy', '2025-01-10T10:00:00Z', 1e8, 1000),
      sell('sale', '2025-02-01T10:00:00Z', 1e8, 1500),
    ]);
    const [done] = germanFifoYears(complete.disposals, complete.review);
    expect(section23Assessment(done, 0)).toBe(0);
    const undated = computePooledFifo([
      buy('buy', '2025-01-10T10:00:00Z', 2e8, 2000),
      sell('sale', '2025-02-01T10:00:00Z', 1e8, 1500),
      row('undated-sale', 'sell', undefined, 1e8, { fiatAmount: 1500 }),
    ]);
    const [withGap] = germanFifoYears(undated.disposals, undated.review);
    expect(section23Assessment(withGap, 0)).toBeUndefined();
    expect(exportFifoYear(withGap)).toContain('2025,undated-sale,,,,,,,,,,Date missing');
  });

  it('converts a fee in the trade currency at the answered EUR value, else leaves it unknown', () => {
    const usd = (eurValue?: number) =>
      buy('usd', '2024-01-01T10:00:00Z', 1e8, 1100, {
        fiatCurrency: 'USD',
        trade: {
          id: 'usd',
          kind: 'buy',
          source: 'csv',
          feeAmount: 110,
          feeCurrency: 'USD',
          ...(eurValue !== undefined && { eurValue }),
        },
      });
    const sale = sell('sale', '2024-03-01T10:00:00Z', 1e8, 2020);
    const answered = computePooledFifo([usd(1000), sale]);
    expect(answered.disposals[0]).toMatchObject({ cost: 1100, gain: 920 });
    const [year] = germanFifoYears(answered.disposals, answered.review);
    expect(section23Assessment(year, 0)).toBe(0);
    // Valued at the market price meanwhile, the USD fee converts at that provisional rate.
    const open = computePooledFifo([usd(), sale], () => 1000);
    expect(open.disposals[0]).toMatchObject({ cost: 1100, gain: 920 });
  });

  it('values the own BTC fee of a foreign trade at its answered EUR value without a price source', () => {
    const fields = (currency: 'EUR' | 'USD') => ({
      fiatCurrency: currency,
      feeSats: 1_000_000,
      trade: {
        id: currency,
        kind: 'buy' as const,
        source: 'csv',
        ...(currency === 'USD' && { eurValue: 1000 }),
      },
    });
    const eur = computePooledFifo([buy('EUR', '2024-01-01T10:00:00Z', 1e8, 1000, fields('EUR'))]);
    const usd = computePooledFifo([buy('USD', '2024-01-01T10:00:00Z', 1e8, 1100, fields('USD'))]);
    for (const result of [eur, usd]) {
      expect(result.disposals[0]).toMatchObject({ proceeds: 10 });
      expect(result.open[0].cost).toBe(999.9);
    }
  });

  it('counts a trade fee with its own reference beside an unrelated withdrawal at that time', () => {
    const at = '2024-01-01';
    const rows = [
      buy('buy', at, 1e8, 1000, {
        trade: { id: 'buy', kind: 'buy', source: 'csv', externalRef: 'T1' },
      }),
      row('fee', 'fee', at, 100_000, {
        accountId: VENUE_A,
        feeSats: 100_000,
        trade: { id: 'fee', kind: 'fee', source: 'csv', externalRef: 'fee:T1' },
      }),
    ];
    const withdrawal = row('out', 'withdrawal', at, 5000, {
      accountId: VENUE_A,
      trade: { id: 'out', kind: 'withdrawal', source: 'csv', externalRef: 'withdrawal:W9' },
    });
    const held = (result: ReturnType<typeof computePooledFifo>) =>
      result.open.reduce((sum, lot) => sum + lot.sats, 0);
    expect(held(computePooledFifo(rows, () => 10_000))).toBe(99_900_000);
    expect(held(computePooledFifo([...rows, withdrawal], () => 10_000))).toBe(99_900_000);
    // Without a reference, a shared date ties the fee to neither: it is left out with a note.
    const unreferenced = { ...rows[1], trade: { id: 'fee', kind: 'fee' as const } };
    const dateOnly = computePooledFifo([rows[0], unreferenced, withdrawal], () => 10_000);
    expect(held(dateOnly)).toBe(1e8);
    expect(dateOnly.notes).toEqual([{ kind: 'unlinked-fee', id: 'fee', at, sats: 100_000 }]);
  });
});

describe('a buy or sale recorded in another currency', () => {
  it('asks for its EUR value, uses the market price meanwhile, and keeps the original amount', () => {
    const tradeId = '50000000-0000-4000-8000-000000000301';
    let workspace = createWorkspace('USD purchase', 'testnet4');
    workspace = saveTrade(workspace, {
      id: tradeId,
      kind: 'buy',
      occurredAt: '2024-01-10T10:00:00Z',
      sats: 5_000_000,
      fiatAmount: 2300,
      fiatCurrency: 'USD',
      source: 'csv',
    });
    const priceAt = () => 42_000;
    const ledger = () => buildTradeLedger(workspace, undefined, priceAt).rows;
    expect(eurValueQuestions(ledger(), priceAt)).toEqual([
      {
        id: tradeId,
        kind: 'buy',
        at: '2024-01-10T10:00:00Z',
        sats: 5_000_000,
        price: 42_000,
        proposed: 2100,
        imported: true,
        recorded: { amount: 2300, currency: 'USD' },
      },
    ]);
    expect(computePooledFifo(ledger(), priceAt)).toMatchObject({
      marketPriced: [tradeId],
      open: [{ cost: 2100 }],
    });
    workspace = answerEurValues(workspace, [{ tradeId, eur: 2150, source: 'entered' }]);
    expect(workspace.trades!.entries[0]).toMatchObject({
      fiatAmount: 2300,
      fiatCurrency: 'USD',
      eurValue: 2150,
      fiatAmountSource: 'entered',
    });
    expect(eurValueQuestions(ledger(), priceAt)).toEqual([]);
    expect(computePooledFifo(ledger(), priceAt)).toMatchObject({
      marketPriced: [],
      open: [{ cost: 2150 }],
    });
    // Changing the recorded amount makes the EUR value a question again.
    const edited = saveTrade(workspace, { ...workspace.trades!.entries[0], fiatAmount: 2400 });
    expect(edited.trades!.entries[0].eurValue).toBeUndefined();
    expect(edited.trades!.entries[0].fiatAmountSource).toBeUndefined();
    const noted = saveTrade(workspace, { ...workspace.trades!.entries[0], note: 'checked' });
    expect(noted.trades!.entries[0]).toMatchObject({ eurValue: 2150 });
  });

  it('exports a EUR value corrected in the editor as entered', () => {
    const buyId = '50000000-0000-4000-8000-000000000311';
    const saleId = '50000000-0000-4000-8000-000000000312';
    let workspace = createWorkspace('USD correction', 'testnet4');
    for (const trade of [
      { id: buyId, kind: 'buy' as const, occurredAt: '2024-01-10T10:00:00Z' },
      {
        id: saleId,
        kind: 'sell' as const,
        occurredAt: '2024-03-01T10:00:00Z',
        fiatAmount: 2500,
      },
    ])
      workspace = saveTrade(workspace, {
        sats: 5_000_000,
        fiatAmount: 2300,
        fiatCurrency: trade.kind === 'buy' ? 'USD' : 'EUR',
        source: 'csv',
        ...trade,
      });
    const priceAt = () => 42_000;
    workspace = answerEurValues(workspace, [{ tradeId: buyId, eur: 2100, source: 'market-price' }]);
    const entry = () => workspace.trades!.entries.find((trade) => trade.id === buyId)!;
    // The editor's "Value in EUR" field saves the typed amount as an entry.
    workspace = saveTrade(workspace, { ...entry(), eurValue: 2000, fiatAmountSource: 'entered' });
    expect(entry()).toMatchObject({ eurValue: 2000, fiatAmountSource: 'entered' });
    const { rows } = buildTradeLedger(workspace, undefined, priceAt);
    const lots = computeLedgerLots(workspace, rows, [], undefined, 'fifo', priceAt);
    const [year] = germanFifoYears(lots.disposals, lots.review);
    const sources = new Map(
      rows.flatMap((row) =>
        row.trade.fiatAmountSource ? [[row.id, row.trade.fiatAmountSource] as const] : [],
      ),
    );
    expect(exportFifoYear(year, 0, new Set(lots.marketPriced), sources)).toContain(
      'Purchase: EUR value entered',
    );
    // A new BTC amount still makes the EUR value a question again.
    const resized = saveTrade(workspace, { ...entry(), sats: 6_000_000 });
    expect(resized.trades!.entries.find((trade) => trade.id === buyId)).not.toHaveProperty(
      'eurValue',
    );
  });
});

describe('a USD trade with a USD fee before its EUR value is answered', () => {
  const at = '2024-02-10T10:00:00Z';
  const usdBuy = (eurValue?: number) =>
    buy('usd-buy', at, 10_000_000, 4000, {
      fiatCurrency: 'USD',
      trade: {
        id: 'usd-buy',
        kind: 'buy',
        source: 'csv',
        feeAmount: 10,
        feeCurrency: 'USD',
        ...(eurValue !== undefined && { eurValue, fiatAmountSource: 'entered' as const }),
      },
    });
  // €42,374 per BTC values the 0.1 BTC at €4,237.40 meanwhile.
  const priceAt = () => 42_374;

  it('converts the fee at the provisional market value, so the cost is known', () => {
    const result = computePooledFifo([usdBuy()], priceAt);
    expect(result.marketPriced).toEqual(['usd-buy']);
    expect(result.open).toMatchObject([{ lotId: 'usd-buy', cost: 4247.99 }]);
    expect(result.notes).toEqual([]);
  });

  it('gives a provisional gain for a USD sale with a USD fee', () => {
    const sale = sell('usd-sale', '2024-06-01T10:00:00Z', 10_000_000, 5000, {
      fiatCurrency: 'USD',
      trade: { id: 'usd-sale', kind: 'sell', source: 'csv', feeAmount: 20, feeCurrency: 'USD' },
    });
    const result = computePooledFifo([usdBuy(), sale], () => 42_374);
    expect(result.marketPriced).toEqual(['usd-buy', 'usd-sale']);
    // Proceeds €4,237.40 − $20 × 4,237.40 / 5,000 = €4,220.45; cost €4,247.99.
    expect(result.disposals[0]).toMatchObject({ proceeds: 4220.45, cost: 4247.99 });
    expect(result.disposals[0].gain).toBeCloseTo(-27.54, 2);
  });

  it('keeps an answered EUR value ahead of the market value for the fee too', () => {
    const result = computePooledFifo([usdBuy(4000)], priceAt);
    expect(result.marketPriced).toEqual([]);
    expect(result.open).toMatchObject([{ cost: 4010 }]);
  });
});

describe('a BTC fee booked separately from its trade', () => {
  const at = '2024-01-01T10:00:00Z';
  const saleAt = '2024-06-01T10:00:00Z';
  const feeRow = (id: string, when: string, fields: Partial<LedgerRow> = {}) =>
    row(id, 'fee', when, 1e6, { accountId: VENUE_A, feeSats: 1e6, ...fields });
  const annual = (rows: LedgerRow[], priceAt?: () => number) => {
    const result = computePooledFifo(rows, priceAt);
    const [year] = germanFifoYears(result.disposals, result.review);
    return {
      within: year?.within,
      held: result.open.reduce((sum, lot) => sum + lot.sats, 0),
      open: result.open.map((lot) => lot.cost),
      disposals: result.disposals.map((d) => [d.sats, d.proceeds, d.cost, d.gain]),
      notes: result.notes,
    };
  };

  it('counts like the fee on the buy it belongs to', () => {
    const sale = sell('sale', saleAt, 99e6, 1100);
    const inline = annual([buy('buy', at, 1e8, 1000, { feeSats: 1e6 }), sale], () => 900);
    const linked = annual([buy('buy', at, 1e8, 1000), feeRow('fee', at), sale], () => 900);
    expect(linked).toEqual(inline);
    expect(inline.within).toBe(100);
    expect(inline.held).toBe(0);
  });

  it('counts like the fee on the sale it belongs to', () => {
    const purchase = buy('buy', at, 1e8, 1000);
    const inline = annual([purchase, sell('sale', saleAt, 99e6, 1100, { feeSats: 1e6 })]);
    const linked = annual([purchase, sell('sale', saleAt, 99e6, 1100), feeRow('fee', saleAt)]);
    expect(linked).toEqual(inline);
    expect(inline.within).toBe(100);
    expect(inline.disposals).toContainEqual([1e6, 11.11, 10, 1.11]);
  });

  it("values a fee tied by reference at its trade's rate, also for a BTC credit", () => {
    const priceAt = (date: Date) => (date.getUTCMonth() === 0 ? 1000 : 2000);
    const ref = (id: string, externalRef: string, kind: Trade['kind']) => ({
      trade: { id, kind, source: 'csv', externalRef } as Trade,
    });
    const credit = row('credit', 'rebate-credit', at, 1e8, {
      accountId: VENUE_A,
      ...ref('credit', '7', 'rebate-credit'),
    });
    const fee = feeRow('fee', '2024-03-01T10:00:00Z', ref('fee', 'fee:7', 'fee'));
    const result = computePooledFifo([credit, fee], priceAt);
    // The fee was withheld from the credit: the gross receipt is acquired, and the fee
    // leaves at the credit's moment, so the booked 1 BTC stays at its own cost.
    expect(result.open).toMatchObject([{ sats: 1e8, cost: 1000 }]);
    expect(result.disposals).toMatchObject([
      { eventId: 'fee:fee', at, sats: 1e6, proceeds: 10, cost: 10 },
    ]);
  });

  it('ties a fee by time only when both record the same instant', () => {
    const purchase = buy('buy', '2024-01-01', 1e8, 1000);
    const dateOnly = annual([purchase, feeRow('fee', '2024-01-01')], () => 1000);
    expect(dateOnly.held).toBe(1e8);
    expect(dateOnly.notes).toEqual([
      { kind: 'unlinked-fee', id: 'fee', at: '2024-01-01', sats: 1e6 },
    ]);
    const offset = annual(
      [buy('buy', at, 1e8, 1000), feeRow('fee', '2024-01-01T11:00:00+01:00')],
      () => 1000,
    );
    expect(offset.held).toBe(99e6);
    expect(offset.notes).toEqual([]);
  });

  it('ties a reference only within one venue account or wallet', () => {
    const inWallet = (id: string, kind: Trade['kind'], walletId: string, externalRef: string) => ({
      walletIds: [walletId],
      trade: { id, kind, source: 'csv', externalRef, walletId } as Trade,
    });
    const purchase = row('buy', 'buy', at, 1e8, {
      fiatAmount: 1000,
      ...inWallet('buy', 'buy', 'A', '42'),
    });
    const fee = (walletId: string) =>
      row('fee', 'fee', '2024-03-01T10:00:00Z', 1e6, {
        feeSats: 1e6,
        ...inWallet('fee', 'fee', walletId, 'fee:42'),
      });
    const elsewhere = computePooledFifo([purchase, fee('B')], () => 1000);
    expect(elsewhere.disposals).toEqual([]);
    expect(elsewhere.notes).toMatchObject([{ kind: 'unlinked-fee', id: 'fee' }]);
    const same = computePooledFifo([purchase, fee('A')], () => 1000);
    expect(same.disposals.map((d) => [d.eventId, d.sats])).toEqual([['fee:fee', 1e6]]);
  });
});

describe('a provisional EUR value', () => {
  it('books the same cost as the accepted market price', () => {
    const usd = (eurValue?: number) =>
      buy('usd', '2024-01-01T10:00:00Z', 2_370_012, 1100, {
        fiatCurrency: 'USD',
        trade: {
          id: 'usd',
          kind: 'buy',
          source: 'csv',
          feeAmount: 10,
          feeCurrency: 'USD',
          ...(eurValue !== undefined && { eurValue, fiatAmountSource: 'market-price' }),
        },
      });
    const priceAt = () => 42_000;
    const [question] = eurValueQuestions([usd()], priceAt);
    expect(question.proposed).toBe(995.41);
    const provisional = computePooledFifo([usd()], priceAt).open[0].cost;
    const confirmed = computePooledFifo([usd(question.proposed)], priceAt).open[0].cost;
    expect(provisional).toBe(confirmed);
    expect(confirmed).toBe(1004.46);
  });
});

/** The ledger as the QA driver builds it: trades on venue accounts, through the real ledger,
 * German FIFO, the tax years and the KPIs. */
function qaLedger(trades: Record<string, unknown>[], price?: number) {
  const accounts = [...new Set(trades.flatMap((trade) => (trade.accountId as string) ?? []))];
  const workspace = {
    ...createWorkspace('qa', 'testnet4'),
    trades: {
      entries: trades as unknown as Trade[],
      venueAccounts: accounts.map((id, i) => ({
        id,
        counterpartyId: '60000000-0000-4000-8000-' + String(i).padStart(12, '0'),
      })),
    },
  } as ReturnType<typeof createWorkspace>;
  const priceAt = price === undefined ? undefined : () => price;
  const { rows } = buildTradeLedger(workspace, undefined, priceAt);
  const lots = computeLedgerLots(workspace, rows, [], undefined, 'fifo', priceAt);
  const years = germanFifoYears(lots.disposals, lots.review);
  const pool = lots.open.reduce(
    (sum, lot) => ({ sats: sum.sats + lot.sats, cost: sum.cost + (lot.cost ?? 0) }),
    { sats: 0, cost: 0 },
  );
  return { workspace, rows, lots, years, pool, kpis: ledgerKpis(rows) };
}

const trade = (
  id: string,
  kind: Trade['kind'],
  occurredAt: string,
  fields: Record<string, unknown> = {},
) => ({ id, kind, occurredAt, accountId: 'A', source: 'csv', ...fields });

describe('a separately booked fee counts with its trade (QA F1, F2, BUG-1, BUG-2)', () => {
  const at = '2024-02-10T12:00:00Z';
  const purchases = [
    trade('old', 'buy', '2022-01-10T12:00:00Z', { sats: 10_000_000, fiatAmount: 2000 }),
    trade('young', 'buy', '2024-01-10T12:00:00Z', { sats: 10_000_000, fiatAmount: 4000 }),
  ];
  const btcFee = { feeAmount: 100_000, feeCurrency: 'BTC' };
  const first = (fields = {}) =>
    trade('first', 'sell', at, { sats: 9_950_000, fiatAmount: 4975, ...fields });
  const second = (when = at) =>
    trade('second', 'sell', when, { sats: 5_000_000, fiatAmount: 2995 });
  const fee = (when: string, fields = {}) => trade('f', 'fee', when, { ...btcFee, ...fields });
  const result = (trades: Record<string, unknown>[]) => {
    const { years, pool } = qaLedger(trades, 50_000);
    const year = years.find((y) => y.year === 2024)!;
    return {
      within: year.within,
      over: year.over,
      section23: section23Assessment(year, 0),
      pool,
    };
  };

  it("leaves the pool directly after its trade, at the trade's moment, however it was imported", () => {
    const inline = result([...purchases, first(btcFee), second()]);
    expect(inline).toEqual({
      within: 1000,
      over: 2950,
      section23: 1000,
      pool: { sats: 4_950_000, cost: 1980 },
    });
    // Booked after both sales, before its sale, and tied by reference at a later time while
    // another sale happens in between.
    expect(result([...purchases, first(), second(), fee(at)])).toEqual(inline);
    expect(result([fee(at), ...purchases, first(), second()])).toEqual(inline);
    // The fee booking's disposal names the sale it belongs to, like the sale's own fee.
    const fees = (trades: Record<string, unknown>[]) =>
      qaLedger(trades, 50_000)
        .lots.disposals.filter((d) => d.movement === 'btc-fee')
        .map((d) => [d.eventId, d.feeOf]);
    expect(fees([...purchases, first(btcFee), second()])).toEqual([['first:fee', 'first']]);
    expect(fees([fee(at), ...purchases, first(), second()])).toEqual([['f:fee', 'first']]);
    expect(
      result([
        ...purchases,
        first({ externalRef: 'ct-first' }),
        second('2024-02-10T12:00:01Z'),
        fee('2024-02-10T12:00:02Z', { externalRef: 'ct-first' }),
      ]),
    ).toEqual(inline);
  });

  it('adds a fee in EUR to the cost or deducts it from the proceeds, and to the fee KPIs', () => {
    const inline = qaLedger([
      trade('b', 'buy', '2024-01-10T12:00:00Z', {
        sats: 10_000_000,
        fiatAmount: 2000,
        feeAmount: 20,
        feeCurrency: 'EUR',
      }),
      trade('s', 'sell', '2024-02-10T12:00:00Z', {
        sats: 4_000_000,
        fiatAmount: 1600,
        feeAmount: 40,
        feeCurrency: 'EUR',
      }),
    ]);
    const separate = qaLedger([
      trade('b', 'buy', '2024-01-10T12:00:00Z', {
        sats: 10_000_000,
        fiatAmount: 2000,
        externalRef: 'c-buy',
      }),
      trade('s', 'sell', '2024-02-10T12:00:00Z', {
        sats: 4_000_000,
        fiatAmount: 1600,
        externalRef: 'c-sell',
      }),
      trade('fb', 'fee', '2024-01-10T12:00:00Z', {
        feeAmount: 20,
        feeCurrency: 'EUR',
        externalRef: 'c-buy',
      }),
      trade('fs', 'fee', '2024-02-10T12:00:00Z', {
        feeAmount: 40,
        feeCurrency: 'EUR',
        externalRef: 'c-sell',
      }),
    ]);
    for (const ledger of [inline, separate]) {
      expect(ledger.lots.disposals).toMatchObject([{ proceeds: 1560, cost: 808, gain: 752 }]);
      expect(ledger.pool).toEqual({ sats: 6_000_000, cost: 1212 });
      expect(ledger.lots.notes).toEqual([]);
      expect(ledger.kpis.feesFiat).toBe(60);
    }
    expect(separate.kpis.averageBuyPriceWithFees).toBe(inline.kpis.averageBuyPriceWithFees);
    expect(separate.kpis.averageSellPriceAfterFees).toBe(inline.kpis.averageSellPriceAfterFees);
    // A filter that hides the fee bookings keeps them with their trades.
    const trades = separate.rows.filter((r) => r.kind !== 'fee');
    expect(ledgerKpis(trades, separate.rows).feesFiat).toBe(60);
    // A fee in EUR tied to no trade is left out with a note, not silently.
    const loose = qaLedger([
      trade('b', 'buy', '2024-01-10T12:00:00Z', { sats: 10_000_000, fiatAmount: 2000 }),
      trade('f', 'fee', '2024-03-01T12:00:00Z', { feeAmount: 5, feeCurrency: 'EUR' }),
    ]);
    expect(loose.lots.notes).toEqual([
      {
        kind: 'unlinked-fee',
        id: 'f',
        at: '2024-03-01T12:00:00Z',
        fiat: { amount: 5, currency: 'EUR' },
      },
    ]);
    expect(loose.pool).toEqual({ sats: 10_000_000, cost: 2000 });
  });

  it("acquires a credit's gross receipt once, with the fee on it or booked separately", () => {
    const price = 55_537;
    const credit = (fields = {}) =>
      trade('c', 'affiliate-credit', '2024-01-01T10:00:00Z', { sats: 1_000_000, ...fields });
    const inline = qaLedger([credit({ feeAmount: 10_000, feeCurrency: 'BTC' })], price);
    const linked = qaLedger(
      [
        credit(),
        trade('f', 'fee', '2024-01-01T10:00:00Z', { feeAmount: 10_000, feeCurrency: 'BTC' }),
      ],
      price,
    );
    expect(inline.pool).toEqual({ sats: 1_000_000, cost: 555.37 });
    expect(linked.pool).toEqual(inline.pool);
    expect(linked.lots.disposals.map((d) => [d.sats, d.proceeds, d.cost])).toEqual(
      inline.lots.disposals.map((d) => [d.sats, d.proceeds, d.cost]),
    );
    // The question proposes the gross value the calculation uses.
    expect(eurValueQuestions(linked.rows, () => price)).toMatchObject([
      { id: 'c', sats: 1_010_000, proposed: 560.92 },
    ]);
  });
});

describe('provisional results in the exports (QA F4)', () => {
  const oversold = (acknowledged: boolean) =>
    qaLedger([
      trade('b', 'buy', '2024-01-10T12:00:00Z', { sats: 5_000_000, fiatAmount: 2000 }),
      trade('s', 'sell', '2024-02-10T12:00:00Z', {
        sats: 8_000_000,
        fiatAmount: 4000,
        ...(acknowledged && { uncoveredAcknowledged: true, uncoveredAcknowledgedSats: 3_000_000 }),
      }),
    ]);

  it('says whether cost 0 was accepted, and is provisional until it is', () => {
    const csv = (acknowledged: boolean) => {
      const { lots, rows, years } = oversold(acknowledged);
      const accepted = new Set(
        uncoveredSales(lots.notes, rows).flatMap((sale) => (sale.acknowledged ? [sale.id] : [])),
      );
      const [year] = years;
      const [flagged] = germanFifoYears(lots.disposals, lots.review, [], {
        marketPriced: new Set(),
        acknowledged: accepted,
      });
      expect(flagged.provisional).toBe(!acknowledged);
      expect(fifoYearStatus(year, new Set(), accepted)).toMatchObject({
        provisional: !acknowledged,
        [acknowledged ? 'acceptedZeroCostSats' : 'awaitingZeroCostSats']: 3_000_000,
      });
      return exportFifoYear(year, 0, new Set(), new Map(), { acknowledged: accepted });
    };
    const awaiting = csv(false);
    const accepted = csv(true);
    expect(awaiting).toContain('Cost 0 assumed: awaiting answer');
    expect(awaiting).toMatch(/Known within one year,,,2000,Provisional/);
    expect(accepted).toContain('Cost 0 accepted by user');
    expect(accepted).toMatch(/Known within one year,,,2000,Calculated/);
    expect(accepted).toMatch(/"Gain after Freigrenze, before loss carryovers",,,2000,,,\r\n/);
  });

  it('is provisional while a market price awaits confirmation', () => {
    const { lots, years } = qaLedger(
      [
        trade('b', 'buy', '2024-01-10T12:00:00Z', { sats: 5_000_000 }),
        trade('s', 'sell', '2024-02-10T12:00:00Z', { sats: 5_000_000, fiatAmount: 4000 }),
      ],
      50_000,
    );
    const marketPriced = new Set(lots.marketPriced);
    expect(fifoYearStatus(years[0], marketPriced, new Set())).toMatchObject({
      provisional: true,
      marketPricedSlices: 1,
    });
    expect(exportFifoYear(years[0], 0, marketPriced)).toMatch(
      /Known within one year,,,1500,Provisional/,
    );
  });

  it("names each sale's account and the method in the year CSV", () => {
    const { years } = qaLedger([
      trade('b', 'buy', '2024-01-10T12:00:00Z', { sats: 5_000_000, fiatAmount: 2000 }),
      trade('s', 'sell', '2024-02-10T12:00:00Z', { sats: 5_000_000, fiatAmount: 4000 }),
    ]);
    const csv = exportFifoYear(years[0], 0, new Set(), new Map(), {
      location: (place) => (place === 'account:A' ? 'Venue A' : place),
      appVersion: '1.2.3',
    });
    expect(csv).toContain('2024,s,2024-02-10,Venue A,b,');
    expect(csv).toContain(
      'One FIFO pool across all exchanges and wallets (deliberately not per wallet as in BMF letter of 06.03.2025, Rz. 61).',
    );
    expect(csv).toContain(
      "Withdrawals marked 'sent to someone else' are counted as disposals at market price, gifts included (owner's reporting convention; a gift can produce a gain or a loss).",
    );
    expect(csv).toContain(
      'Freigrenze, not a tax-free allowance; per person; covers all private disposals',
    );
    expect(csv).toContain('Method: App version,,,,1.2.3');
  });
});

describe('a loss year', () => {
  it('shows the signed net loss for carryover, while the Freigrenze result stays 0', () => {
    const { years } = qaLedger([
      trade('b', 'buy', '2024-01-10T12:00:00Z', { sats: 5_000_000, fiatAmount: 2000 }),
      trade('s', 'sell', '2024-02-10T12:00:00Z', { sats: 5_000_000, fiatAmount: 1500 }),
    ]);
    expect(section23Result(years[0], 0)).toEqual({
      total: -500,
      limit: 1000,
      taxable: 0,
      loss: -500,
    });
    expect(section23Assessment(years[0], 0)).toBe(0);
    expect(section23Limit(2023)).toBe(600);
    expect(exportFifoYear(years[0], 0)).toMatch(/Net §23 loss,,,-500,"Not taxable; can be carried/);
  });
});

describe('a withdrawal network fee (QA SPEC-3)', () => {
  it('leaves the pool without a disposal, so a later sale uses the real lots', () => {
    const ledger = qaLedger(
      [
        trade('old', 'buy', '2022-01-10T12:00:00Z', { sats: 1_000_000, fiatAmount: 100 }),
        trade('young', 'buy', '2024-01-10T12:00:00Z', { sats: 1_000_000, fiatAmount: 400 }),
        trade('w', 'withdrawal', '2024-01-20T12:00:00Z', {
          sats: 500_000,
          feeAmount: 10_000,
          feeCurrency: 'BTC',
        }),
        trade('s', 'sell', '2024-06-01T12:00:00Z', { sats: 1_000_000, fiatAmount: 600 }),
      ],
      50_000,
    );
    expect(ledger.lots.fees).toMatchObject([{ eventId: 'w:fee', sats: 10_000, cost: 1 }]);
    // Without the fee the sale would be held over one year in full.
    expect(ledger.lots.disposals).toMatchObject([
      { eventId: 's', taxFreeSats: 990_000, taxableSats: 10_000 },
    ]);
    expect(ledger.pool).toEqual({ sats: 990_000, cost: 396 });
    expect(ledger.years[0]).toMatchObject({ year: 2024 });
  });
});

describe('cent rounding (QA R-1)', () => {
  it('rounds half a cent away from zero', () => {
    expect(eurCents(0.575)).toBe(58);
    expect(eurCents(1.005)).toBe(101);
    expect(eurCents(-1.005)).toBe(-101);
    // A lot of exactly 0.575 EUR keeps its cost in cents.
    const result = computePooledFifo([buy('b', '2024-01-01T10:00:00Z', 1000, 0.575)]);
    expect(result.open[0].cost).toBe(0.58);
    const fee = computePooledFifo([buy('c', '2024-01-01T10:00:00Z', 1000, 1.005)]);
    expect(fee.open[0].cost).toBe(1.01);
  });
});

describe('sold after one year (QA F3)', () => {
  it('counts sales only, not BTC fees or BTC sent to someone else', () => {
    const { lots } = qaLedger(
      [
        trade('old', 'buy', '2022-01-10T12:00:00Z', { sats: 10_000_000, fiatAmount: 2000 }),
        trade('young', 'buy', '2024-01-10T12:00:00Z', { sats: 10_000_000, fiatAmount: 4000 }),
        trade('first', 'sell', '2024-02-10T12:00:00Z', {
          sats: 9_950_000,
          fiatAmount: 4975,
          feeAmount: 100_000,
          feeCurrency: 'BTC',
        }),
      ],
      50_000,
    );
    expect(lots.disposals.reduce((sum, d) => sum + d.taxFreeSats, 0)).toBe(10_000_000);
    expect(soldOverOneYearSats(lots.disposals)).toBe(9_950_000);
  });
});

describe('verified tax-engine fixes (F1 to F20)', () => {
  const U = (n: number) => '50000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const ACC = '70000000-0000-4000-8000-000000000001';
  const tu = (n: number, kind: Trade['kind'], occurredAt: string | undefined, fields = {}) => ({
    id: U(n),
    kind,
    occurredAt,
    accountId: ACC,
    source: 'csv',
    ...fields,
  });
  const yearOf = (years: ReturnType<typeof germanFifoYears>, year: number) =>
    years.find((y) => y.year === year)!;
  const gains = (lots: { disposals: readonly { eventId: string; gain?: number }[] }) =>
    lots.disposals.map((d) => [d.eventId, d.gain]);

  it('imports a standalone EUR fee row without BTC and counts it with its trade (F1)', () => {
    const mapping = {
      date: 'date',
      btc: 'btc',
      kind: 'type',
      fee: 'fee',
      fiat: 'eur',
      reference: 'ref',
      kindValues: { buy: 'buy', sell: 'sell', fee: 'fee' },
      decimal: '.',
    } as const;
    for (const btc of ['', '0']) {
      const csv =
        'date,type,btc,eur,fee,ref\n' +
        '2024-01-10 12:00,buy,0.1,2000,,c-buy\n' +
        `2024-01-10 12:00,fee,${btc},,20,c-buy\n` +
        '2024-02-10 12:00,sell,-0.04,1600,,c-sell\n' +
        `2024-02-10 12:00,fee,${btc},,40,c-sell\n`;
      const parsed = createMappedImporter({
        ...mapping,
        kindValues: { ...mapping.kindValues },
      }).parse(csv);
      expect(parsed.skipped).toEqual([]);
      expect(parsed.drafts[1]).toMatchObject({ kind: 'fee', feeAmount: 20, feeCurrency: 'EUR' });
      const empty = {
        ...createWorkspace('F1', 'testnet4'),
        trades: { entries: [], venueAccounts: [{ id: ACC, counterpartyId: U(99) }] },
      };
      let id = 0;
      const { workspace, added } = addTradeDrafts(
        empty,
        parsed.drafts,
        { accountId: ACC },
        { createId: () => U(++id) },
      );
      expect(added).toHaveLength(4);
      expect(added[1]).not.toHaveProperty('sats');
      // Importing the same file again adds nothing.
      expect(addTradeDrafts(workspace, parsed.drafts, { accountId: ACC }).added).toEqual([]);
      const { rows } = buildTradeLedger(workspace, undefined);
      const lots = computeLedgerLots(workspace, rows, [], undefined, 'fifo');
      expect(lots.disposals.map((d) => d.gain)).toEqual([752]);
      expect(lots.open.reduce((sum, lot) => sum + (lot.cost ?? 0), 0)).toBe(1212);
      expect(ledgerKpis(rows, fifoInputRows(workspace, rows)).feesFiat).toBe(60);
    }
  });

  it("processes a withdrawal's fee booking at the withdrawal, directly after it (F2)", () => {
    const lots = [
      trade('old', 'buy', '2024-01-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 100 }),
      trade('young', 'buy', '2024-02-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 400 }),
    ];
    const sale = trade('s', 'sell', '2024-04-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 1500 });
    const fee = { feeAmount: 1_000_000, feeCurrency: 'BTC' };
    const withdrawal = (fields = {}) =>
      trade('w', 'withdrawal', '2024-03-01T10:00:00Z', {
        sats: 500_000,
        externalRef: 'W1',
        ...fields,
      });
    const later = trade('wf', 'fee', '2024-05-01T10:00:00Z', { ...fee, externalRef: 'W1' });
    const inline = qaLedger([...lots, withdrawal(fee), sale]);
    const separate = qaLedger([...lots, withdrawal(), sale, later]);
    const outflows = (result: typeof inline, price?: number) =>
      computePooledFifo(
        fifoInputRows(result.workspace, result.rows),
        price === undefined ? undefined : () => price,
      ).fees.map((f) => [f.at, f.cost]);
    for (const result of [inline, separate]) {
      expect(gains(result.lots)).toEqual([['s', 1100]]);
      expect(outflows(result)).toEqual([['2024-03-01T10:00:00Z', 100]]);
    }
    // Sent to someone else: the same, after the disposal at the market price.
    const sent = { sentToSomeoneElse: true };
    const gift = qaLedger([...lots, withdrawal({ ...fee, ...sent }), sale], 50_000);
    const giftSeparate = qaLedger([...lots, withdrawal(sent), sale, later], 50_000);
    expect(gains(giftSeparate.lots)).toEqual(gains(gift.lots));
    expect(outflows(giftSeparate, 50_000)).toEqual(outflows(gift, 50_000));
  });

  it("runs a date-only buy's BTC fee with the buy, before the day's timed sale (F3)", () => {
    const { years } = qaLedger([
      trade('old', 'buy', '2023-01-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 100 }),
      trade('b', 'buy', '2024-06-01', {
        sats: 2_000_000,
        fiatAmount: 1000,
        feeAmount: 1_000_000,
        feeCurrency: 'BTC',
      }),
      trade('s', 'sell', '2024-06-01T12:00:00Z', {
        sats: 1_000_000,
        fiatAmount: 1500,
        accountId: 'B',
      }),
    ]);
    expect(yearOf(years, 2024)).toMatchObject({ within: 750, over: 400 });
  });

  it('ties a fee to the same trade in FIFO and the KPIs, and not across references (F4)', () => {
    const at = '2024-03-01T10:00:00Z';
    const { workspace, rows, lots } = qaLedger([
      tu(1, 'buy', '2024-01-01T10:00:00Z', { sats: 10_000_000, fiatAmount: 1000 }),
      tu(9, 'sell', at, { sats: 1_000_000, fiatAmount: 500 }),
      tu(5, 'buy', at, { sats: 1_000_000, fiatAmount: 500 }),
      tu(7, 'fee', at, { feeAmount: 30, feeCurrency: 'EUR' }),
    ]);
    const ordered = fifoInputRows(workspace, rows);
    // The sale is first in the records: FIFO deducts the fee from its proceeds.
    expect([...linkedFeeBookings(ordered)]).toEqual([[U(7), U(9)]]);
    expect(lots.disposals.map((d) => d.proceeds)).toEqual([470]);
    const kpis = ledgerKpis(rows, ordered);
    expect(kpis.averageSellPriceAfterFees).toBe(47_000);
    expect(kpis.averageBuyPriceWithFees).toBeCloseTo(1_500 / 0.11, 6);

    const referenced = qaLedger([
      tu(1, 'buy', '2024-01-01T10:00:00Z', { sats: 10_000_000, fiatAmount: 1000 }),
      tu(9, 'sell', at, { sats: 1_000_000, fiatAmount: 500, externalRef: 'S-1' }),
      tu(7, 'fee', at, { feeAmount: 30, feeCurrency: 'EUR', externalRef: 'OTHER-2' }),
    ]);
    expect([...linkedFeeBookings(referenced.rows)]).toEqual([]);
    expect(referenced.lots.disposals.map((d) => d.proceeds)).toEqual([500]);
    expect(referenced.lots.notes).toContainEqual(
      expect.objectContaining({ kind: 'unlinked-fee', id: U(7) }),
    );
  });

  it('allocates sale proceeds to slices in whole cents (F5)', () => {
    const { years } = qaLedger([
      trade('old', 'buy', '2022-01-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 10 }),
      trade('young', 'buy', '2024-01-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 24.22 }),
      trade('s', 'sell', '2024-06-01T10:00:00Z', { sats: 2_000_000, fiatAmount: 2048.43 }),
    ]);
    const year = yearOf(years, 2024);
    expect(year.slices.map((s) => [s.acquisition, s.proceeds, s.gain])).toEqual([
      ['old', 1024.22, 1014.22],
      ['young', 1024.21, 999.99],
    ]);
    expect(section23Result(year, 0)).toMatchObject({ total: 999.99, taxable: 0 });
  });

  it("values a trade's BTC fee the same whether booked once or split (F6)", () => {
    const lot = trade('b', 'buy', '2024-01-01T10:00:00Z', { sats: 10_000_000, fiatAmount: 5000 });
    const sale = (fields = {}) =>
      trade('s', 'sell', '2024-06-01T10:00:00Z', {
        sats: 1_000_000,
        fiatAmount: 1000,
        externalRef: 'X',
        ...fields,
      });
    const leg = (id: string) =>
      trade(id, 'fee', '2024-06-01T10:00:00Z', {
        feeAmount: 10,
        feeCurrency: 'BTC',
        externalRef: 'X',
      });
    const one = qaLedger([lot, sale({ feeAmount: 20, feeCurrency: 'BTC' })], 50_000);
    const two = qaLedger([lot, sale(), leg('f1'), leg('f2')], 50_000);
    const feeProceeds = (result: typeof one) =>
      result.lots.disposals
        .filter((d) => d.movement === 'btc-fee')
        .reduce((sum, d) => sum + eurCents(d.proceeds!), 0);
    expect(feeProceeds(two)).toBe(feeProceeds(one));
    expect(yearOf(two.years, 2024).within).toBe(yearOf(one.years, 2024).within);
    expect(yearOf(one.years, 2024).within).toBe(499.99);
  });

  it('asks again for a credit basis when a fee booking changes its gross receipt (F8)', () => {
    const credit = tu(1, 'affiliate-credit', '2024-01-01T10:00:00Z', { sats: 1_000_000 });
    const { workspace, rows } = qaLedger([credit], 50_000);
    const [question] = eurValueQuestions(rows, () => 50_000);
    expect(question).toMatchObject({ sats: 1_000_000, proposed: 500 });
    const answered = answerEurValues(workspace, [
      { tradeId: U(1), eur: question.proposed!, source: 'market-price', sats: question.sats },
    ]);
    expect(answered.trades!.entries[0]).toMatchObject({
      creditBasisEur: 500,
      creditBasisSats: 1_000_000,
    });
    const fee = tu(2, 'fee', '2024-01-01T10:00:00Z', { feeAmount: 100_000, feeCurrency: 'BTC' });
    const after = qaLedger([...answered.trades!.entries, fee] as never, 50_000);
    const reopened = eurValueQuestions(after.rows, () => 50_000);
    expect(reopened).toMatchObject([{ id: U(1), sats: 1_100_000, proposed: 550 }]);
    expect(after.lots.marketPriced).toEqual([U(1)]);
    expect(after.pool).toEqual({ sats: 1_000_000, cost: 500 });
    // Answered again for the new gross, the answer counts.
    const again = answerEurValues(
      { ...answered, trades: { ...answered.trades!, entries: [...answered.trades!.entries, fee] } },
      [{ tradeId: U(1), eur: 550, source: 'market-price', sats: 1_100_000 }],
    );
    expect(eurValueQuestions(qaLedger(again.trades!.entries as never, 50_000).rows)).toEqual([]);
  });

  it('accepts cost 0 only for the booking and quantity answered (F9)', () => {
    const trades = [
      tu(1, 'buy', '2024-01-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 100 }),
      tu(2, 'sell', '2024-06-01T10:00:00Z', {
        sats: 2_000_000,
        fiatAmount: 1000,
        externalRef: 'S1',
      }),
      tu(3, 'fee', '2024-06-01T10:00:05Z', {
        feeAmount: 2_000_000,
        feeCurrency: 'BTC',
        externalRef: 'S1',
      }),
    ];
    const status = (entries: readonly Trade[]) => {
      const { lots, rows, years } = qaLedger(entries as never, 50_000);
      const uncovered = uncoveredSales(lots.notes, rows);
      const accepted = new Set(uncovered.flatMap((sale) => (sale.acknowledged ? [sale.id] : [])));
      return { uncovered, status: fifoYearStatus(yearOf(years, 2024), new Set(), accepted) };
    };
    const { workspace } = qaLedger(trades);
    const before = status(workspace.trades!.entries);
    expect(before.uncovered.map((sale) => [sale.id, sale.sats])).toEqual([
      [U(2), 1_000_000],
      [U(3), 2_000_000],
    ]);
    // Accepting the sale does not accept its fee booking's own shortfall.
    const accepted = acknowledgeUncoveredSale(workspace, U(2), 1_000_000);
    expect(status(accepted.trades!.entries).status).toMatchObject({
      provisional: true,
      acceptedZeroCostSats: 1_000_000,
      awaitingZeroCostSats: 2_000_000,
    });
    // A larger shortfall than the one accepted is a new question.
    const grown = saveTrade(accepted, {
      ...accepted.trades!.entries.find((entry) => entry.id === U(2))!,
      sats: 2_500_000,
    });
    expect(status(grown.trades!.entries).status).toMatchObject({
      acceptedZeroCostSats: 0,
      awaitingZeroCostSats: 3_500_000,
    });
  });

  it('marks a year incomplete while bookings are left out, an undated network fee too (F10)', () => {
    const { lots, years } = qaLedger([
      trade('b', 'buy', '2024-01-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 400 }),
      trade('s', 'sell', '2024-06-01T10:00:00Z', { sats: 500_000, fiatAmount: 1000 }),
      {
        ...trade('w', 'withdrawal', '', { sats: 100_000 }),
        occurredAt: undefined,
        feeAmount: 300_000,
        feeCurrency: 'BTC',
      },
    ]);
    expect(lots.review).toEqual([{ id: 'w', reason: 'Date missing' }]);
    const year = yearOf(years, 2024);
    // Only the undated fee makes the year incomplete: every sat sold has a gain.
    expect(year.unresolvedSats).toBe(0);
    expect(fifoYearStatus(year, new Set(lots.marketPriced), new Set())).toMatchObject({
      incomplete: true,
    });
    const status = exportFifoYear(year, 0, new Set(lots.marketPriced))
      .split('\r\n')
      .find((line) => line.includes(',Status,'))!;
    expect(status).toMatch(/,Incomplete; 1 bookings left out/);
  });

  it('marks a year incomplete while sats sold have no gain (F20)', () => {
    // No EUR value for the buy and no price source: the sale's sats have no gain.
    const { lots, years } = qaLedger([
      trade('b', 'buy', '2024-01-01T10:00:00Z', { sats: 1_000_000 }),
      trade('s', 'sell', '2024-06-01T10:00:00Z', { sats: 500_000, fiatAmount: 1000 }),
    ]);
    const year = yearOf(years, 2024);
    expect(lots.review).toEqual([]);
    expect(year.unresolvedSats).toBe(500_000);
    expect(fifoYearStatus(year, new Set(lots.marketPriced), new Set())).toMatchObject({
      incomplete: true,
    });
    const status = exportFifoYear(year, 0, new Set(lots.marketPriced))
      .split('\r\n')
      .find((line) => line.includes(',Status,'))!;
    expect(status).toMatch(/,Incomplete; 500000 sats without a gain/);
  });

  it('names the movement and the trade of a BTC fee, which follows its trade (F15, F18)', () => {
    const { workspace, rows, lots, years } = qaLedger(
      [
        trade('b', 'buy', '2024-01-01T10:00:00Z', { sats: 10_000_000, fiatAmount: 1000 }),
        trade('s', 'sell', '2024-06-01T10:00:00Z', {
          sats: 1_000_000,
          feeAmount: 100_000,
          feeCurrency: 'BTC',
        }),
      ],
      50_000,
    );
    const marketPriced = new Set(lots.marketPriced);
    const lines = exportFifoYear(yearOf(years, 2024), 0, marketPriced).split('\r\n');
    const columns = lines[0].split(',');
    const cell = (line: string, name: string) => line.split(',')[columns.indexOf(name)];
    const fee = lines.find((line) => line.startsWith('2024,s:fee,'))!;
    expect(cell(fee, 'movement')).toBe('btc-fee');
    expect(cell(fee, 'fee_of')).toBe('s');
    expect(cell(fee, 'review')).toBe(
      cell(
        lines.find((l) => l.startsWith('2024,s,'))!,
        'review',
      ),
    );
    expect(
      cell(
        lines.find((l) => l.startsWith('2024,s,'))!,
        'movement',
      ),
    ).toBe('sell');

    const steps = exportFifoSteps(ledgerFifoSteps(workspace, rows, () => 50_000)).split('\r\n');
    const stepColumns = steps[0].split(',');
    const feeStep = steps.find((line) => line.split(',')[3] === 'btc-fee')!.split(',');
    expect(feeStep[stepColumns.indexOf('fee_of')]).toBe('s');
    expect(feeStep[stepColumns.indexOf('disposal_cost_source')]).toBe('market-price-unconfirmed');
  });

  it('notes a fiat fee on a BTC credit instead of dropping it silently (F19)', () => {
    const credit = trade('c', 'affiliate-credit', '2024-01-01T10:00:00Z', {
      sats: 1_000_000,
      externalRef: 'C1',
    });
    const fee = trade('f', 'fee', '2024-01-01T10:00:00Z', {
      feeAmount: 7,
      feeCurrency: 'EUR',
      externalRef: 'C1',
    });
    const { lots, pool } = qaLedger([credit, fee], 50_000);
    expect(pool).toEqual({ sats: 1_000_000, cost: 500 });
    expect(lots.notes).toContainEqual({
      kind: 'credit-fee',
      id: 'f',
      at: '2024-01-01T10:00:00Z',
      fiat: { amount: 7, currency: 'EUR' },
    });
  });

  it("lists a network fee's sats no lot was left for in the steps CSV (F20)", () => {
    const { workspace, rows } = qaLedger([
      trade('b', 'buy', '2024-01-01T10:00:00Z', { sats: 600, fiatAmount: 1 }),
      trade('w', 'withdrawal', '2024-02-01T10:00:00Z', {
        sats: 100,
        feeAmount: 1000,
        feeCurrency: 'BTC',
      }),
    ]);
    const steps = exportFifoSteps(ledgerFifoSteps(workspace, rows)).split('\r\n');
    const columns = steps[0].split(',');
    const network = steps
      .filter((line) => line.split(',')[3] === 'network-fee')
      .map((line) => line.split(',')[columns.indexOf('lot_sats')]);
    expect(network).toEqual(['600', '400']);
  });
});

describe('only imported trades and covering purchases count for tax (owner decision F7)', () => {
  const bought = trade('bought', 'buy', '2024-01-10T10:00:00Z', {
    sats: 10_000_000,
    fiatAmount: 400,
  });
  const sale = (fields: Record<string, unknown> = {}) =>
    trade('sold', 'sell', '2024-06-01T10:00:00Z', {
      sats: 10_000_000,
      fiatAmount: 1500,
      ...fields,
    });

  it('leaves a sale entered by hand out of §23 and lists it in a note', () => {
    const imported = qaLedger([bought, sale()]);
    expect(section23Result(imported.years[0], 0)).toMatchObject({ total: 1100, taxable: 1100 });
    // The same sale without an importer source: entered by hand.
    const entered = qaLedger([bought, sale({ source: undefined })]);
    expect(entered.lots.disposals).toEqual([]);
    expect(entered.lots.open).toMatchObject([{ lotId: 'bought', sats: 10_000_000, cost: 400 }]);
    expect(entered.lots.notes).toEqual([
      { kind: 'entered-by-hand', id: 'sold', at: '2024-06-01T10:00:00Z', sats: 10_000_000 },
    ]);
    // It stays in the ledger and asks no tax question.
    expect(entered.rows.map((row) => row.id)).toContain('sold');
    expect(eurValueQuestions(entered.rows)).toEqual([]);
    const [year] = germanFifoYears(
      entered.lots.disposals,
      entered.lots.review,
      entered.rows.flatMap((row) => (row.occurredAt ? [row.occurredAt] : [])),
    );
    expect(section23Result(year, 0)).toMatchObject({ total: 0, taxable: 0 });
  });

  it('leaves out a buy, a credit and a sale given trade details on a transaction', () => {
    const txid = 'cd'.repeat(32);
    let workspace = saveTrade(createWorkspace('Hand-entered trades', 'testnet4'), {
      id: '50000000-0000-4000-8000-000000000601',
      kind: 'buy',
      occurredAt: '2024-01-01T10:00:00Z',
      sats: 1_000_000,
      fiatAmount: 100,
    });
    workspace = saveTrade(workspace, {
      id: '50000000-0000-4000-8000-000000000602',
      kind: 'affiliate-credit',
      occurredAt: '2024-01-02T10:00:00Z',
      sats: 1000,
    });
    // Trade details entered in Provenance: the kind follows the transaction's direction.
    workspace = saveTrade(workspace, {
      id: '50000000-0000-4000-8000-000000000603',
      kind: 'sell',
      txid,
      occurredAt: '2024-02-01T10:00:00Z',
      sats: 500_000,
    });
    workspace = setTransactionFiat(workspace, txid, { amount: 900 });
    const { rows } = buildTradeLedger(workspace, undefined);
    const lots = computeLedgerLots(workspace, rows, [], undefined, 'fifo');
    expect(lots.disposals).toEqual([]);
    expect(lots.open).toEqual([]);
    expect(lots.notes.map((note) => note.kind)).toEqual([
      'entered-by-hand',
      'entered-by-hand',
      'entered-by-hand',
    ]);
  });

  it('counts a purchase entered to answer a "sold more than bought" question', () => {
    const saleId = '50000000-0000-4000-8000-000000000611';
    const coveringId = '50000000-0000-4000-8000-000000000612';
    let workspace = saveTrade(createWorkspace('Covering purchase', 'testnet4'), {
      id: saleId,
      kind: 'sell',
      source: 'csv',
      occurredAt: '2024-06-01T10:00:00Z',
      sats: 10_000_000,
      fiatAmount: 1500,
    });
    workspace = enterCoveringPurchase(workspace, {
      id: coveringId,
      saleId,
      saleAt: '2024-06-01T10:00:00Z',
      occurredAt: '2023-01-01',
      sats: 10_000_000,
      eur: 400,
    });
    const { rows } = buildTradeLedger(workspace, undefined);
    const lots = computeLedgerLots(workspace, rows, [], undefined, 'fifo');
    expect(lots.notes).toEqual([]);
    expect(lots.disposals).toMatchObject([
      {
        eventId: saleId,
        cost: 400,
        gain: 1100,
        slices: [{ lotId: coveringId, heldOverOneYear: true }],
      },
    ]);
  });

  it('keeps a withdrawal sent to someone else, entered by hand, as a disposal', () => {
    const { lots } = qaLedger(
      [
        bought,
        trade('gift', 'withdrawal', '2024-03-01T10:00:00Z', {
          sats: 1_000_000,
          sentToSomeoneElse: true,
          source: undefined,
        }),
      ],
      6000,
    );
    expect(lots.disposals).toMatchObject([{ eventId: 'gift', movement: 'sent', proceeds: 60 }]);
  });
});

describe("a BTC fee at its trade's own rate (owner decision A1)", () => {
  it('values the fee at the trade price although a market price is loaded', () => {
    const { lots } = qaLedger(
      [
        trade('b', 'buy', '2024-01-10T10:00:00Z', {
          sats: 100_000_000,
          fiatAmount: 40_000,
          feeAmount: 1000,
          feeCurrency: 'BTC',
        }),
        trade('s', 'sell', '2024-02-10T10:00:00Z', {
          sats: 50_000_000,
          fiatAmount: 25_000,
          feeAmount: 2000,
          feeCurrency: 'BTC',
        }),
      ],
      60_000,
    );
    // At €40,000 and €50,000 per BTC, not at the €60,000 market price.
    const fees = lots.disposals.filter((disposal) => disposal.feeOf);
    expect(fees.map((fee) => [fee.eventId, fee.proceeds])).toEqual([
      ['b:fee', 0.4],
      ['s:fee', 1],
    ]);
    expect(lots.disposals.find((d) => d.eventId === 's')?.proceeds).toBe(24_999);
  });

  it('keeps the market price for the fee of a trade without a EUR value', () => {
    const { lots } = qaLedger(
      [
        trade('b', 'buy', '2024-01-10T10:00:00Z', {
          sats: 100_000_000,
          feeAmount: 1000,
          feeCurrency: 'BTC',
        }),
      ],
      60_000,
    );
    expect(lots.disposals).toMatchObject([{ eventId: 'b:fee', proceeds: 0.6 }]);
    expect(lots.marketPriced).toEqual(['b']);
  });
});

describe('verified tax-engine fixes, round 3', () => {
  const T = '2024-03-01T10:00:00Z';
  const U = (n: number) => '50000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const ACC = '70000000-0000-4000-8000-000000000001';
  const tu = (n: number, kind: Trade['kind'], occurredAt: string | undefined, fields = {}) => ({
    id: U(n),
    kind,
    occurredAt,
    accountId: ACC,
    source: 'csv',
    ...fields,
  });
  const yearOf = (years: ReturnType<typeof germanFifoYears>, year: number) =>
    years.find((y) => y.year === year)!;
  const results = (lots: { disposals: readonly ReadonlyLotDisposal[] }) =>
    lots.disposals.map((d) => [d.eventId, d.proceeds, d.cost, d.gain]);
  const slices = (years: ReturnType<typeof germanFifoYears>, year: number) =>
    yearOf(years, year).slices.map((s) => [s.sale, s.acquisition, s.sats, s.proceeds, s.period]);

  it('keeps a fee with the trade entered by hand it belongs to, out of the pool (1)', () => {
    const buy = trade('b', 'buy', T, { sats: 1_000_000, fiatAmount: 400 });
    const sale = trade('s', 'sell', '2024-06-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 1450 });
    // Tied to the sale entered by hand by reference, or by account and time where that sale
    // is the first trade at that time.
    const byReference = qaLedger([
      buy,
      trade('ms', 'sell', T, { sats: 10_000, fiatAmount: 5, source: 'manual', externalRef: 'R' }),
      trade('f', 'fee', T, {
        feeAmount: 100,
        feeCurrency: 'EUR',
        source: 'manual',
        externalRef: 'R',
      }),
      sale,
    ]);
    const byTime = qaLedger([
      trade('ms', 'sell', T, { sats: 10_000, fiatAmount: 5, source: 'manual' }),
      buy,
      trade('f', 'fee', T, { feeAmount: 100, feeCurrency: 'EUR' }),
      sale,
    ]);
    for (const { lots, years } of [byReference, byTime]) {
      // The €100 fee does not move to the imported €400 buy.
      expect(results(lots)).toEqual([['s', 1450, 400, 1050]]);
      expect(section23Result(yearOf(years, 2024), 0)).toMatchObject({
        total: 1050,
        taxable: 1050,
      });
      expect(lots.notes).toContainEqual(
        expect.objectContaining({
          kind: 'entered-by-hand-fee',
          id: 'f',
          fiat: { amount: 100, currency: 'EUR' },
        }),
      );
    }
    // A BTC fee of a sale entered by hand is no part of an imported credit at that time either.
    const credit = qaLedger(
      [
        trade('ms', 'sell', T, { sats: 10_000, fiatAmount: 5, source: undefined }),
        trade('c', 'affiliate-credit', T, { sats: 1_000_000 }),
        trade('f', 'fee', T, { feeAmount: 100_000, feeCurrency: 'BTC' }),
      ],
      50_000,
    );
    expect(
      eurValueQuestions(fifoInputRows(credit.workspace, credit.rows), () => 50_000),
    ).toMatchObject([{ id: 'c', sats: 1_000_000, proposed: 500 }]);
    expect(credit.pool).toEqual({ sats: 1_000_000, cost: 500 });
  });

  it('deducts a half-cent BTC fee in whole cents, so €999.99 stays below the Freigrenze (2)', () => {
    const { lots, years } = qaLedger([
      trade('b', 'buy', '2024-01-01T10:00:00Z', { sats: 3_000_010, fiatAmount: 500.01 }),
      trade('s', 'sell', '2024-06-01T10:00:00Z', {
        sats: 3_000_000,
        fiatAmount: 1500,
        feeAmount: 10,
        feeCurrency: 'BTC',
      }),
    ]);
    // 10 sats at €50,000 per BTC are €0.005: one cent, deducted from the proceeds and given to
    // the fee's disposal.
    expect(results(lots)).toEqual([
      ['s', 1499.99, 500.01, 999.98],
      ['s:fee', 0.01, 0, 0.01],
    ]);
    expect(section23Result(yearOf(years, 2024), 0)).toMatchObject({ total: 999.99, taxable: 0 });
  });

  it('splits a BTC fee by holding period the same, booked once or in two parts (3)', () => {
    const lotsOf = [
      trade('o', 'buy', '2022-01-01T10:00:00Z', { sats: 1_000_006, fiatAmount: 100 }),
      trade('y', 'buy', '2024-01-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 100 }),
    ];
    const at = '2024-06-01T10:00:00Z';
    // €500 for 0.01 BTC: 20 sats of fee are one cent; 6 old and 14 young sats pay it.
    const once = qaLedger([
      ...lotsOf,
      trade('s', 'sell', at, {
        sats: 1_000_000,
        fiatAmount: 500,
        feeAmount: 20,
        feeCurrency: 'BTC',
        externalRef: 'X',
      }),
    ]);
    const split = qaLedger([
      ...lotsOf,
      trade('s', 'sell', at, { sats: 1_000_000, fiatAmount: 500, externalRef: 'X' }),
      trade('f1', 'fee', at, { feeAmount: 10, feeCurrency: 'BTC', externalRef: 'X' }),
      trade('f2', 'fee', at, { feeAmount: 10, feeCurrency: 'BTC', externalRef: 'X' }),
    ]);
    expect(slices(once.years, 2024)).toEqual([
      ['s', 'o', 1_000_000, 499.99, 'Over one year'],
      ['s:fee', 'o', 6, 0, 'Over one year'],
      ['s:fee', 'y', 14, 0.01, 'Within one year'],
    ]);
    for (const { years } of [once, split])
      expect(yearOf(years, 2024)).toMatchObject({ within: 0.01, over: 399.99 });
  });

  it('allocates a sale over lots in exact integer cents (4)', () => {
    // 352,941,178 of 500,000,003 sats of €250,000.01: 17,647,059.4999999990 cents, not .5.
    const { years } = qaLedger([
      trade('o', 'buy', '2022-01-01T10:00:00Z', { sats: 352_941_178, fiatAmount: 1 }),
      trade('y', 'buy', '2024-01-01T10:00:00Z', { sats: 147_058_825, fiatAmount: 72_529.42 }),
      trade('s', 'sell', '2024-06-01T10:00:00Z', { sats: 500_000_003, fiatAmount: 250_000.01 }),
    ]);
    expect(slices(years, 2024)).toEqual([
      ['s', 'o', 352_941_178, 176_470.59, 'Over one year'],
      ['s', 'y', 147_058_825, 73_529.42, 'Within one year'],
    ]);
    expect(section23Result(yearOf(years, 2024), 0)).toMatchObject({ total: 1000, taxable: 1000 });
  });

  it('asks again for a basis saved without its gross once a fee booking is tied to it (8)', () => {
    const credit = tu(1, 'affiliate-credit', T, {
      sats: 1_000_000,
      creditBasisEur: 500,
      fiatAmountSource: 'entered',
      externalRef: 'C',
    });
    const fee = tu(2, 'fee', T, { feeAmount: 100_000, feeCurrency: 'BTC', externalRef: 'C' });
    expect(eurValueQuestions(qaLedger([credit], 50_000).rows, () => 50_000)).toEqual([]);
    const tied = qaLedger([credit, fee], 50_000);
    expect(eurValueQuestions(tied.rows, () => 50_000)).toMatchObject([
      { id: U(1), sats: 1_100_000, proposed: 550 },
    ]);
    expect(tied.lots.marketPriced).toEqual([U(1)]);
    // A basis typed in the editor stores the gross it covers; a fee booking tied later asks again.
    let workspace = qaLedger([{ ...credit, creditBasisEur: undefined }]).workspace;
    workspace = saveTrade(workspace, {
      ...(credit as unknown as Trade),
      creditBasisSats: currentCreditGross(workspace, undefined, U(1)),
    });
    expect(workspace.trades!.entries[0]).toMatchObject({
      creditBasisEur: 500,
      creditBasisSats: 1_000_000,
    });
    const later = qaLedger([...workspace.trades!.entries, fee] as never, 50_000);
    expect(eurValueQuestions(later.rows, () => 50_000)).toMatchObject([
      { id: U(1), sats: 1_100_000 },
    ]);
  });

  it("values an unanswered credit's BTC fee at the credit's market rate (9)", () => {
    const credit = tu(1, 'affiliate-credit', T, {
      sats: 1_000_000,
      fiatAmount: 1000,
      fiatCurrency: 'EUR',
      feeAmount: 100_000,
      feeCurrency: 'BTC',
    });
    const before = qaLedger([credit], 50_000);
    expect(eurValueQuestions(before.rows, () => 50_000)).toMatchObject([
      { sats: 1_100_000, proposed: 550 },
    ]);
    const confirmed = qaLedger(
      [
        {
          ...credit,
          creditBasisEur: 550,
          creditBasisSats: 1_100_000,
          fiatAmountSource: 'market-price',
        },
      ],
      50_000,
    );
    // The €550 lot: the fee leaves at €50, its cost, before and after confirming.
    for (const { lots, pool } of [before, confirmed]) {
      expect(results(lots)).toEqual([[U(1) + ':fee', 50, 50, 0]]);
      expect(pool).toEqual({ sats: 1_000_000, cost: 500 });
    }
  });

  it('keeps every recorded trade in the overview scope and only imported ones for tax (10)', () => {
    const trades = [
      trade('b', 'buy', '2024-01-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 400 }),
      trade('s', 'sell', '2024-06-01T10:00:00Z', {
        sats: 1_000_000,
        fiatAmount: 1500,
        source: undefined,
      }),
    ];
    const { workspace, rows, lots } = qaLedger(trades);
    expect(lots.disposals).toEqual([]);
    const all = computeLedgerLots(workspace, rows, [], undefined, 'fifo', undefined, {
      scope: 'all',
    });
    expect(results(all)).toEqual([['s', 1500, 400, 1100]]);
    expect(all.notes).toEqual([]);
  });

  it("takes a dated gift's network fee out of the pool without its BTC amount, either way (11)", () => {
    const old = trade('old', 'buy', '2022-01-01T10:00:00Z', { sats: 1_000_000, fiatAmount: 100 });
    const inline = qaLedger([
      old,
      trade('w', 'withdrawal', T, {
        sentToSomeoneElse: true,
        feeAmount: 1_000,
        feeCurrency: 'BTC',
      }),
    ]);
    const separate = qaLedger([
      old,
      trade('w', 'withdrawal', T, { sentToSomeoneElse: true, externalRef: 'W2' }),
      trade('wf', 'fee', T, { feeAmount: 1_000, feeCurrency: 'BTC', externalRef: 'W2' }),
    ]);
    for (const { lots, pool } of [inline, separate]) {
      expect(lots.fees).toMatchObject([{ at: T, sats: 1_000, cost: 0.1 }]);
      expect(pool).toEqual({ sats: 999_000, cost: 99.9 });
      expect(lots.review).toEqual([{ id: 'w', at: T, reason: 'BTC amount missing' }]);
    }
  });

  it('reads a BTC fee tied to a credit the same in the pool, holdings and moving average (12)', () => {
    const credits = {
      inline: [
        tu(1, 'affiliate-credit', T, {
          sats: 1_000_000,
          feeAmount: 100_000,
          feeCurrency: 'BTC',
          creditBasisEur: 10,
        }),
      ],
      linked: [
        tu(1, 'affiliate-credit', T, { sats: 1_000_000, externalRef: 'C', creditBasisEur: 10 }),
        tu(2, 'fee', T, { feeAmount: 100_000, feeCurrency: 'BTC', externalRef: 'C' }),
      ],
    };
    for (const entries of Object.values(credits)) {
      const { workspace, rows, pool } = qaLedger(entries, 50_000);
      const [box] = blackBoxes(workspace, rows, undefined).filter((b) => b.account);
      const average = computeLedgerLots(workspace, rows, [], undefined, 'moving-average');
      expect(pool.sats).toBe(1_000_000);
      expect(box.balanceSats).toBe(1_000_000);
      expect(average.open.reduce((sum, lot) => sum + lot.sats, 0)).toBe(1_000_000);
    }
  });

  it('drops a confirmed source from the year CSV while the booking is market priced again (14)', () => {
    let workspace = qaLedger([
      tu(1, 'affiliate-credit', '2024-01-01T10:00:00Z', { sats: 1_000_000 }),
    ]).workspace;
    const [question] = eurValueQuestions(
      buildTradeLedger(workspace, undefined, () => 50_000).rows,
      () => 50_000,
    );
    workspace = answerEurValues(workspace, [
      { tradeId: U(1), eur: question.proposed!, sats: question.sats, source: 'market-price' },
    ]);
    // A fee booking tied to the credit since: the answer no longer covers the gross receipt.
    const entries = [
      ...workspace.trades!.entries,
      tu(2, 'fee', '2024-01-01T10:00:00Z', { feeAmount: 100_000, feeCurrency: 'BTC' }),
      tu(3, 'sell', '2024-02-01T10:00:00Z', { sats: 1_100_000, fiatAmount: 1000 }),
    ];
    const { rows, lots, years } = qaLedger(entries as never, 50_000);
    expect(lots.marketPriced).toEqual([U(1)]);
    const sources = new Map(
      rows.flatMap((row) =>
        row.trade.fiatAmountSource ? [[row.id, row.trade.fiatAmountSource] as const] : [],
      ),
    );
    const csvText = exportFifoYear(yearOf(years, 2024), 0, new Set(lots.marketPriced), sources);
    expect(csvText).toContain('Market price used');
    expect(csvText).not.toContain('market price confirmed');
  });

  it('runs a same-day covering purchase before the trade whose fee it covers (15)', () => {
    let workspace = qaLedger([
      tu(1, 'buy', '2024-06-01', {
        sats: 1_000,
        fiatAmount: 1,
        feeAmount: 2_000,
        feeCurrency: 'BTC',
      }),
    ]).workspace;
    workspace = enterCoveringPurchase(workspace, {
      id: U(9),
      saleId: U(1),
      saleAt: '2024-06-01',
      occurredAt: '2024-06-01',
      sats: 1_000,
      eur: 1,
    });
    const { lots, pool } = qaLedger(workspace.trades!.entries as never);
    expect(lots.notes.filter((note) => note.kind === 'uncovered-sale')).toEqual([]);
    expect(lots.disposals).toMatchObject([
      {
        eventId: U(1) + ':fee',
        slices: [
          { lotId: U(9), sats: 1_000 },
          { lotId: U(1), sats: 1_000 },
        ],
      },
    ]);
    expect(pool.sats).toBe(0);
  });

  it('leaves out trade details entered by hand on a transaction, its direction known or not (19)', () => {
    const txid = 'ab'.repeat(32);
    const details = (kind: LedgerRow['kind']) => {
      const entered = row('t', kind, '2024-02-01T10:00:00Z', 500_000, { fiatAmount: 900 });
      return { ...entered, trade: { id: 't', txid } as Trade };
    };
    const bought = buy('b', '2024-01-01T10:00:00Z', 1_000_000, 100);
    // With provenance the transaction's direction gives the kind; without it the kind is unknown.
    for (const kind of ['sell', undefined] as const) {
      const result = computePooledFifo([bought, details(kind)]);
      expect(result.disposals).toEqual([]);
      expect(result.notes).toEqual([
        { kind: 'entered-by-hand', id: 't', at: '2024-02-01T10:00:00Z', sats: 500_000 },
      ]);
    }
  });

  it('counts both the BTC amount and the fiat fee of a fee booking (X1)', () => {
    const { lots, pool, rows } = qaLedger([
      trade('b', 'buy', '2024-01-01T10:00:00Z', {
        sats: 1_000_000,
        fiatAmount: 400,
        externalRef: 'B',
      }),
      trade('f', 'fee', '2024-01-01T10:00:00Z', {
        sats: 100_000,
        feeAmount: 40,
        feeCurrency: 'EUR',
        externalRef: 'B',
      }),
    ]);
    expect(rows.find((r) => r.id === 'f')?.feeSats).toBe(100_000);
    // Cost €400 + €40 EUR fee + €40 for 100,000 sats at the buy's rate; the fee's sats leave.
    expect(results(lots)).toEqual([['f:fee', 40, 48, -8]]);
    expect(pool).toEqual({ sats: 900_000, cost: 432 });
  });
});
