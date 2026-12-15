import { describe, expect, it } from 'vitest';
import { decodeBankFile } from './decode';
import { fixtureBytes, NEVER_KEPT } from './fixtures.test-helpers';
import { isRevolutStatement, parseRevolutStatement } from './revolut';

const text = decodeBankFile(fixtureBytes('revolut-personal-statement.csv'));

describe('Revolut personal statement', () => {
  it('offers completed rows only, signed by direction, dated by completion', () => {
    expect(isRevolutStatement(text)).toBe(true);
    const result = parseRevolutStatement(text);
    expect(result.source).toBe('revolut-csv');
    expect(result.rows).toEqual([
      {
        line: 2,
        date: '2026-03-02T08:14:05.000Z',
        amount: 1200,
        currency: 'EUR',
        direction: 'received',
        description: 'Payment from Erika Beispiel',
      },
      {
        line: 3,
        date: '2026-03-03T19:42:12.000Z',
        amount: 500,
        currency: 'EUR',
        direction: 'paid',
        description: 'To Max Mustermann',
      },
      {
        line: 4,
        date: '2026-03-05T09:30:20.000Z',
        amount: 4.2,
        currency: 'EUR',
        direction: 'paid',
        description: 'CARD_PAYMENT: Example Bakery',
      },
      {
        line: 5,
        date: '2026-03-06T21:05:10.000Z',
        amount: 250,
        currency: 'EUR',
        direction: 'paid',
        description: 'To Jane Example',
      },
      {
        line: 6,
        date: '2026-03-07T10:00:01.000Z',
        amount: 100,
        currency: 'EUR',
        direction: 'paid',
        description: 'EXCHANGE: Exchanged to CHF',
        warnings: ['Revolut fee of 0.5 EUR not included'],
      },
    ]);
    expect(result.skipped).toEqual([
      { line: 7, reason: 'Not completed (PENDING)' },
      { line: 8, reason: 'Not completed (REVERTED)' },
    ]);
  });

  it('reads the times in the given zone', () => {
    const result = parseRevolutStatement(text, { timeZone: 'Europe/Berlin' });
    expect(result.rows[1].date).toBe('2026-03-03T18:42:12.000Z');
  });

  it('never carries the balance column', () => {
    const json = JSON.stringify(parseRevolutStatement(text));
    for (const value of NEVER_KEPT) expect(json).not.toContain(value);
  });

  it('falls back to the start date and skips unsupported currencies', () => {
    const csv = [
      'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance',
      'TRANSFER,Current,2026-04-01 10:00:00,,To Seller,-80.00,0.00,EUR,COMPLETED,10.00',
      'TRANSFER,Current,2026-04-02 10:00:00,2026-04-02 10:00:01,To Seller,-80.00,0.00,PLN,COMPLETED,10.00',
      'TRANSFER,Current,2026-04-03 10:00:00,2026-04-03 10:00:01,Zero,0.00,0.00,EUR,COMPLETED,10.00',
    ].join('\n');
    const result = parseRevolutStatement(csv);
    expect(result.rows.map((row) => [row.line, row.date, row.amount])).toEqual([
      [2, '2026-04-01T10:00:00.000Z', 80],
    ]);
    expect(result.skipped).toEqual([
      { line: 3, reason: 'Currency "PLN" is not supported' },
      { line: 4, reason: 'Zero amount' },
    ]);
  });

  it('does not take other CSV files', () => {
    expect(isRevolutStatement(decodeBankFile(fixtureBytes('n26-2023plus.csv')))).toBe(false);
  });
});
