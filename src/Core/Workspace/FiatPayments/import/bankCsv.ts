// Bank CSV exports read through a column mapping, with presets for the German layouts found in
// public parsers. The banks publish no column documentation: every preset is community-sourced
// and not checked against a real file, so the preview must be checked.
//
// The reader reuses the trade import's CSV, number and date helpers. It adds what bank files
// need: a header below a preamble (DKB, ING), two-digit years (DKB, Sparkasse), a status column
// with unbooked rows, payer and payee in separate columns (DKB) and a header name used twice
// (ING's "Währung").
//
// A mapping has no field for an IBAN, BIC or balance, so those columns are never read.

import type { FiatCurrency } from '../fiatPayments';
import { fiatCurrency, parseCents } from '../../Trades/import/amounts';
import {
  detectDelimiter,
  normalizeHeader,
  parseCsv,
  type CsvRecord,
} from '../../Trades/import/csv';
import { detectDateOrder, parseTimestamp, type DateOrder } from '../../Trades/import/dates';
import { valueKey, type DecimalStyle } from '../../Trades/import/mapped';
import { BankRowCollector, signedCents, type BankImportResult } from './bankRows';

/** How the columns of a bank CSV map onto a payment row. Column names are header texts. */
export interface BankCsvMapping {
  /** Booking date. */
  date: string;
  /** Signed amount: negative is money out (paid), positive money in (received). */
  amount: string;
  currency?: string;
  /** Currency of every row without a currency column; EUR when absent. */
  fixedCurrency?: FiatCurrency;
  /** The bank's reference for the row, kept to find it again on a re-import. */
  reference?: string;
  /** Name of the other party in both directions. */
  counterparty?: string;
  /** Name of the party paid, for rows that left the account (DKB). */
  payee?: string;
  /** Name of the party who paid, for rows that came in (DKB). */
  payer?: string;
  /** Purpose or remittance text. */
  purpose?: string;
  /** Column telling booked from pending rows. */
  status?: string;
  /** Values of `status` (as `valueKey`) that mark a booked row; other rows are skipped. */
  bookedValues?: string[];
  decimal: DecimalStyle;
  /** Order of numeric dates; detected from the file when absent. */
  dateOrder?: DateOrder;
}

export interface BankCsvPreset {
  id: string;
  label: string;
  /** Headers that identify the layout; all must be in one row. */
  headers: readonly string[];
  mapping: BankCsvMapping;
}

/**
 * Layouts from open-source parsers written against real exports (beancount-n26, dkb2homebank,
 * budgie, RechnungsFee, go-homebank-csv). More specific layouts come first.
 */
export const BANK_CSV_PRESETS: readonly BankCsvPreset[] = [
  {
    id: 'n26',
    label: 'N26',
    headers: ['Booking Date', 'Partner Name', 'Amount (EUR)'],
    mapping: {
      date: 'Booking Date',
      amount: 'Amount (EUR)',
      fixedCurrency: 'EUR',
      counterparty: 'Partner Name',
      purpose: 'Payment Reference',
      decimal: '.',
      dateOrder: 'ymd',
    },
  },
  {
    id: 'n26-legacy',
    label: 'N26 (before 2023)',
    headers: ['Date', 'Payee', 'Amount (EUR)'],
    mapping: {
      date: 'Date',
      amount: 'Amount (EUR)',
      fixedCurrency: 'EUR',
      counterparty: 'Payee',
      purpose: 'Payment reference',
      decimal: '.',
      dateOrder: 'ymd',
    },
  },
  {
    id: 'dkb',
    label: 'DKB',
    headers: ['Buchungsdatum', 'Zahlungspflichtige*r', 'Zahlungsempfänger*in', 'Betrag (€)'],
    mapping: {
      date: 'Buchungsdatum',
      amount: 'Betrag (€)',
      fixedCurrency: 'EUR',
      payee: 'Zahlungsempfänger*in',
      payer: 'Zahlungspflichtige*r',
      purpose: 'Verwendungszweck',
      reference: 'Kundenreferenz',
      status: 'Status',
      bookedValues: ['gebucht'],
      decimal: ',',
      dateOrder: 'dmy',
    },
  },
  {
    id: 'dkb-legacy',
    label: 'DKB (before 2023)',
    headers: ['Buchungstag', 'Auftraggeber / Begünstigter', 'Betrag (EUR)'],
    mapping: {
      date: 'Buchungstag',
      amount: 'Betrag (EUR)',
      fixedCurrency: 'EUR',
      counterparty: 'Auftraggeber / Begünstigter',
      purpose: 'Verwendungszweck',
      decimal: ',',
      dateOrder: 'dmy',
    },
  },
  {
    id: 'ing',
    label: 'ING',
    headers: ['Buchung', 'Auftraggeber/Empfänger', 'Betrag'],
    mapping: {
      date: 'Buchung',
      amount: 'Betrag',
      currency: 'Währung',
      counterparty: 'Auftraggeber/Empfänger',
      purpose: 'Verwendungszweck',
      decimal: ',',
      dateOrder: 'dmy',
    },
  },
  {
    id: 'sparkasse',
    label: 'Sparkasse (CSV-CAMT V2)',
    headers: ['Auftragskonto', 'Buchungstag', 'Beguenstigter/Zahlungspflichtiger', 'Betrag'],
    mapping: {
      date: 'Buchungstag',
      amount: 'Betrag',
      currency: 'Waehrung',
      counterparty: 'Beguenstigter/Zahlungspflichtiger',
      purpose: 'Verwendungszweck',
      reference: 'Kundenreferenz (End-to-End)',
      status: 'Info',
      bookedValues: ['umsatz gebucht'],
      decimal: ',',
      dateOrder: 'dmy',
    },
  },
  {
    id: 'volksbank',
    label: 'Volksbank / Raiffeisenbank (Atruvia)',
    headers: ['Buchungstag', 'Name Zahlungsbeteiligter', 'Betrag'],
    mapping: {
      date: 'Buchungstag',
      amount: 'Betrag',
      currency: 'Waehrung',
      counterparty: 'Name Zahlungsbeteiligter',
      purpose: 'Verwendungszweck',
      decimal: ',',
      dateOrder: 'dmy',
    },
  },
];

const HEADER_SCAN_RECORDS = 40;
const HEADER_SCAN_CHARS = 16_384;

/** The first records of a file, normalized, for finding a header below a preamble. */
function leadingRecords(text: string): CsvRecord[] {
  const head = text.slice(0, HEADER_SCAN_CHARS);
  const cut = head.length < text.length ? head.slice(0, head.lastIndexOf('\n') + 1) : head;
  return parseCsv(cut, detectDelimiter(cut)).slice(0, HEADER_SCAN_RECORDS);
}

const hasAll = (cells: readonly string[], wanted: readonly string[]) =>
  wanted.every((name) => cells.includes(normalizeHeader(name)));

/** The preset whose headers appear in one of the first rows of `text`. */
export function detectBankPreset(text: string): BankCsvPreset | undefined {
  const rows = leadingRecords(text).map((record) => record.cells.map(normalizeHeader));
  return BANK_CSV_PRESETS.find((preset) => rows.some((cells) => hasAll(cells, preset.headers)));
}

const DATE_HEADER = /^(buchungs?datum|buchungstag|buchung|booking date|date|datum|completed date)$/;
const AMOUNT_HEADER = /^(betrag|amount|umsatz)( \((eur|€)\))?$/;

/**
 * The header row of a bank CSV, found below any preamble: the first row with a date-like and an
 * amount-like header, else the first row. Empty cells are dropped.
 */
export function bankCsvHeaders(text: string): string[] {
  const records = leadingRecords(text);
  const header =
    records.find((record) => {
      const cells = record.cells.map(normalizeHeader);
      return (
        cells.some((cell) => DATE_HEADER.test(cell)) &&
        cells.some((cell) => AMOUNT_HEADER.test(cell))
      );
    }) ?? records[0];
  return header ? header.cells.map((cell) => cell.replace(/^﻿/, '').trim()).filter(Boolean) : [];
}

/** Headers of account numbers, bank codes and balances. Such a column is never read, also when
 * the user maps it, so its contents cannot reach a payment's reference or note. */
const ACCOUNT_DATA_HEADER =
  /\b(?:iban|bic|swift)\b|kontonummer|konto$|\bblz\b|bankleitzahl|saldo|balance|kontostand/;

export function isAccountDataHeader(header: string): boolean {
  return ACCOUNT_DATA_HEADER.test(normalizeHeader(header));
}

/** A first guess at the mapping of an unknown bank layout, for the user to correct. */
export function suggestBankMapping(headers: readonly string[]): BankCsvMapping {
  const taken = new Set<string>();
  const find = (pattern: RegExp, exclude = /^$/) => {
    const header = headers.find((candidate) => {
      const name = normalizeHeader(candidate);
      return !taken.has(candidate) && pattern.test(name) && !exclude.test(name);
    });
    if (header) taken.add(header);
    return header;
  };
  // Account numbers, balances and original amounts are never offered as a guess.
  const never = /iban|bic|swift|konto(nummer)?$|blz|saldo|balance|kontostand|ursprung|original/;
  return {
    date: find(DATE_HEADER) ?? find(/buchung|booking|datum|date/, /valuta|wert|value/) ?? '',
    amount: find(AMOUNT_HEADER) ?? find(/betrag|amount/, never) ?? '',
    currency: find(/^(währung|waehrung|currency)$/),
    fixedCurrency: 'EUR',
    reference: find(/kundenreferenz|end-to-end|referenznummer|reference id|transaction id/),
    counterparty: find(
      /name|empfänger|empfaenger|auftraggeber|begünstigter|beguenstigter|zahlungsbeteiligter|partner|payee|counterparty/,
      never,
    ),
    purpose: find(
      /verwendungszweck|payment reference|purpose|description|beschreibung|buchungstext/,
    ),
    decimal: 'auto',
  };
}

/** Index of each mapped column in the header row. A name used twice resolves to its first use,
 * except the currency, which takes the first use after the amount (ING lists the balance's
 * currency before it). */
function columnIndex(headers: readonly string[], name: string | undefined, after = -1): number {
  if (!name) return -1;
  const wanted = normalizeHeader(name);
  const positions = headers.flatMap((header, index) => (header === wanted ? [index] : []));
  return positions.find((index) => index > after) ?? positions[0] ?? -1;
}

/** `DD.MM.YY` with a two-digit year as `DD.MM.20YY`; other text unchanged. */
export function expandTwoDigitYear(cell: string): string {
  return cell.replace(
    /^(\d{1,2})([./-])(\d{1,2})\2(\d{2})(?!\d)/,
    (_, day: string, separator: string, month: string, year: string) =>
      `${day}${separator}${month}${separator}20${year}`,
  );
}

export interface BankCsvOptions {
  /** Format name for the result, such as the preset id. */
  format?: string;
  /** IANA zone of times written without one; UTC when absent. Dates stay calendar dates. */
  timeZone?: string;
}

/** Reads a bank CSV through `mapping`. */
export function parseBankCsv(
  text: string,
  mapping: BankCsvMapping,
  options: BankCsvOptions = {},
): BankImportResult {
  const out = new BankRowCollector();
  const format = options.format ?? 'mapped';
  const records = parseCsv(text, detectDelimiter(text));
  const headerAt = records.findIndex((record) =>
    hasAll(record.cells.map(normalizeHeader), [mapping.date, mapping.amount]),
  );
  if (!mapping.date || !mapping.amount || headerAt < 0) {
    out.skip(1, 'Mapped columns not found in the header');
    return out.result('mapped', format);
  }
  const headers = records[headerAt].cells.map(normalizeHeader);
  const amountAt = columnIndex(headers, mapping.amount);
  const textColumn = (name: string | undefined) =>
    name && isAccountDataHeader(name) ? -1 : columnIndex(headers, name);
  const at = {
    date: columnIndex(headers, mapping.date),
    amount: amountAt,
    currency: columnIndex(headers, mapping.currency, amountAt),
    reference: textColumn(mapping.reference),
    counterparty: textColumn(mapping.counterparty),
    payee: textColumn(mapping.payee),
    payer: textColumn(mapping.payer),
    purpose: textColumn(mapping.purpose),
    status: columnIndex(headers, mapping.status),
  };
  const rows = records.slice(headerAt + 1);
  const cell = (record: CsvRecord, index: number) => {
    const value = index < 0 ? '' : (record.cells[index] ?? '').trim();
    // A dash stands for an empty cell (N26 writes "-" for no payment reference).
    return /^[-\u2013\u2014]$/.test(value) ? '' : value;
  };
  const dateOrder =
    mapping.dateOrder ??
    detectDateOrder(rows.map((record) => expandTwoDigitYear(cell(record, at.date)))) ??
    'dmy';
  const booked = mapping.bookedValues?.length
    ? new Set(mapping.bookedValues.map(valueKey))
    : undefined;
  for (const record of rows)
    out.row(record.line, () => {
      if (booked && at.status >= 0) {
        const status = cell(record, at.status);
        if (!booked.has(valueKey(status)))
          return out.skip(record.line, status ? `Not booked (${status})` : 'Not booked');
      }
      const dateCell = cell(record, at.date);
      const date = parseTimestamp(expandTwoDigitYear(dateCell), {
        monthFirst: dateOrder === 'mdy',
        timeZone: options.timeZone,
      });
      if (!date)
        return out.skip(record.line, dateCell ? `Date "${dateCell}" not recognised` : 'No date');
      const amountCell = cell(record, at.amount);
      const cents = parseCents(amountCell, mapping.decimal);
      if (cents === undefined) return out.skip(record.line, 'No amount');
      if (cents === 0) return out.skip(record.line, 'Zero amount');
      const code = at.currency >= 0 ? cell(record, at.currency) : (mapping.fixedCurrency ?? 'EUR');
      const currency = fiatCurrency(code);
      if (!currency) return out.skip(record.line, `Currency "${code}" is not supported`);
      const { amount, direction } = signedCents(cents);
      const party =
        (direction === 'paid' ? cell(record, at.payee) : cell(record, at.payer)) ||
        cell(record, at.counterparty);
      const reference = cell(record, at.reference);
      out.add({
        line: record.line,
        date,
        amount,
        currency,
        direction,
        externalRef: reference && reference.toUpperCase() !== 'NOTPROVIDED' ? reference : undefined,
        description: [party, cell(record, at.purpose)].filter(Boolean).join(' · '),
      });
    });
  return out.result('mapped', format);
}

/** Reads a bank CSV with the preset that recognises its headers, if any. */
export function parseBankCsvWithPreset(
  text: string,
  options: Omit<BankCsvOptions, 'format'> = {},
): BankImportResult | undefined {
  const preset = detectBankPreset(text);
  return preset && parseBankCsv(text, preset.mapping, { ...options, format: preset.id });
}
