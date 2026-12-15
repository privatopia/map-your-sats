// Rows pasted from online banking or a spreadsheet. Each line needs a date and an amount; a
// currency code, a direction word and free text are optional. A negative amount is money out
// (paid), a positive one money in (received); an unsigned amount without a direction word takes
// the default direction and is flagged. Lines without a date, such as a header, are skipped.

import { currencyInAmount, fiatCurrency, parseCents } from '../../Trades/import/amounts';
import { parseCsv, type CsvDelimiter } from '../../Trades/import/csv';
import { detectDateOrder, parseTimestamp } from '../../Trades/import/dates';
import { isBicShaped, type FiatCurrency, type FiatPaymentDirection } from '../fiatPayments';
import { expandTwoDigitYear } from './bankCsv';
import { BankRowCollector, type BankImportResult } from './bankRows';

export const MAX_PASTE_CHARS = 500_000;
const MAX_PASTE_LINES = 5_000;

export interface PasteOptions {
  /** Currency of lines that name none; EUR when absent. */
  currency?: FiatCurrency;
  /** Direction of an unsigned amount without a direction word; `paid` when absent. */
  direction?: FiatPaymentDirection;
  /** IANA zone of times written without one; UTC when absent. */
  timeZone?: string;
}

const DATE_LIKE = /^(\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{2,4})(?![\d])/;
const TIME_LIKE = /^\d{1,2}:\d{2}(:\d{2})?$/;
const AMOUNT_LIKE =
  /^[+\-−]?\s*(?:€|\$|£|[A-Z]{3})?\s*[+\-−]?\d[\d.,'\u00a0 ]*(?:\s*(?:€|\$|£|[A-Z]{3}))?$/i;
/** A three-letter code before or after the number of an amount cell ("-10 PLN", "USD 25"). */
const CODE_IN_AMOUNT = /^[+\-−]?\s*([A-Z]{3})|([A-Z]{3})\s*$/i;
const MONEY_MARK = /[+\-−]|[.,]\d{2}$|€|\$|£|[A-Z]{3}/i;
const PAID_WORD = /^(paid|out|outgoing|debit|dbit|soll|ausgang|lastschrift|bezahlt)$/i;
const RECEIVED_WORD = /^(received|in|incoming|credit|crdt|haben|eingang|gutschrift|erhalten)$/i;

/** The delimiter of pasted rows: tab (spreadsheets), semicolon, comma between fields, else
 * whitespace. A comma between two digits is a decimal comma, not a delimiter. */
function pasteDelimiter(lines: readonly string[]): CsvDelimiter | 'space' {
  if (lines.some((line) => line.includes('\t'))) return '\t';
  if (lines.some((line) => line.includes(';'))) return ';';
  if (lines.every((line) => /,(?!\d)|(?<!\d),/.test(line))) return ',';
  return 'space';
}

function splitLine(line: string, delimiter: CsvDelimiter | 'space'): string[] {
  if (delimiter === 'space') return line.trim().split(/\s+/);
  return (parseCsv(line, delimiter)[0]?.cells ?? []).map((cell) => cell.trim());
}

export function parsePastedRows(text: string, options: PasteOptions = {}): BankImportResult {
  if (text.length > MAX_PASTE_CHARS) throw new Error('The pasted text is too long.');
  const out = new BankRowCollector();
  const lines = text
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .map((content, index) => ({ line: index + 1, content }))
    .filter(({ content }) => content.trim());
  if (lines.length > MAX_PASTE_LINES) throw new Error(`Paste at most ${MAX_PASTE_LINES} rows.`);
  const delimiter = pasteDelimiter(lines.map(({ content }) => content));
  const split = lines.map(({ line, content }) => ({ line, cells: splitLine(content, delimiter) }));
  const dateOrder =
    detectDateOrder(
      split.flatMap(({ cells }) =>
        cells.filter((cell) => DATE_LIKE.test(cell)).map(expandTwoDigitYear),
      ),
    ) ?? 'dmy';
  for (const { line, cells } of split)
    out.row(line, () => {
      const used = new Set<number>();
      let date: string | undefined;
      for (let index = 0; index < cells.length && !date; index++) {
        if (!DATE_LIKE.test(cells[index])) continue;
        const withTime = TIME_LIKE.test(cells[index + 1] ?? '');
        const cell = withTime ? `${cells[index]} ${cells[index + 1]}` : cells[index];
        date = parseTimestamp(expandTwoDigitYear(cell), {
          monthFirst: dateOrder === 'mdy',
          timeZone: options.timeZone,
        });
        if (date) {
          used.add(index);
          if (withTime) used.add(index + 1);
        }
      }
      if (!date) return out.skip(line, 'No date');
      let cents: number | undefined;
      let currencyCode: string | undefined;
      // A signed amount, one with cents or one with a currency wins over a bare number, which
      // may be part of the purpose ("Order 123").
      for (const strict of [true, false])
        for (let index = 0; index < cells.length && cents === undefined; index++) {
          const cell = cells[index];
          if (used.has(index) || DATE_LIKE.test(cell) || !AMOUNT_LIKE.test(cell)) continue;
          if (strict && !MONEY_MARK.test(cell)) continue;
          cents = parseCents(cell, 'auto');
          if (cents === undefined) continue;
          used.add(index);
          const code = CODE_IN_AMOUNT.exec(cell);
          currencyCode = (code?.[1] ?? code?.[2])?.toUpperCase() ?? currencyInAmount(cell);
        }
      if (cents === undefined) return out.skip(line, 'No amount');
      if (cents === 0) return out.skip(line, 'Zero amount');
      let word: FiatPaymentDirection | undefined;
      cells.forEach((cell, index) => {
        if (used.has(index)) return;
        if (!currencyCode && fiatCurrency(cell)) {
          currencyCode = cell;
          used.add(index);
        } else if (!word && PAID_WORD.test(cell)) {
          word = 'paid';
          used.add(index);
        } else if (!word && RECEIVED_WORD.test(cell)) {
          word = 'received';
          used.add(index);
        }
      });
      const currency = currencyCode ? fiatCurrency(currencyCode) : (options.currency ?? 'EUR');
      if (!currency) return out.skip(line, `Currency "${currencyCode}" is not supported`);
      const warnings: string[] = [];
      let direction: FiatPaymentDirection;
      if (cents < 0) direction = 'paid';
      else if (word) direction = word;
      else {
        direction = options.direction ?? 'paid';
        warnings.push(`No sign or direction: read as ${direction}`);
      }
      out.add({
        line,
        date,
        amount: Math.abs(cents) / 100,
        currency,
        direction,
        // Further amounts (a balance) and a BIC on its own are account data, not text.
        description: cells
          .filter(
            (cell, index) =>
              !used.has(index) &&
              cell &&
              !(AMOUNT_LIKE.test(cell) && MONEY_MARK.test(cell)) &&
              !isBicShaped(cell),
          )
          .join(' '),
        warnings,
      });
    });
  return out.result('paste', 'paste');
}
