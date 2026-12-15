import { describe, expect, it } from 'vitest';
import { detectImporter } from './registry';
import { riverImporter } from './river';

const CSV = `Date,Sent Amount,Sent Currency,Received Amount,Received Currency,Fee Amount,Fee Currency,Tag
2024-07-01 12:00:00,100.00,USD,0.00160000,BTC,1.00,USD,Buy
2024-07-02 12:00:00,,,0.00000500,BTC,,,Interest
2024-07-03 12:00:00,,,0.01000000,BTC,,,
2024-07-04 12:00:00,0.00100000,BTC,62.00,USD,0.50,USD,Sell
2024-07-05 12:00:00,0.00500000,BTC,,,0.00001000,BTC,
2024-07-06 12:00:00,500.00,USD,,,,,`;

describe('River', () => {
  it('imports buys, sells, deposits, withdrawals and bitcoin interest', () => {
    expect(detectImporter(CSV)).toBe(riverImporter);
    const result = riverImporter.parse(CSV);
    expect(result.drafts.map((d) => [d.kind, d.sats])).toEqual([
      ['buy', 160_000],
      ['affiliate-credit', 500],
      ['deposit', 1_000_000],
      ['sell', 100_000],
      ['withdrawal', 500_000],
    ]);
    expect(result.drafts[0]).toMatchObject({ fiatAmount: 100, fiatCurrency: 'USD', feeAmount: 1 });
    expect(result.drafts[1].note).toBe('Interest');
    expect(result.drafts[4]).toMatchObject({ feeAmount: 1_000, feeCurrency: 'BTC' });
    expect(result.skipped.map((s) => s.line)).toEqual([7]);
  });

  it('keeps the payment hash of a Lightning row and a chain transaction id', () => {
    const PAYMENT_HASH = 'AB'.repeat(32);
    const TXID = 'cd'.repeat(32);
    const result = riverImporter.parse(
      [
        'Date,Sent Amount,Sent Currency,Received Amount,Received Currency,Fee Amount,Fee Currency,Tag,Transaction ID,Payment Hash',
        `2024-07-03 12:00:00,0.00100000,BTC,,,,,,r-1,${PAYMENT_HASH}`,
        `2024-07-04 12:00:00,,,0.00200000,BTC,,,,${TXID},`,
        // An exchange reference is not a transaction id.
        '2024-07-05 12:00:00,,,0.00300000,BTC,,,,r-3,',
      ].join('\n'),
    );
    expect(result.drafts.map((d) => [d.kind, d.sats, d.paymentHash, d.txid])).toEqual([
      ['withdrawal', 100_000, 'ab'.repeat(32), undefined],
      ['deposit', 200_000, undefined, TXID],
      ['deposit', 300_000, undefined, undefined],
    ]);
  });
});
