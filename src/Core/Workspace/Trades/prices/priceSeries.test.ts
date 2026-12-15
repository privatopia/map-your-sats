import { describe, expect, it } from 'vitest';
import {
  compactHourly,
  dayAveragePrice,
  parseMempoolPrices,
  parsePriceFile,
  priceAt,
  resolvePrice,
  type PricePoint,
} from './priceSeries';

const day = (iso: string) => Date.parse(iso) / 1000;

// Synthetic body in the shape of mempool's /api/v1/historical-price, newest first.
const MEMPOOL = {
  prices: [
    { time: day('2024-03-02T11:00:00Z'), EUR: 57_000.5, USD: 62_000 },
    { time: day('2024-03-02T08:00:00Z'), EUR: 56_000, USD: 61_000 },
    { time: day('2024-03-01T23:00:00Z'), EUR: 55_000, USD: 60_000 },
    { time: day('2024-02-29T23:00:00Z'), EUR: -1, USD: 59_000 },
    { time: day('2021-01-04T00:00:00Z'), EUR: 25_000, USD: 30_000 },
    { time: day('2020-12-28T00:00:00Z'), EUR: 22_000, USD: 27_000 },
  ],
  exchangeRates: { USDEUR: 0.92 },
};

describe('parseMempoolPrices', () => {
  it('keeps every hourly price in ascending order and drops missing prices', () => {
    expect(parseMempoolPrices(MEMPOOL, 'EUR')).toEqual([
      [day('2020-12-28T00:00:00Z'), 2_200_000],
      [day('2021-01-04T00:00:00Z'), 2_500_000],
      [day('2024-03-01T23:00:00Z'), 5_500_000],
      [day('2024-03-02T08:00:00Z'), 5_600_000],
      [day('2024-03-02T11:00:00Z'), 5_700_050],
    ]);
  });

  it('rejects a body without the requested currency', () => {
    expect(() => parseMempoolPrices({ prices: [] }, 'CHF')).toThrow('no CHF prices');
    expect(() => parseMempoolPrices({}, 'EUR')).toThrow();
  });
});

describe('priceAt', () => {
  const series = { points: parseMempoolPrices(MEMPOOL, 'EUR') };

  it('interpolates between the points around the moment, with their spacing', () => {
    // Collapsing to one point per day used to answer the previous evening's 55,000.
    expect(priceAt(series, '2024-03-02T10:00:00Z')).toEqual({
      cents: 5_666_700,
      resolution: 'hourly',
    });
    expect(priceAt(series, '2024-03-02T08:00:00Z')).toEqual({
      cents: 5_600_000,
      resolution: 'hourly',
    });
    expect(priceAt(series, '2024-03-02T03:00:00Z')).toMatchObject({ resolution: 'daily' });
    // Three days into a week from 22,000 to 25,000.
    expect(priceAt(series, '2020-12-31T00:00:00Z')).toEqual({
      cents: 2_328_571,
      resolution: 'weekly',
    });
  });

  it('has no price before the first point or well after the last one', () => {
    expect(priceAt(series, '2020-01-01T00:00:00Z')).toBeUndefined();
    expect(priceAt(series, '2024-03-10T00:00:00Z')).toBeUndefined();
    expect(priceAt(undefined, '2024-03-02T00:00:00Z')).toBeUndefined();
  });

  it('lets a manual price win over the series', () => {
    expect(resolvePrice('2024-03-02T10:00:00Z', { manualCents: 6_000_000, series })).toEqual({
      source: 'manual',
      cents: 6_000_000,
    });
    expect(resolvePrice('2024-03-02T10:00:00Z', { series })).toMatchObject({
      source: 'series',
      cents: 5_666_700,
    });
  });
});

describe('parsePriceFile', () => {
  it('reads a headerless Kraken OHLCVT file using the close', () => {
    const csv = `${day('2024-01-01T00:00:00Z')},40000.0,41000.0,39000.0,40500.5,12.5,300\n${day('2024-01-02T00:00:00Z')},40500.5,42000,40000,41000,10,250\n`;
    expect(parsePriceFile(csv, 'EUR')).toEqual({
      source: 'kraken-ohlcvt',
      points: [
        [day('2024-01-01T00:00:00Z'), 4_050_050],
        [day('2024-01-02T00:00:00Z'), 4_100_000],
      ],
    });
  });

  it('reads plain date,price files with or without a header, and mempool JSON', () => {
    expect(parsePriceFile('date,eur\n2024-01-01,40000.10\n2024-01-02,41000', 'EUR').points).toEqual(
      [
        [day('2024-01-01T00:00:00Z'), 4_000_010],
        [day('2024-01-02T00:00:00Z'), 4_100_000],
      ],
    );
    expect(parsePriceFile('2024-01-01;40000,10', 'EUR').points).toEqual([
      [day('2024-01-01T00:00:00Z'), 4_000_010],
    ]);
    expect(parsePriceFile(JSON.stringify(MEMPOOL), 'USD').source).toBe('mempool-json');
    expect(() => parsePriceFile('hello,world', 'EUR')).toThrow('No prices');
  });

  it('refuses a file of another currency instead of storing it as this one', () => {
    const notEur = 'The price file is not in EUR. Only EUR prices can be imported.';
    expect(() => parsePriceFile('date,usd\n2024-01-01,43000', 'EUR')).toThrow(notEur);
    expect(() => parsePriceFile('Date;Close (CHF)\n2024-01-01;38000', 'EUR')).toThrow(notEur);
    const kraken = `${day('2024-01-01T00:00:00Z')},40000.0,41000.0,39000.0,40500.5,12.5,300\n`;
    expect(() => parsePriceFile(kraken, 'EUR', { fileName: 'XBTUSD_60.csv' })).toThrow(notEur);
    expect(parsePriceFile(kraken, 'EUR', { fileName: 'XBTEUR_60.csv' }).points).toHaveLength(1);
    expect(parsePriceFile('2024-01-01,40000', 'EUR', { fileName: 'prices.csv' }).points).toEqual([
      [day('2024-01-01T00:00:00Z'), 4_000_000],
    ]);
  });
});

describe('dayAveragePrice', () => {
  // Hourly prices rising by 1 EUR an hour from 2024-03-09T00:00Z.
  const start = day('2024-03-09T00:00:00Z');
  const hourly = {
    points: Array.from({ length: 72 }, (_, hour): PricePoint => [
      start + hour * 3_600,
      5_000_000 + hour * 100,
    ]),
  };

  it("averages the trade's civil day in Berlin, not from UTC midnight", () => {
    // 2024-03-10 in Berlin (UTC+1) runs from 23:00Z to 23:00Z: hours 23 to 46.
    expect(dayAveragePrice(hourly, '2024-03-10')).toEqual({
      cents: 5_003_450,
      resolution: 'hourly',
    });
    expect(dayAveragePrice(hourly, '2024-03-10', 'UTC')?.cents).toBe(5_003_550);
  });

  it("uses the day's noon when the points are coarser", () => {
    const daily = { points: [hourly.points[0], hourly.points[24]] };
    expect(dayAveragePrice(daily, '2024-03-10')?.resolution).toBe('daily');
  });
});

it('compactHourly drops points outside bitcoin history and invalid prices', () => {
  const points: PricePoint[] = [
    [1_000, 100],
    [day('2024-01-01T00:00:00Z'), 0],
    [day('2024-01-01T00:00:00Z'), 1.5],
    [day('2024-01-02T00:00:00Z'), 100],
  ];
  expect(compactHourly(points)).toEqual([[day('2024-01-02T00:00:00Z'), 100]]);
  // A minute file keeps the last price of each hour.
  const minute = day('2024-01-03T10:00:00Z');
  expect(
    compactHourly([
      [minute, 100],
      [minute + 60, 101],
      [minute + 3_600, 102],
    ]),
  ).toEqual([
    [minute + 60, 101],
    [minute + 3_600, 102],
  ]);
});

describe('a lone price point', () => {
  it('covers about a day, not every later date', () => {
    const series = { points: [[day('2013-01-01T00:00:00Z'), 1000]] as PricePoint[] };
    expect(priceAt(series, '2013-01-01T12:00:00Z')?.cents).toBe(1000);
    expect(priceAt(series, '2024-02-01T00:00:00Z')).toBeUndefined();
  });
});
