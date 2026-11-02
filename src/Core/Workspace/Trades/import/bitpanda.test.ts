// Layout modelled on the sample export of bitpanda-csv
// (https://github.com/veeso/bitpanda-csv @ 6b1a13a8, MIT, Copyright (c) 2022 Christian Visintin).
import { describe, expect, it } from 'vitest';
import { bitpandaImporter } from './bitpanda';
import { detectImporter } from './registry';

const CSV = `"Disclaimer: All data is without guarantee, errors and changes are reserved."
"Example User, 1990-01-01"
"Account opened at: 1/1/22, 4:46 PM"
"Venue: Bitpanda"
"Transaction ID",Timestamp,"Transaction Type",In/Out,"Amount Fiat",Fiat,"Amount Asset",Asset,"Asset market price","Asset market price currency","Asset class","Product ID",Fee,"Fee asset",Spread,"Spread Currency"
F0001,2022-07-02T08:53:13+02:00,deposit,incoming,1000.00,EUR,-,EUR,-,-,Fiat,-,0.00000000,EUR,-,-
T0002,2022-07-02T09:19:36+02:00,buy,outgoing,250.00,EUR,0.01329013,BTC,18810.95,EUR,Cryptocurrency,1,-,-,1.25,EUR
T0003,2022-08-01T10:00:00+02:00,sell,incoming,100.00,EUR,0.00450000,BTC,22222.22,EUR,Cryptocurrency,1,-,-,-,-
C0004,2022-08-02T10:00:00+02:00,withdrawal,outgoing,0.00,EUR,0.00800000,BTC,22000.00,EUR,Cryptocurrency,1,0.00002000,BTC,-,-
B0005,2022-08-03T10:00:00+02:00,transfer,incoming,0.00,EUR,0.00000100,BTC,22000.00,EUR,Cryptocurrency,1,-,-,-,-`;

describe('Bitpanda', () => {
  it('finds the header below the account details and imports bitcoin rows', () => {
    expect(detectImporter(CSV)).toBe(bitpandaImporter);
    const result = bitpandaImporter.parse(CSV);
    expect(result.drafts.map((d) => [d.externalRef, d.kind, d.sats])).toEqual([
      ['T0002', 'buy', 1_329_013],
      ['T0003', 'sell', 450_000],
      ['C0004', 'withdrawal', 800_000],
    ]);
    expect(result.drafts[0]).toMatchObject({
      occurredAt: '2022-07-02T07:19:36.000Z',
      fiatAmount: 250,
      fiatCurrency: 'EUR',
      note: 'Spread 1.25 EUR',
    });
    expect(result.drafts[2]).toMatchObject({ feeAmount: 2_000, feeCurrency: 'BTC' });
    expect(result.skipped.map((s) => s.line)).toEqual([6, 10]);
  });
});
