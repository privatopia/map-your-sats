// Layout modelled on gocryptoadmin's Bitstamp test file
// (https://github.com/mariotoffia/gocryptoadmin @ f545d200, Apache-2.0); rows are synthetic.
import { describe, expect, it } from 'vitest';
import { bitstampImporter } from './bitstamp';
import { detectImporter } from './registry';

const CSV = `Type,Datetime,Account,Amount,Value,Rate,Fee,Sub Type
Deposit,"Dec. 19, 2017, 02:10 PM",Main Account,0.50000000 BTC,,,,
Market,"Dec. 19, 2017, 04:59 PM",Main Account,0.10000000 BTC,1500.00 EUR,15000.00 EUR,3.75000 EUR,Sell
Market,"Dec. 20, 2017, 09:06 AM",Main Account,26.00000000 XRP,5.11 EUR,0.19649 EUR,0.02000 EUR,Buy
Withdrawal,"Dec. 21, 2017, 05:45 AM",Main Account,0.20000000 BTC,,,0.00050000 BTC,`;

describe('Bitstamp', () => {
  it('imports bitcoin trades, deposits and withdrawals', () => {
    expect(detectImporter(CSV)).toBe(bitstampImporter);
    const result = bitstampImporter.parse(CSV);
    expect(result.drafts.map((d) => [d.kind, d.sats, d.occurredAt])).toEqual([
      ['deposit', 50_000_000, '2017-12-19T14:10:00.000Z'],
      ['sell', 10_000_000, '2017-12-19T16:59:00.000Z'],
      ['withdrawal', 20_000_000, '2017-12-21T05:45:00.000Z'],
    ]);
    expect(result.drafts[1]).toMatchObject({
      fiatAmount: 1500,
      fiatCurrency: 'EUR',
      feeAmount: 3.75,
    });
    expect(result.drafts[2]).toMatchObject({ feeAmount: 50_000, feeCurrency: 'BTC' });
    expect(result.skipped).toEqual([{ line: 4, reason: 'Not bitcoin' }]);
  });
});
