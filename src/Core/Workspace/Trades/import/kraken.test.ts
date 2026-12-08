import { describe, expect, it } from 'vitest';
import { krakenLedgerImporter, krakenTradesImporter } from './kraken';
import { detectImporter } from './registry';

// Synthetic rows in the layout of Kraken's trades and ledger exports.
const TRADES = `"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"
"TA1","OA1","XXBTZEUR","2024-01-15 14:30:00.1234","buy","limit","40000.0","400.00000","0.64000","0.01000000","0.00000","","LA,LB"
"TA2","OA2","XBTUSD","2024-02-01 08:00:00","sell","market","50000.0","250.00","0.40","0.005","0.00000","",""
"TA3","OA3","XETHZEUR","2024-02-02 08:00:00","buy","market","2000","20","0.1","0.01","0","",""
"TA4","OA4","XXBTZPLN","2024-02-03 08:00:00","buy","market","160000","160","0.2","0.001","0","",""
"TA5","OA5","XETHXXBT","2024-02-04 08:00:00","buy","market","0.05","0.0005","0","0.01","0","",""
"TA6","OA6","DOGEEUR","2024-02-05 08:00:00","buy","market","0.1","10","0","100","0","",""
"TA7","OA7","SOL/EUR","2024-02-06 08:00:00","sell","market","100","100","0","1","0","",""`;

const LEDGER = `"txid","refid","time","type","subtype","aclass","asset","wallet","amount","fee","balance"
"","D1","2024-01-10 10:00:00","deposit","","currency","XXBT","spot / main","0.0200000000","0.0000000000",""
"L1","D1","2024-01-10 10:05:00","deposit","","currency","XXBT","spot / main","0.0200000000","0.0000000000","0.0200000000"
"L2","T1","2024-01-15 14:30:00","trade","","currency","ZEUR","spot / main","-400.0000","0.6400","100.0000"
"L3","T1","2024-01-15 14:30:00","trade","","currency","XXBT","spot / main","0.0100000000","0.0000000000","0.0300000000"
"L4","W1","2024-01-20 09:00:00","withdrawal","","currency","XXBT","spot / main","-0.0250000000","0.0000500000","0.0049500000"
"L5","E1","2024-01-21 09:00:00","deposit","","currency","ZEUR","spot / main","500.0000","0.0000","600.0000"
"L6","S1","2024-01-22 09:00:00","staking","","currency","XBT.M","spot / main","0.0000100000","0","0.00001"
"L7","T2","2024-01-23 09:00:00","trade","","currency","XXBT","spot / main","-0.0010000000","0.0000000000","0.0039500000"
"L8","T2","2024-01-23 09:00:00","trade","","currency","ZEUR","spot / main","45.0000","0.1000","645.0000"
"L9","E2","2024-01-24 09:00:00","deposit","","currency","XETH","spot / main","1.0000000000","0","1.0000000000"
"L10","S2","2024-01-25 09:00:00","staking","","currency","ETH2.S","spot / main","0.0010000000","0","0.0010000000"`;

describe('Kraken trades', () => {
  const result = krakenTradesImporter.parse(TRADES);

  it('is detected and imports bitcoin buys and sells with exact amounts', () => {
    expect(detectImporter(TRADES)).toBe(krakenTradesImporter);
    expect(result.drafts[0]).toEqual({
      source: 'kraken-trades',
      externalRef: 'TA1',
      kind: 'buy',
      occurredAt: '2024-01-15T14:30:00.000Z',
      sats: 1_000_000,
      fiatAmount: 400,
      fiatCurrency: 'EUR',
      feeAmount: 0.64,
      feeCurrency: 'EUR',
      note: 'Order OA1',
    });
    expect(result.drafts[1]).toMatchObject({
      kind: 'sell',
      sats: 500_000,
      fiatAmount: 250,
      fiatCurrency: 'USD',
    });
  });

  it('leaves out other coins, flags coin pairs against bitcoin and keeps an unsupported currency in the note', () => {
    expect(result.skipped).toEqual([
      { line: 4, reason: 'Not Bitcoin: ETH', leftOut: { asset: 'ETH' } },
      { line: 6, reason: 'Not a bitcoin pair' },
      { line: 7, reason: 'Not Bitcoin: DOGE', leftOut: { asset: 'DOGE' } },
      { line: 8, reason: 'Not Bitcoin: SOL', leftOut: { asset: 'SOL' } },
    ]);
    expect(result.drafts[2]).toMatchObject({
      sats: 100_000,
      note: expect.stringContaining('160.00 PLN'),
    });
    expect(result.drafts[2].fiatAmount).toBeUndefined();
  });
});

describe('Kraken ledger', () => {
  const result = krakenLedgerImporter.parse(LEDGER);

  it('is detected ahead of the trades layout', () => {
    expect(detectImporter(LEDGER)).toBe(krakenLedgerImporter);
  });

  it('pairs trade legs by refid and imports deposits and withdrawals with bitcoin fees', () => {
    expect(result.drafts.map((d) => [d.kind, d.externalRef, d.sats])).toEqual([
      ['deposit', 'D1', 2_000_000],
      ['buy', 'T1', 1_000_000],
      ['withdrawal', 'W1', 2_500_000],
      ['sell', 'T2', 100_000],
    ]);
    expect(result.drafts[1]).toMatchObject({
      fiatAmount: 400,
      fiatCurrency: 'EUR',
      feeAmount: 0.64,
      feeCurrency: 'EUR',
    });
    expect(result.drafts[2]).toMatchObject({ feeAmount: 5_000, feeCurrency: 'BTC' });
    expect(result.drafts[3]).toMatchObject({ fiatAmount: 45, feeAmount: 0.1 });
  });

  it('reports pending and bitcoin staking rows and leaves out rows without bitcoin', () => {
    expect(result.skipped.filter((s) => !s.leftOut).map((s) => s.line)).toEqual([2, 8]);
    expect(result.skipped.filter((s) => s.leftOut).map((s) => [s.line, s.leftOut])).toEqual([
      [7, { asset: 'EUR' }],
      [11, { asset: 'ETH' }],
      [12, { asset: 'ETH2.S' }],
    ]);
  });
});
