import { describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../createWorkspace';
import { validateWorkspace } from '../../workspace';
import { fetchPriceHistory, PriceHistoryError } from './priceApi';
import { withPriceSeries, workspacePriceSeries } from './priceCache';
import type { PriceSeries } from './priceSeries';

const series: PriceSeries = {
  currency: 'EUR',
  source: 'mempool',
  fetchedAt: '2026-11-02T10:00:00.000Z',
  points: [
    [1_704_067_200, 4_000_000],
    [1_704_153_600, 4_100_000],
  ],
};

describe('workspace price cache', () => {
  it('survives validation and replaces the series of the same currency', () => {
    const workspace = withPriceSeries(createWorkspace('Prices', 'mainnet'), series);
    const reopened = validateWorkspace(JSON.parse(JSON.stringify(workspace)));
    expect(workspacePriceSeries(reopened, 'EUR')).toEqual(series);
    const refreshed = withPriceSeries(reopened, { ...series, points: [[1_704_067_200, 1]] });
    expect(refreshed.view.prices?.series).toHaveLength(1);
    expect(workspacePriceSeries(refreshed, 'USD')).toBeUndefined();
  });

  it('loads older workspaces without a cache and drops a malformed or newer one', () => {
    const plain = createWorkspace('Old', 'mainnet');
    expect(validateWorkspace(JSON.parse(JSON.stringify(plain))).view.prices).toBeUndefined();
    for (const prices of [
      { version: 2, series: [] },
      { version: 1, series: [{ ...series, points: [...series.points].reverse() }] },
    ]) {
      const data = JSON.parse(JSON.stringify({ ...plain, view: { ...plain.view, prices } }));
      expect(validateWorkspace(data).view.prices).toBeUndefined();
    }
  });

  it('refuses to store a series that would not validate', () => {
    expect(() =>
      withPriceSeries(createWorkspace('Bad', 'mainnet'), { ...series, points: [] }),
    ).toThrow();
  });
});

describe('fetchPriceHistory', () => {
  const respond = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it('requests the whole series for the network and currency only', async () => {
    const fetcher = respond(200, { prices: [{ time: 1_704_067_200, EUR: 40_000 }] });
    const result = await fetchPriceHistory('mainnet', 'EUR', {
      fetch: fetcher,
      now: () => new Date('2026-11-02T10:00:00Z'),
    });
    expect(fetcher).toHaveBeenCalledWith('/api/prices?network=mainnet&currency=EUR', {
      signal: undefined,
    });
    expect(result).toEqual({
      currency: 'EUR',
      source: 'mempool',
      fetchedAt: '2026-11-02T10:00:00.000Z',
      points: [[1_704_067_200, 4_000_000]],
    });
  });

  it('retains the public provider and the usable history when reopening a workspace', async () => {
    const result = await fetchPriceHistory('mainnet', 'EUR', {
      fetch: async () =>
        Response.json(
          {
            prices: [
              { time: 1380758400, EUR: 90 },
              { time: 1696291200, EUR: 26000 },
            ],
          },
          { headers: { 'X-Price-Source': 'mempool.space' } },
        ),
    });
    const opened = validateWorkspace(
      JSON.parse(JSON.stringify(withPriceSeries(createWorkspace('Prices', 'mainnet'), result))),
    );
    expect(workspacePriceSeries(opened, 'EUR')).toMatchObject({
      source: 'mempool.space',
      points: [
        [1380758400, 9000],
        [1696291200, 2600000],
      ],
    });
  });

  it('distinguishes a backend without price history from a failed fetch', async () => {
    await expect(
      fetchPriceHistory('mainnet', 'EUR', {
        fetch: respond(404, { code: 'prices_not_configured' }),
      }),
    ).rejects.toMatchObject({ code: 'not-configured' });
    await expect(
      fetchPriceHistory('mainnet', 'EUR', { fetch: respond(502, { error: 'x' }) }),
    ).rejects.toBeInstanceOf(PriceHistoryError);
  });
});
