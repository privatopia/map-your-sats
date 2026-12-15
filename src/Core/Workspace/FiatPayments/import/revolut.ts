// Revolut personal account statement, "Excel" option (a CSV file, one per currency account).
// Format not checked against a real file; columns from public parsers written against real
// exports: Type, Product, Started Date, Completed Date, Description, Amount, Fee, Currency,
// State, Balance. Comma separated, dot decimal, signed amounts (negative is money out), times
// `YYYY-MM-DD HH:MM:SS` in the app's local time without a zone.
//
// Only completed rows are offered. Balance is never read. Description names the counterparty
// ("To NAME", "Payment from NAME") and is offered only as a note suggestion.

import { fiatCurrency, parseCents } from '../../Trades/import/amounts';
import { detectDelimiter, hasHeaders, readCsvTable } from '../../Trades/import/csv';
import { parseTimestamp } from '../../Trades/import/dates';
import { BankRowCollector, signedCents, type BankImportResult } from './bankRows';

const REQUIRED = [
  'Type',
  'Started Date',
  'Completed Date',
  'Description',
  'Amount',
  'Currency',
  'State',
] as const;

export const REVOLUT_FORMAT = 'revolut-personal';

export function isRevolutStatement(text: string): boolean {
  return hasHeaders(text, REQUIRED);
}

export interface BankParseOptions {
  /** IANA zone of times written without one (Revolut, most bank CSVs); UTC when absent. */
  timeZone?: string;
}

export function parseRevolutStatement(
  text: string,
  options: BankParseOptions = {},
): BankImportResult {
  const out = new BankRowCollector();
  const table = readCsvTable(text, REQUIRED, detectDelimiter(text));
  if (!table) {
    out.skip(1, 'Not a Revolut statement: columns missing');
    return out.result('revolut-csv', REVOLUT_FORMAT);
  }
  for (const row of table.rows)
    out.row(row.line, () => {
      const state = row.get('State').toUpperCase();
      if (state !== 'COMPLETED')
        return out.skip(row.line, state ? `Not completed (${state})` : 'No state');
      const dateCell = row.get('Completed Date') || row.get('Started Date');
      const date = parseTimestamp(dateCell, { timeZone: options.timeZone });
      if (!date) return out.skip(row.line, `Date "${dateCell}" not recognised`);
      const code = row.get('Currency');
      const currency = fiatCurrency(code);
      if (!currency) return out.skip(row.line, `Currency "${code}" is not supported`);
      const cents = parseCents(row.get('Amount'), '.');
      if (cents === undefined) return out.skip(row.line, 'Amount not recognised');
      if (cents === 0) return out.skip(row.line, 'Zero amount');
      const warnings: string[] = [];
      const fee = parseCents(row.get('Fee'), '.');
      if (fee) warnings.push(`Revolut fee of ${Math.abs(fee) / 100} ${currency} not included`);
      const type = row.get('Type');
      const description = [
        type && type !== 'TRANSFER' && type !== 'TOPUP' ? type : '',
        row.get('Description'),
      ]
        .filter(Boolean)
        .join(': ');
      out.add({
        line: row.line,
        date,
        currency,
        ...signedCents(cents),
        description,
        warnings,
      });
    });
  return out.result('revolut-csv', REVOLUT_FORMAT);
}
