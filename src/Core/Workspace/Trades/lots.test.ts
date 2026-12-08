import { describe, expect, it } from 'vitest';
import { computeLots, heldOverOneYear, type LotEvent } from './lots';

const W = 'wallets';
const K = 'account:kraken';
const buy = (id: string, at: string, sats: number, cost?: number, pool = W): LotEvent => ({
  kind: 'acquire',
  id,
  at,
  pool,
  sats,
  ...(cost === undefined ? {} : { cost }),
});
const sell = (
  id: string,
  at: string,
  sats: number,
  proceeds?: number,
  pool = W,
  feeSats?: number,
): LotEvent => ({
  kind: 'dispose',
  id,
  at,
  pool,
  sats,
  ...(proceeds === undefined ? {} : { proceeds }),
  ...(feeSats === undefined ? {} : { feeSats }),
});

describe('FIFO lots', () => {
  it('sells the oldest lots first and splits a partial lot by its share of the cost', () => {
    const result = computeLots(
      [
        buy('b1', '2024-01-10', 1_000_000, 400),
        buy('b2', '2024-03-01', 2_000_000, 1000),
        sell('s1', '2024-06-01', 1_500_000, 900),
      ],
      'fifo',
    );
    const [sale] = result.disposals;
    expect(sale.slices).toEqual([
      expect.objectContaining({ lotId: 'b1', sats: 1_000_000, cost: 400, holdingDays: 143 }),
      expect.objectContaining({ lotId: 'b2', sats: 500_000, cost: 250, holdingDays: 92 }),
    ]);
    expect(sale).toMatchObject({ cost: 650, proceeds: 900, gain: 250, holdingDays: 92 });
    expect(sale.taxableSats).toBe(1_500_000);
    expect(result.open).toEqual([
      { lotId: 'b2', pool: W, acquiredAt: '2024-03-01', sats: 1_500_000, cost: 750 },
    ]);
  });

  it('flags sats sold after the first anniversary as tax-free and the rest as taxable', () => {
    const result = computeLots(
      [
        buy('old', '2023-02-01', 600_000, 120),
        buy('new', '2024-01-15', 400_000, 160),
        sell('s', '2024-02-02', 1_000_000, 500),
      ],
      'fifo',
    );
    const [sale] = result.disposals;
    expect(sale.taxFreeSats).toBe(600_000);
    expect(sale.taxableSats).toBe(400_000);
    expect(sale.slices.map((slice) => slice.heldOverOneYear)).toEqual([true, false]);
  });

  it('counts one year by the calendar: the anniversary itself is still within the year', () => {
    expect(heldOverOneYear('2024-03-10', '2025-03-10')).toBe(false);
    expect(heldOverOneYear('2024-03-10', '2025-03-11')).toBe(true);
    expect(heldOverOneYear('2024-03-10T22:00:00Z', '2025-03-11T01:00:00Z')).toBe(true);
    // A leap day's anniversary in a common year ends on the last day of February.
    expect(heldOverOneYear('2024-02-29', '2025-03-01')).toBe(true);
    expect(heldOverOneYear('2024-02-29', '2025-02-28')).toBe(false);
  });

  it('keeps an unknown cost unknown instead of treating it as zero', () => {
    const result = computeLots(
      [
        buy('gift', '2024-01-01', 500_000),
        buy('b', '2024-02-01', 500_000, 250),
        sell('s1', '2024-03-01', 700_000, 420),
      ],
      'fifo',
    );
    const [sale] = result.disposals;
    expect(sale.cost).toBeUndefined();
    expect(sale.gain).toBeUndefined();
    expect(sale.unknownBasisSats).toBe(500_000);
    // Its date is known, so the holding period still applies.
    expect(sale).toMatchObject({ taxableSats: 700_000, unknownDateSats: 0 });
    expect(sale.slices[0]).not.toHaveProperty('cost');
    expect(sale.slices[1]).toMatchObject({ lotId: 'b', sats: 200_000, cost: 100 });
  });

  it('reports a sale larger than the holdings with an unknown basis for the shortfall', () => {
    const result = computeLots(
      [buy('b', '2024-01-01', 100_000, 50), sell('s', '2024-02-01', 300_000, 180)],
      'fifo',
    );
    expect(result.disposals[0].slices.at(-1)).toEqual({ sats: 200_000 });
    expect(result.disposals[0]).toMatchObject({
      unknownBasisSats: 200_000,
      unknownDateSats: 200_000,
      taxableSats: 100_000,
    });
    expect(result.disposals[0]).not.toHaveProperty('cost');
  });

  it('keeps queues per venue account and moves lots with their dates on a withdrawal', () => {
    const result = computeLots(
      [
        buy('k1', '2024-01-05', 800_000, 320, K),
        buy('w1', '2024-02-01', 300_000, 150),
        buy('k2', '2024-03-05', 800_000, 400, K),
        {
          kind: 'transfer',
          id: 'wd',
          at: '2024-04-01',
          from: K,
          to: W,
          sats: 1_000_000,
          feeSats: 10_000,
        },
        sell('s', '2025-01-20', 1_000_000, 900),
      ],
      'fifo',
    );
    // The account's oldest lot left first and kept its January date in the wallets.
    const [sale] = result.disposals;
    expect(sale.slices.map((slice) => [slice.lotId, slice.acquiredAt, slice.sats])).toEqual([
      ['k1', '2024-01-05', 800_000],
      ['w1', '2024-02-01', 200_000],
    ]);
    expect(sale.slices[0].heldOverOneYear).toBe(true);
    expect(sale.slices[1].heldOverOneYear).toBe(false);
    // The withdrawal fee was paid from the account's next lot, without proceeds.
    expect(result.fees).toEqual([{ eventId: 'wd', sats: 10_000, cost: 5 }]);
    const account = result.open.filter((lot) => lot.pool === K);
    expect(account).toEqual([
      { lotId: 'k2', pool: K, acquiredAt: '2024-03-05', sats: 590_000, cost: 295 },
    ]);
  });

  it('consumes a bitcoin fee on a sale from the same pool after the sold sats', () => {
    const result = computeLots(
      [buy('b', '2024-01-01', 1_000_000, 500), sell('s', '2024-02-01', 400_000, 300, W, 12_000)],
      'fifo',
    );
    expect(result.disposals[0]).toMatchObject({ sats: 400_000, cost: 200, gain: 100 });
    expect(result.fees).toEqual([{ eventId: 's', sats: 12_000, cost: 6 }]);
    expect(result.open[0].sats).toBe(588_000);
  });
});

describe('moving average lots', () => {
  it('takes the average cost of the pool at the time of each sale', () => {
    const result = computeLots(
      [
        buy('b1', '2024-01-01', 1_000_000, 300),
        buy('b2', '2024-02-01', 1_000_000, 500),
        sell('s1', '2024-03-01', 1_000_000, 600),
        buy('b3', '2024-04-01', 1_000_000, 700),
        sell('s2', '2024-05-01', 1_000_000, 800),
      ],
      'moving-average',
    );
    expect(result.disposals.map((sale) => [sale.cost, sale.gain])).toEqual([
      [400, 200],
      [550, 250],
    ]);
    expect(result.disposals[0]).not.toHaveProperty('holdingDays');
    expect(result.open).toEqual([{ pool: W, sats: 1_000_000, cost: 550 }]);
  });

  it('leaves the cost unknown when part of the pool has an unknown basis', () => {
    const result = computeLots(
      [
        buy('b', '2024-01-01', 1_000_000, 400),
        buy('g', '2024-01-02', 1_000_000),
        sell('s', '2024-02-01', 500_000, 300),
      ],
      'moving-average',
    );
    expect(result.disposals[0].cost).toBeUndefined();
    expect(result.disposals[0].unknownBasisSats).toBe(250_000);
    expect(result.open).toEqual([
      { pool: W, sats: 750_000, cost: 300 },
      { pool: W, sats: 750_000 },
    ]);
  });

  it('carries the average cost across a transfer between pools', () => {
    const result = computeLots(
      [
        buy('k1', '2024-01-01', 1_000_000, 300, K),
        buy('k2', '2024-01-02', 1_000_000, 500, K),
        { kind: 'transfer', id: 't', at: '2024-01-03', from: K, to: W, sats: 1_000_000 },
        sell('s', '2024-02-01', 1_000_000, 450),
      ],
      'moving-average',
    );
    expect(result.disposals[0]).toMatchObject({ cost: 400, gain: 50 });
  });
});
