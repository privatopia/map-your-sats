import { describe, expect, it } from 'vitest';
import { coinbaseFillsImporter, coinbaseHistoryImporter } from './coinbase';
import { detectImporter } from './registry';

describe('Coinbase Advanced fills', () => {
  it('prices the fill without the fee that the total includes', () => {
    const csv = `portfolio,trade id,product,side,created at,size,size unit,price,fee,total,price/fee/total unit
default,111,BTC-EUR,BUY,2024-05-01T12:00:00.000Z,0.01,BTC,60000,3.60,-603.60,EUR
default,112,BTC-EUR,SELL,2024-05-02T12:00:00.000Z,0.005,BTC,64000,1.92,318.08,EUR
default,113,ETH-EUR,BUY,2024-05-03T12:00:00.000Z,1,ETH,3000,1,-3001,EUR`;
    expect(detectImporter(csv)).toBe(coinbaseFillsImporter);
    const result = coinbaseFillsImporter.parse(csv);
    expect(result.drafts[0]).toMatchObject({
      externalRef: '111',
      kind: 'buy',
      sats: 1_000_000,
      fiatAmount: 600,
      feeAmount: 3.6,
    });
    expect(result.drafts[1]).toMatchObject({ kind: 'sell', fiatAmount: 320, feeAmount: 1.92 });
    expect(result.skipped).toHaveLength(1);
  });
});

describe('Coinbase transaction history', () => {
  it('reads buys, sends with their address and skips rewards', () => {
    const csv = `Transactions
User,Example,user-id
ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Total (inclusive of fees and/or spread),Fees and/or Spread,Notes
a1,2024-06-01 08:00:00 UTC,Buy,BTC,0.002,EUR,€60000.00,€120.00,€121.99,€1.99,Bought 0.002 BTC for €121.99 EUR
a2,2024-06-02 08:00:00 UTC,Send,BTC,-0.0015,EUR,€61000.00,€91.50,€91.50,€0.00,Sent 0.0015 BTC to bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq
a3,2024-06-03 08:00:00 UTC,Rewards Income,BTC,0.00001,EUR,€61000.00,€0.61,€0.61,€0.00,
a4,2024-06-04 08:00:00 UTC,Advanced Trade Sell,BTC,-0.001,EUR,€62000.00,€62.00,€61.50,€0.50,`;
    expect(detectImporter(csv)).toBe(coinbaseHistoryImporter);
    const result = coinbaseHistoryImporter.parse(csv);
    expect(result.drafts.map((d) => [d.externalRef, d.kind, d.sats])).toEqual([
      ['a1', 'buy', 200_000],
      ['a2', 'withdrawal', 150_000],
      ['a4', 'sell', 100_000],
    ]);
    expect(result.drafts[0]).toMatchObject({
      fiatAmount: 120,
      fiatCurrency: 'EUR',
      feeAmount: 1.99,
    });
    expect(result.drafts[1]).toMatchObject({
      address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
    });
    expect(result.drafts[1].fiatAmount).toBeUndefined();
    expect(result.skipped).toEqual([{ line: 6, reason: 'Coinbase rewards income is not a trade' }]);
  });
});
