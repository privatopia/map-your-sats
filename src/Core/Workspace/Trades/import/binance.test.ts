import { describe, expect, it } from 'vitest';
import { binanceImporter } from './binance';
import { detectImporter } from './registry';

describe('Binance', () => {
  it('reads the trade history layout, including fees paid in bitcoin', () => {
    const csv = `Date(UTC),Pair,Base Asset,Quote Asset,Type,Price,Amount,Total,Fee,Fee Coin
2024-03-01 10:00:00,BTC/EUR,BTC,EUR,BUY,50000,0.002,100,0.000002,BTC
2024-03-02 10:00:00,BTC/EUR,BTC,EUR,SELL,60000,0.001,60,0.06,EUR
2024-03-03 10:00:00,ETH/EUR,ETH,EUR,BUY,3000,0.1,300,0.3,EUR`;
    expect(detectImporter(csv)).toBe(binanceImporter);
    const result = binanceImporter.parse(csv);
    expect(result.drafts[0]).toMatchObject({
      kind: 'buy',
      occurredAt: '2024-03-01T10:00:00.000Z',
      sats: 200_000,
      fiatAmount: 100,
      fiatCurrency: 'EUR',
      feeAmount: 200,
      feeCurrency: 'BTC',
    });
    expect(result.drafts[1]).toMatchObject({ kind: 'sell', fiatAmount: 60, feeAmount: 0.06 });
    expect(result.skipped).toEqual([{ line: 4, reason: 'Not a bitcoin pair' }]);
  });

  it('reads the order history layout with units in the cells', () => {
    const csv = `Date(UTC),OrderNo,Pair,Type,Side,Order Price,Order Amount,Time,Executed,Average Price,Trading total,Status
2024-04-01 09:00:00,9001,BTCEUR,LIMIT,BUY,60000,0.001BTC,2024-04-01 09:00:00,0.00100000BTC,60000,60.00EUR,FILLED
2024-04-02 09:00:00,9002,BTCEUR,LIMIT,BUY,60000,0.001BTC,2024-04-02 09:00:00,0BTC,0,0EUR,CANCELED
2024-04-03 09:00:00,9003,BTCUSDT,LIMIT,SELL,70000,0.001BTC,2024-04-03 09:00:00,0.00100000BTC,70000,70.00USDT,FILLED`;
    const result = binanceImporter.parse(csv);
    expect(result.drafts[0]).toMatchObject({
      externalRef: '9001',
      sats: 100_000,
      fiatAmount: 60,
      fiatCurrency: 'EUR',
    });
    expect(result.drafts[1]).toMatchObject({ kind: 'sell', note: '70.00 USDT' });
    expect(result.skipped).toEqual([{ line: 3, reason: 'Order canceled' }]);
  });
});
