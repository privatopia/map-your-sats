import { afterEach, describe, expect, it, vi } from 'vitest';
import { paymentsFromTickedRows } from './bankRows';
import { decodeBankFile } from './decode';
import { BANK_FIXTURES, fixtureBytes, NEVER_KEPT } from './fixtures.test-helpers';
import { detectBankFormat, readBankFile, readBankText } from './registry';
import { parseRevolutStatement } from './revolut';

const ids = () => {
  let next = 0;
  return () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;
};

describe('ticked rows', () => {
  const result = parseRevolutStatement(
    decodeBankFile(fixtureBytes('revolut-personal-statement.csv')),
  );

  it('keeps only the ticked rows, in file order, without the statement text', () => {
    const payments = paymentsFromTickedRows(
      result,
      [{ line: 3, note: 'Bisq Easy trade', platform: ' Bisq Easy ' }, { line: 2 }],
      ids(),
    );
    expect(payments).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000001',
        date: '2026-03-02T08:14:05.000Z',
        amount: 1200,
        currency: 'EUR',
        direction: 'received',
        source: 'revolut-csv',
        status: 'open',
      },
      {
        id: '00000000-0000-4000-8000-000000000002',
        date: '2026-03-03T19:42:12.000Z',
        amount: 500,
        currency: 'EUR',
        direction: 'paid',
        platform: 'Bisq Easy',
        note: 'Bisq Easy trade',
        source: 'revolut-csv',
        status: 'open',
      },
    ]);
    const json = JSON.stringify(payments);
    for (const name of ['Erika', 'Mustermann', 'Bakery', 'Jane']) expect(json).not.toContain(name);
  });

  it('keeps the statement text only when the user leaves it as the note, without an IBAN', () => {
    const [payment] = paymentsFromTickedRows(
      result,
      [{ line: 3, note: 'To Max Mustermann DE89 3704 0044 0532 0130 00' }],
      ids(),
    );
    expect(payment.note).toBe('To Max Mustermann [IBAN]');
  });

  it('saves nothing when nothing is ticked', () => {
    expect(paymentsFromTickedRows(result, [], ids())).toEqual([]);
  });
});

describe('bank file reader', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['camt053-001-08.xml', 'camt053'],
    ['revolut-personal-statement.csv', 'revolut'],
    ['n26-2023plus.csv', 'preset'],
    ['volksbank-atruvia.csv', 'preset'],
  ] as const)('detects %s', (file, kind) => {
    expect(detectBankFormat(decodeBankFile(fixtureBytes(file)))?.kind).toBe(kind);
  });

  it('asks for a mapping when no format knows the file, and reads it with one', () => {
    const csv = 'When;How much;Who\n03.03.2026;-500,00;Seller';
    expect(detectBankFormat(csv)).toBeUndefined();
    expect(readBankText(csv)).toBeUndefined();
    const result = readBankText(csv, {
      mapping: { date: 'When', amount: 'How much', counterparty: 'Who', decimal: ',' },
    });
    expect(result?.rows).toEqual([
      {
        line: 2,
        date: '2026-03-03',
        amount: 500,
        currency: 'EUR',
        direction: 'paid',
        description: 'Seller',
      },
    ]);
  });

  it('reads every sample locally, without a request and without account data', () => {
    const fetch = vi.fn(() => Promise.reject(new Error('no network in tests')));
    vi.stubGlobal('fetch', fetch);
    for (const file of BANK_FIXTURES) {
      const result = readBankFile(fixtureBytes(file), { timeZone: 'Europe/Berlin' });
      expect(result?.rows.length, file).toBeGreaterThan(0);
      const json = JSON.stringify(result);
      for (const value of NEVER_KEPT) expect(json, file).not.toContain(value);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('decodes UTF-8 with a byte order mark and falls back to Windows-1252', () => {
    expect(decodeBankFile(new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0xc3, 0xa4]))).toBe('aä');
    expect(decodeBankFile(new Uint8Array([0x45, 0x6d, 0x70, 0x66, 0xe4, 0x6e, 0x67, 0x80]))).toBe(
      'Empfäng€',
    );
  });
});
