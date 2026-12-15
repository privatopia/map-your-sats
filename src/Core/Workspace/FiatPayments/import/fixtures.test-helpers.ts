// Synthetic bank exports in tests/fixtures/bank-statements. Every name, IBAN and reference is
// made up.
import { readFileSync } from 'node:fs';

export const BANK_FIXTURES = [
  'camt053-001-08.xml',
  'dkb-giro-2023plus.csv',
  'ing-de-umsatzanzeige.csv',
  'n26-2023plus.csv',
  'revolut-personal-statement.csv',
  'sparkasse-csv-camt-v2.csv',
  'volksbank-atruvia.csv',
] as const;

export type BankFixture = (typeof BANK_FIXTURES)[number];

export const fixtureBytes = (name: BankFixture): Uint8Array =>
  readFileSync(new URL(`../../../../../tests/fixtures/bank-statements/${name}`, import.meta.url));

/** Values from the statement headers, balances and account columns that must never reach a
 * row or a saved payment. */
export const NEVER_KEPT = [
  'DE00',
  'TESTDEFF',
  'Testkunde',
  '1234.56',
  '1.234,56',
  '1734.56',
  '1.734,56',
  '2435.06',
  '1250',
  '745.8',
  '395.3',
];
