import { describe, expect, it } from 'vitest';
import { createMappedImporter, csvHeaders, suggestMapping } from './mapped';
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
    expect(result.skipped).toEqual([{ line: 4, reason: 'Type not recognised' }]);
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
