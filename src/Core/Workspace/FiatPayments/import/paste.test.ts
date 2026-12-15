import { describe, expect, it } from 'vitest';
import { paymentsFromTickedRows } from './bankRows';
import { parsePastedRows } from './paste';

describe('pasted rows', () => {
  it('reads tab-separated spreadsheet rows and skips the header', () => {
    const text =
      'Datum\tBetrag\tText\n03.03.2026\t-500,00\tOrder 7f3a\n05.03.2026\t1.200,50 €\tMiete';
    const result = parsePastedRows(text);
    expect(result).toMatchObject({ source: 'paste', format: 'paste' });
    expect(result.rows).toEqual([
      {
        line: 2,
        date: '2026-03-03',
        amount: 500,
        currency: 'EUR',
        direction: 'paid',
        description: 'Order 7f3a',
      },
      {
        line: 3,
        date: '2026-03-05',
        amount: 1200.5,
        currency: 'EUR',
        direction: 'paid',
        description: 'Miete',
        warnings: ['No sign or direction: read as paid'],
      },
    ]);
    expect(result.skipped).toEqual([{ line: 1, reason: 'No date' }]);
  });

  it('reads space-separated rows with a time, currency code and direction word', () => {
    const text = '2026-03-03 19:42 -500.00 EUR To Max\n2026-03-04 300 received Bisq';
    expect(parsePastedRows(text).rows).toEqual([
      {
        line: 1,
        date: '2026-03-03T19:42:00.000Z',
        amount: 500,
        currency: 'EUR',
        direction: 'paid',
        description: 'To Max',
      },
      {
        line: 2,
        date: '2026-03-04',
        amount: 300,
        currency: 'EUR',
        direction: 'received',
        description: 'Bisq',
      },
    ]);
  });

  it('prefers a signed amount over a number in the purpose', () => {
    const [row] = parsePastedRows('03.03.2026 Order 123 -500,00').rows;
    expect(row).toMatchObject({ amount: 500, direction: 'paid', description: 'Order 123' });
  });

  it('reads semicolon rows with a currency column and a German direction word', () => {
    const [row] = parsePastedRows('2026-03-05;250,00;USD;Haben').rows;
    expect(row).toMatchObject({ amount: 250, currency: 'USD', direction: 'received' });
    expect(row.warnings).toBeUndefined();
  });

  it('uses the default currency and direction from the options', () => {
    const [row] = parsePastedRows('05.03.2026\t80', {
      currency: 'CHF',
      direction: 'received',
    }).rows;
    expect(row).toMatchObject({ amount: 80, currency: 'CHF', direction: 'received' });
  });

  it('skips unsupported currencies, zero amounts and lines without an amount', () => {
    const result = parsePastedRows('03.03.2026\t-10 PLN\n04.03.2026\t0,00\n05.03.2026\tno amount');
    expect(result.rows).toEqual([]);
    expect(result.skipped).toEqual([
      { line: 1, reason: 'Currency "PLN" is not supported' },
      { line: 2, reason: 'Zero amount' },
      { line: 3, reason: 'No amount' },
    ]);
  });

  it('removes IBANs from the text beside a row', () => {
    const [row] = parsePastedRows('03.03.2026\t-50,00\tSeller DE89 3704 0044 0532 0130 00').rows;
    expect(row.description).toBe('Seller [IBAN]');
  });

  it('keeps no balance, BIC or lowercase IBAN in a kept note', () => {
    const result = parsePastedRows(
      [
        '15.03.2026\t-500,00\tEUR\tRoboSats\tCOBADEFFXXX\t12.345,67',
        '16.03.2026\t-200,00\tEUR\tPeach BIC DEUTDEFF de89370400440532013000',
      ].join('\n'),
    );
    expect(result.rows.map((row) => row.amount)).toEqual([500, 200]);
    const payments = paymentsFromTickedRows(
      result,
      result.rows.map((row) => ({ line: row.line, note: row.description })),
    );
    expect(payments.map((payment) => payment.note)).toEqual(['RoboSats', 'Peach [BIC] [IBAN]']);
    for (const payment of payments)
      expect(JSON.stringify(payment)).not.toMatch(/12\.345|COBADEFF|DEUTDEFF|370400/i);
  });
});
