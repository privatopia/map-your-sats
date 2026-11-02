import { describe, expect, it } from 'vitest';
import {
  assignColumn,
  columnSamples,
  createMappedImporter,
  csvHeaders,
  distinctValues,
  suggestKind,
  suggestMapping,
  type ColumnMapping,
} from './mapped';
import { detectImporter, findDuplicates } from './registry';

const CSV = `Datum;Typ;Menge BTC;Betrag;Währung;Gebühr;ID
01.03.2024 10:00;Kauf;0,0015;90,00;EUR;0,90;r-1
02.03.2024 11:00;Verkauf;0,0005;31,50;EUR;0,30;r-2
03.03.2024 12:00;Zinsen;0,00001;0;EUR;0;r-3`;

describe('mapped CSV import', () => {
  it('is not auto-detected and suggests a mapping from the headers', () => {
    expect(detectImporter(CSV)).toBeUndefined();
    const headers = csvHeaders(CSV);
    expect(headers).toEqual(['Datum', 'Typ', 'Menge BTC', 'Betrag', 'Währung', 'Gebühr', 'ID']);
    expect(suggestMapping(headers)).toMatchObject({
      date: 'Datum',
      kind: 'Typ',
      btc: 'Menge BTC',
      fiat: 'Betrag',
      currency: 'Währung',
      fee: 'Gebühr',
      reference: 'ID',
    });
  });

  it('imports rows through the mapping and reports unknown types', () => {
    const result = createMappedImporter({ ...suggestMapping(csvHeaders(CSV)), decimal: ',' }).parse(
      CSV,
    );
    expect(result.drafts).toEqual([
      {
        source: 'csv',
        externalRef: 'r-1',
        kind: 'buy',
        occurredAt: '2024-03-01T10:00:00.000Z',
        sats: 150_000,
        fiatAmount: 90,
        fiatCurrency: 'EUR',
        feeAmount: 0.9,
        feeCurrency: 'EUR',
      },
      expect.objectContaining({ kind: 'sell', sats: 50_000, fiatAmount: 31.5 }),
    ]);
    // Interest has no trade kind: suggested as ignored, which is not an error.
    expect(result.skipped).toEqual([
      { line: 4, reason: 'Type "Zinsen" is ignored', ignored: true },
    ]);
  });

  it('reads the direction from the sign when no type column is mapped', () => {
    const csv = 'when,btc,eur\n2024-01-01,0.01,400\n2024-01-02,-0.002,90';
    const result = createMappedImporter({
      date: 'when',
      btc: 'btc',
      fiat: 'eur',
      fixedKind: 'sign',
      fixedCurrency: 'EUR',
      decimal: '.',
    }).parse(csv);
    expect(result.drafts.map((d) => [d.kind, d.sats, d.fiatAmount])).toEqual([
      ['buy', 1_000_000, 400],
      ['sell', 200_000, 90],
    ]);
  });
});

describe('mapping values and formats', () => {
  it('suggests kinds for German and English type values', () => {
    expect(
      ['Kauf', 'Verkauf', 'Auszahlung', 'Einzahlung', 'Gebühr', 'Purchase', 'Withdrawal', 'Sold',
        'Received', 'Trade', 'Transfer', 'Zinsen', 'Staking reward', 'Mystery'].map(suggestKind),
    ).toEqual(['buy', 'sell', 'withdrawal', 'deposit', 'fee', 'buy', 'withdrawal', 'sell',
      'deposit', 'buy-sell', 'deposit-withdrawal', 'ignore', 'ignore', undefined]); // prettier-ignore
  });

  const GERMAN = [
    'Zeitpunkt;Vorgang;Menge (mBTC);Betrag;Gebühr;Referenz',
    '31.01.2024 18:30;Kauf;1,5;"1.234,56";0,50;k-1',
    '01.02.2024 09:00;Ankauf Sparplan;-2;100,00;0;k-2',
    '02.02.2024 09:00;Auszahlung;-0,25;;;k-3',
    '03.02.2024 09:00;Zinsen;0,001;;;k-4',
    '04.02.2024 09:00;Umbuchung;-1;;;k-5',
    '05.02.2024 09:00;Storno;1;;;k-6',
  ].join('\n');

  it('reads mapped type values, decimal commas, mBTC and negative amounts', () => {
    const mapping: ColumnMapping = {
      ...suggestMapping(csvHeaders(GERMAN), GERMAN),
      decimal: ',',
      kindValues: { storno: 'ignore', umbuchung: 'deposit-withdrawal' },
    };
    expect(mapping).toMatchObject({
      date: 'Zeitpunkt',
      kind: 'Vorgang',
      btc: 'Menge (mBTC)',
      unit: 'mbtc',
      fee: 'Gebühr',
      reference: 'Referenz',
      dateOrder: 'dmy',
    });
    const result = createMappedImporter(mapping).parse(GERMAN);
    expect(result.drafts.map((d) => [d.externalRef, d.kind, d.sats, d.fiatAmount, d.feeAmount]))
      .toEqual([
        ['k-1', 'buy', 150_000, 1234.56, 0.5],
        ['k-2', 'buy', 200_000, 100, undefined],
        ['k-3', 'withdrawal', 25_000, undefined, undefined],
        ['k-5', 'withdrawal', 100_000, undefined, undefined],
      ]); // prettier-ignore
    // A buy with a negative amount is kept but flagged for review.
    expect(result.warnings).toEqual({ 1: ['Negative amount on a buy'] });
    expect(result.lines).toEqual([2, 3, 4, 6]);
    expect(result.skipped).toEqual([
      { line: 5, reason: 'Type "Zinsen" is ignored', ignored: true },
      { line: 7, reason: 'Type "Storno" is ignored', ignored: true },
    ]);
  });

  it('reads sats, ignores signs when asked and reports values without a meaning', () => {
    const csv = 'date,side,sats\n2024-03-01,purchase,"12 345"\n2024-03-02,mystery,-500';
    const base: ColumnMapping = { date: 'date', btc: 'sats', kind: 'side', decimal: '.' };
    const result = createMappedImporter({ ...base, unit: 'sats' }).parse(csv);
    expect(result.drafts).toEqual([expect.objectContaining({ kind: 'buy', sats: 12_345 })]);
    expect(result.skipped).toEqual([{ line: 3, reason: 'Type "mystery" is not mapped' }]);
    const ignored = createMappedImporter({
      ...base,
      unit: 'sats',
      sign: 'ignore',
      kindValues: { mystery: 'buy' },
    }).parse(csv);
    expect(ignored.drafts.map((draft) => draft.sats)).toEqual([12_345, 500]);
    expect(Object.values(ignored.warnings ?? {}).flat()).not.toContain('Negative amount on a buy');
  });

  it('reads month-first dates and local times in a chosen zone', () => {
    const csv = 'Date,btc,eur\n01/31/2024 10:00,0.01,400\n07/04/2024 10:00,0.01,400';
    const mapping: ColumnMapping = {
      date: 'Date',
      btc: 'btc',
      fiat: 'eur',
      decimal: '.',
      dateOrder: 'mdy',
      timeZone: 'Europe/Berlin',
    };
    expect(suggestMapping(csvHeaders(csv), csv).dateOrder).toBe('mdy');
    const times = createMappedImporter(mapping)
      .parse(csv)
      .drafts.map((draft) => draft.occurredAt);
    // Winter time is UTC+1, summer time UTC+2.
    expect(times).toEqual(['2024-01-31T09:00:00.000Z', '2024-07-04T08:00:00.000Z']);
    const utc = createMappedImporter({ ...mapping, timeZone: undefined }).parse(csv);
    expect(utc.drafts[0].occurredAt).toBe('2024-01-31T10:00:00.000Z');
  });

  it('carries entity names and the premium, and lists samples and distinct values', () => {
    const csv = [
      'Date,Type,BTC,EUR,Seller,Paid with,Wallet,Premium',
      '2024-05-01,Buy,0.01,600,Alice,Cash,Cold,"4,5 %"',
      '2024-05-02,Buy,0.02,1200,alice ,N26,Cold,3',
    ].join('\n');
    const mapping = suggestMapping(csvHeaders(csv), csv);
    expect(mapping).toMatchObject({
      counterparty: 'Seller',
      paymentAccount: 'Paid with',
      account: 'Wallet',
      premium: 'Premium',
    });
    const result = createMappedImporter({ ...mapping, decimal: ',' }).parse(csv);
    expect(result.drafts[0]).toMatchObject({
      counterpartyName: 'Alice',
      paymentAccountName: 'Cash',
      accountName: 'Cold',
      premiumPercent: 4.5,
    });
    expect(distinctValues(csv, 'Seller')).toEqual([{ value: 'Alice', rows: 2 }]);
    expect(columnSamples(csv, 2)[4]).toEqual({ header: 'Seller', samples: ['Alice', 'alice'] });
  });

  it('keeps each field on one column', () => {
    const mapping: ColumnMapping = { date: 'a', btc: 'b', decimal: 'auto' };
    const moved = assignColumn(mapping, 'c', 'date');
    expect(moved.date).toBe('c');
    expect(assignColumn(moved, 'c', undefined).date).toBe('');
    expect(assignColumn(mapping, 'k', 'kind')).toMatchObject({ kind: 'k', fixedKind: undefined });
  });
});

describe('findDuplicates', () => {
  it('flags drafts already in the ledger and repeated references within a file', () => {
    const base = { kind: 'buy' as const, occurredAt: '2024-01-01T00:00:00.000Z', sats: 1 };
    const drafts = [
      { ...base, source: 'kraken-trades', externalRef: 'A' },
      { ...base, source: 'kraken-trades', externalRef: 'B' },
      { ...base, source: 'kraken-trades', externalRef: 'B' },
      { ...base, source: 'river' },
      { ...base, source: 'river' },
      { ...base, source: 'bitstamp' },
    ];
    expect(
      findDuplicates(drafts, [
        { ...base, source: 'kraken-trades', externalRef: 'A' },
        { ...base, source: 'bitstamp' },
      ]),
    ).toEqual([true, false, true, false, false, true]);
  });
});
