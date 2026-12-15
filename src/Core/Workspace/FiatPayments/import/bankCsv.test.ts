import { describe, expect, it } from 'vitest';
import {
  BANK_CSV_PRESETS,
  bankCsvHeaders,
  detectBankPreset,
  expandTwoDigitYear,
  isAccountDataHeader,
  parseBankCsv,
  parseBankCsvWithPreset,
  suggestBankMapping,
} from './bankCsv';
import { decodeBankFile } from './decode';
import { fixtureBytes, NEVER_KEPT, type BankFixture } from './fixtures.test-helpers';

const read = (name: BankFixture) => decodeBankFile(fixtureBytes(name));

const PAID = { amount: 500, currency: 'EUR', direction: 'paid', date: '2026-03-03' } as const;

describe('bank CSV presets', () => {
  it.each([
    ['n26-2023plus.csv', 'n26'],
    ['dkb-giro-2023plus.csv', 'dkb'],
    ['ing-de-umsatzanzeige.csv', 'ing'],
    ['sparkasse-csv-camt-v2.csv', 'sparkasse'],
    ['volksbank-atruvia.csv', 'volksbank'],
  ] as const)('recognises %s as %s', (file, id) => {
    expect(detectBankPreset(read(file))?.id).toBe(id);
  });

  it('leaves Revolut and camt.053 to their own readers', () => {
    expect(detectBankPreset(read('revolut-personal-statement.csv'))).toBeUndefined();
    expect(detectBankPreset(read('camt053-001-08.xml'))).toBeUndefined();
  });

  it('reads N26 with dot decimals and a dash for no reference', () => {
    const result = parseBankCsvWithPreset(read('n26-2023plus.csv'))!;
    expect(result).toMatchObject({ source: 'mapped', format: 'n26', skipped: [] });
    expect(result.rows).toEqual([
      { line: 2, ...PAID, description: 'Max Mustermann · Order 7f3a' },
      {
        line: 3,
        date: '2026-03-04',
        amount: 4.2,
        currency: 'EUR',
        direction: 'paid',
        description: 'Example Bakery',
      },
      {
        line: 4,
        date: '2026-03-05',
        amount: 300,
        currency: 'EUR',
        direction: 'received',
        description: 'Erika Beispiel · Rent share',
      },
    ]);
  });

  it('reads DKB below its preamble, with two-digit years and payer or payee by direction', () => {
    const result = parseBankCsvWithPreset(read('dkb-giro-2023plus.csv'))!;
    expect(result.skipped).toEqual([]);
    expect(result.rows).toEqual([
      { line: 6, ...PAID, description: 'Max Mustermann · Order 7f3a' },
      {
        line: 7,
        date: '2026-03-05',
        amount: 1200.5,
        currency: 'EUR',
        direction: 'received',
        description: 'Erika Beispiel · Miete Anteil',
      },
    ]);
  });

  it('skips DKB rows that are not booked yet', () => {
    const text = read('dkb-giro-2023plus.csv').replace(
      '"05.03.26";"05.03.26";"Gebucht"',
      '"05.03.26";"05.03.26";"Vorgemerkt"',
    );
    const result = parseBankCsvWithPreset(text)!;
    expect(result.rows.map((row) => row.line)).toEqual([6]);
    expect(result.skipped).toEqual([{ line: 7, reason: 'Not booked (Vorgemerkt)' }]);
  });

  it('reads ING in Windows-1252 with the currency after the amount', () => {
    const result = parseBankCsvWithPreset(read('ing-de-umsatzanzeige.csv'))!;
    expect(result.format).toBe('ing');
    expect(result.rows).toEqual([
      { line: 16, ...PAID, description: 'Max Mustermann · Order 7f3a' },
      {
        line: 17,
        date: '2026-03-02',
        amount: 1200.5,
        currency: 'EUR',
        direction: 'received',
        description: 'Erika Beispiel · Miete Anteil',
      },
    ]);
  });

  it('takes the currency after the amount when a header repeats', () => {
    const csv = [
      'Buchung;Auftraggeber/Empfänger;Saldo;Währung;Betrag;Währung',
      '03.03.2026;Seller;10,00;EUR;-25,00;CHF',
    ].join('\n');
    expect(parseBankCsvWithPreset(csv)!.rows[0]).toMatchObject({ amount: 25, currency: 'CHF' });
  });

  it('reads Sparkasse CSV-CAMT V2 and drops NOTPROVIDED references', () => {
    const result = parseBankCsvWithPreset(read('sparkasse-csv-camt-v2.csv'))!;
    expect(result.rows).toEqual([
      { line: 2, ...PAID, description: 'Max Mustermann · Order 7f3a' },
      {
        line: 3,
        date: '2026-03-05',
        amount: 1200.5,
        currency: 'EUR',
        direction: 'received',
        description: 'Erika Beispiel · Miete Anteil',
      },
    ]);
  });

  it('keeps a Sparkasse end-to-end reference', () => {
    const text = read('sparkasse-csv-camt-v2.csv').replace('"NOTPROVIDED"', '"E2E-77"');
    expect(parseBankCsvWithPreset(text)!.rows[0].externalRef).toBe('E2E-77');
  });

  it('reads Volksbank (Atruvia)', () => {
    const result = parseBankCsvWithPreset(read('volksbank-atruvia.csv'))!;
    expect(result.rows).toEqual([{ line: 2, ...PAID, description: 'Max Mustermann · Order 7f3a' }]);
  });

  it.each([
    'dkb-giro-2023plus.csv',
    'ing-de-umsatzanzeige.csv',
    'n26-2023plus.csv',
    'sparkasse-csv-camt-v2.csv',
    'volksbank-atruvia.csv',
  ] as const)('never carries an IBAN, BIC or balance from %s', (file) => {
    const json = JSON.stringify(parseBankCsvWithPreset(read(file)));
    for (const value of NEVER_KEPT) expect(json).not.toContain(value);
  });

  it('presets map no account, BIC or balance column', () => {
    for (const preset of BANK_CSV_PRESETS)
      for (const column of Object.values(preset.mapping))
        if (typeof column === 'string')
          expect(column).not.toMatch(/iban|bic|saldo|balance|kontostand|auftragskonto$/i);
  });
});

describe('mapped bank CSV', () => {
  it('finds the header below a preamble', () => {
    expect(bankCsvHeaders(read('dkb-giro-2023plus.csv'))).toContain('Betrag (€)');
    expect(bankCsvHeaders(read('ing-de-umsatzanzeige.csv'))[0]).toBe('Buchung');
  });

  it('suggests a mapping without account or balance columns', () => {
    const headers = [
      'Datum',
      'Valuta',
      'Empfänger',
      'IBAN',
      'Betrag',
      'Saldo',
      'Währung',
      'Verwendungszweck',
    ];
    const mapping = suggestBankMapping(headers);
    expect(mapping).toMatchObject({
      date: 'Datum',
      amount: 'Betrag',
      currency: 'Währung',
      counterparty: 'Empfänger',
      purpose: 'Verwendungszweck',
    });
    expect(Object.values(mapping)).not.toContain('IBAN');
    expect(Object.values(mapping)).not.toContain('Saldo');
  });

  it('reads a user mapping with detected date order and auto decimals', () => {
    const csv = [
      'Date;Amount;Currency;Text',
      '13/03/2026;-1.250,75;EUR;Peach trade',
      '14/03/2026;99,90;GBP;Refund',
      '15/03/2026;;EUR;No amount',
      'tomorrow;5;EUR;Bad date',
    ].join('\n');
    const result = parseBankCsv(csv, {
      date: 'Date',
      amount: 'Amount',
      currency: 'Currency',
      purpose: 'Text',
      decimal: 'auto',
    });
    expect(result.rows).toEqual([
      {
        line: 2,
        date: '2026-03-13',
        amount: 1250.75,
        currency: 'EUR',
        direction: 'paid',
        description: 'Peach trade',
      },
      {
        line: 3,
        date: '2026-03-14',
        amount: 99.9,
        currency: 'GBP',
        direction: 'received',
        description: 'Refund',
      },
    ]);
    expect(result.skipped).toEqual([
      { line: 4, reason: 'No amount' },
      { line: 5, reason: 'Date "tomorrow" not recognised' },
    ]);
  });

  it('never reads an IBAN, BIC or balance column, even when the user maps it', () => {
    const csv = [
      'Date;Amount;IBAN;BIC;Saldo;Reference',
      '13/03/2026;-500,00;DE89370400440532013000;COBADEFFXXX;12.345,67;ab12 cdef 3456 7890 12',
      '14/03/2026;-20,00;DE89370400440532013000;COBADEFFXXX;12.325,67;ORDER-7',
    ].join('\n');
    const result = parseBankCsv(csv, {
      date: 'Date',
      amount: 'Amount',
      reference: 'IBAN',
      counterparty: 'BIC',
      purpose: 'Saldo',
      decimal: 'auto',
    });
    expect(result.rows.map((row) => row.amount)).toEqual([500, 20]);
    expect(JSON.stringify(result.rows)).not.toMatch(/DE89|COBADEFF|12\.3/);
    // A reference column that carries an IBAN in lower case is not kept as the reference.
    const byReference = parseBankCsv(csv, {
      date: 'Date',
      amount: 'Amount',
      reference: 'Reference',
      decimal: 'auto',
    });
    expect(byReference.rows.map((row) => row.externalRef)).toEqual([undefined, 'ORDER-7']);
    expect(
      ['IBAN', 'BIC (SWIFT-Code)', 'Saldo nach Buchung', 'Gegenkonto', 'Balance'].every(
        isAccountDataHeader,
      ),
    ).toBe(true);
    expect(
      ['Verwendungszweck', 'Name Zahlungsbeteiligter', 'Kundenreferenz'].some(isAccountDataHeader),
    ).toBe(false);
  });

  it('reports a mapping whose columns are missing', () => {
    const result = parseBankCsv('a;b\n1;2', { date: 'Date', amount: 'Amount', decimal: ',' });
    expect(result.rows).toEqual([]);
    expect(result.skipped).toEqual([{ line: 1, reason: 'Mapped columns not found in the header' }]);
  });

  it('expands two-digit years only', () => {
    expect(expandTwoDigitYear('03.03.26')).toBe('03.03.2026');
    expect(expandTwoDigitYear('3/3/26 10:00')).toBe('3/3/2026 10:00');
    expect(expandTwoDigitYear('03.03.2026')).toBe('03.03.2026');
    expect(expandTwoDigitYear('2026-03-03')).toBe('2026-03-03');
  });
});
