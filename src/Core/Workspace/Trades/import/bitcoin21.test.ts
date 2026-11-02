// Rows modelled on the example in BTC-Tracker's 21bitcoin parser header
// (https://github.com/wilqq-the/BTC-Tracker @ f7c63dfa). MIT License, Copyright (c) 2025 wilqq-the.
import { describe, expect, it } from 'vitest';
import { bitcoin21Importer } from './bitcoin21';
import { detectImporter } from './registry';

const CSV = `id,exchange_name,depot_name,transaction_date,buy_asset,buy_amount,sell_asset,sell_amount,fee_asset,fee_amount,transaction_type,note,linked_transaction
1,21bitcoin,main,09.12.2025 09:46:34,EUR,100,,,,,deposit,SEPA Bank Transfer EUR Deposit,
2,21bitcoin,main,10.12.2025 20:26:27,BTC,0.0010000,EUR,95.00,EUR,1.25,trade,Standard BTC Purchase,
3,21bitcoin,main,11.12.2025 08:00:00,EUR,48.00,BTC,0.0005,EUR,0.60,trade,Sale,
4,21bitcoin,main,12.12.2025 08:00:00,,,BTC,0.0015,BTC,0.00002,withdrawal,Payout,`;

describe('21bitcoin', () => {
  it('imports trades and bitcoin withdrawals and skips fiat deposits', () => {
    expect(detectImporter(CSV)).toBe(bitcoin21Importer);
    const result = bitcoin21Importer.parse(CSV);
    expect(result.drafts).toEqual([
      {
        source: '21bitcoin',
        externalRef: '2',
        kind: 'buy',
        occurredAt: '2025-12-10T20:26:27.000Z',
        sats: 100_000,
        fiatAmount: 95,
        fiatCurrency: 'EUR',
        feeAmount: 1.25,
        feeCurrency: 'EUR',
        note: 'Standard BTC Purchase',
      },
      expect.objectContaining({ kind: 'sell', sats: 50_000, fiatAmount: 48 }),
      expect.objectContaining({
        kind: 'withdrawal',
        sats: 150_000,
        feeAmount: 2_000,
        feeCurrency: 'BTC',
      }),
    ]);
    expect(result.skipped).toEqual([{ line: 2, reason: 'Fiat deposit' }]);
  });
});
