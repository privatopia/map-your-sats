// Strike importer adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker)
// @ f7c63dfa, src/app/api/transactions/import/parsers/strike.ts.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// Two statement layouts:
// - A (older): Transaction ID, Time (UTC), Status, Transaction Type, Amount EUR, Fee EUR,
//   Amount BTC, Fee BTC, Description, Exchange Rate, Transaction Hash
// - B (newer): Reference, Date & Time (UTC), Transaction Type, Amount EUR, Fee EUR, Amount BTC,
//   Fee BTC, BTC Price, Cost Basis (EUR), Destination, Description, Transaction Hash, Note
// The fiat columns are named after the account currency (Amount USD, Fee GBP, ...).
// Layout B as the Activity export writes it has numeric dates, month first (`8/22/2026 9:39`).
// The month-first reading and the target order rows follow Kassiber's Strike importer
// (https://github.com/bitcoinaustria/kassiber @ 7a0a2dbf, crates/wallets/src/file_import/strike.rs,
// MIT License, Copyright (c) 2026 Bitcoin Austria).

import type { TradeImporter } from '../tradeDraft';
import { parseCents, parseSats, satsTimesPrice } from './amounts';
import { headerCandidates, readCsvTable, type CsvRow } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isTxid } from './drafts';

const REQUIRED = ['transaction type', 'amount btc', 'fee btc'];

/** The reason on every row of a file whose numeric dates read both ways. */
export const STRIKE_DATE_ORDER_UNCLEAR =
  'The file does not show whether its dates are month or day first';

const NUMERIC_DATE = /^\s*(\d{1,2})\/(\d{1,2})\/\d{4}\b/;

const monotone = (times: readonly number[]) =>
  times.every((time) => Number.isFinite(time)) &&
  (times.every((time, i) => i === 0 || time >= times[i - 1]) ||
    times.every((time, i) => i === 0 || time <= times[i - 1]));

/**
 * Whether the numeric dates of a file are month first: `undefined` when the file has none, `null`
 * when it does not show. A first part above 12 is a day, a second part above 12 is a day; with
 * neither, the export's time order decides when only one reading keeps the rows in order. A file
 * with both, or with no evidence, is never read by assumption.
 */
function monthFirstDates(values: readonly string[]): boolean | null | undefined {
  const dates = values.filter((value) => NUMERIC_DATE.test(value));
  if (!dates.length) return undefined;
  let dayFirst = false;
  let monthFirst = false;
  for (const value of dates) {
    const [, first, second] = NUMERIC_DATE.exec(value)!;
    if (+first > 12) dayFirst = true;
    if (+second > 12) monthFirst = true;
  }
  if (dayFirst !== monthFirst) return monthFirst;
  if (dayFirst) return null;
  if (dates.every((value) => NUMERIC_DATE.exec(value)![1] === NUMERIC_DATE.exec(value)![2]))
    return true;
  const ordered = (first: boolean) =>
    monotone(dates.map((value) => Date.parse(parseTimestamp(value, { monthFirst: first }) ?? '')));
  const asMonthFirst = ordered(true);
  return asMonthFirst !== ordered(false) ? asMonthFirst : null;
}

/** The account currency from an "Amount EUR" style header. */
function strikeCurrency(headers: string[]): string | undefined {
  for (const header of headers) {
    const match = /^amount ([a-z]{3})$/.exec(header);
    if (match && match[1] !== 'btc') return match[1].toUpperCase();
  }
  return undefined;
}

export const strikeImporter: TradeImporter = {
  id: 'strike',
  label: 'Strike',
  detect: (text) =>
    headerCandidates(text).some(
      (cells) => REQUIRED.every((name) => cells.includes(name)) && !!strikeCurrency(cells),
    ),
  parse(text) {
    const out = new ImportCollector('strike');
    const table = readCsvTable(text, REQUIRED);
    const currency = strikeCurrency(table?.headers ?? []) ?? '';
    const amountColumn = `amount ${currency.toLowerCase()}`;
    const feeColumn = `fee ${currency.toLowerCase()}`;
    const rows = table?.rows ?? [];
    const dateOf = (row: CsvRow) => row.get('time (utc)', 'date & time (utc)');
    const monthFirst = monthFirstDates(rows.map(dateOf));
    if (monthFirst === null) {
      for (const row of rows) out.skip(row.line, STRIKE_DATE_ORDER_UNCLEAR);
      return out.result();
    }
    for (const row of rows)
      out.row(row.line, () => {
        if (row.get('status').toLowerCase() === 'reversed')
          return out.skip(row.line, 'Reversed transaction');
        const type = row.get('transaction type').toLowerCase();
        const description = row.get('description').toLowerCase();
        const sats = parseSats(row.get('amount btc')) ?? 0;
        const cents = parseCents(row.get(amountColumn)) ?? 0;
        const price = parseCents(row.get('exchange rate', 'btc price'));
        const occurredAt = parseTimestamp(dateOf(row), { monthFirst: !!monthFirst }) ?? '';
        const externalRef = row.get('transaction id', 'reference') || undefined;
        const hash = row.get('transaction hash');
        const note = row.get('note') || undefined;
        const base = { externalRef, occurredAt, sats: Math.abs(sats) };

        if (type === 'deposit' || type === 'withdrawal')
          if (!sats) return out.skip(row.line, `Fiat ${type}`);
        if ((type === 'send' || type === 'withdrawal') && sats < 0) {
          out.add(row.line, {
            ...base,
            kind: 'withdrawal',
            txid: isTxid(hash) ? hash.toLowerCase() : undefined,
            address: row.get('destination') || undefined,
            ...amounts({}, feeFields(row.get('fee btc'), 'BTC'), note),
          });
          return;
        }
        if ((type === 'receive' || type === 'deposit') && sats > 0) {
          out.add(row.line, {
            ...base,
            kind: 'deposit',
            txid: isTxid(hash) ? hash.toLowerCase() : undefined,
            note: hash ? note : (note ?? 'Lightning'),
          });
          return;
        }
        if (cents < 0 && !sats && description.includes('initiated target order'))
          return out.skip(row.line, 'Target order placed; the executed order is imported');
        if (cents > 0 && (description.includes('cancelled') || description.includes('expired')))
          return out.skip(row.line, 'Target order refund');
        if (sats > 0 && !cents && description.includes('executed target order')) {
          out.add(row.line, {
            ...base,
            kind: 'buy',
            ...amounts(
              fiatFields(price ? satsTimesPrice(sats, price) : 0, currency),
              {},
              'Target order',
            ),
          });
          return;
        }
        if ((cents < 0 && sats > 0) || (cents > 0 && sats < 0)) {
          out.add(row.line, {
            ...base,
            kind: sats > 0 ? 'buy' : 'sell',
            ...amounts(fiatFields(cents, currency), feeFields(row.get(feeColumn), currency), note),
          });
          return;
        }
        out.skip(row.line, `Strike ${type || 'entry'} is not a trade`);
      });
    return out.result();
  },
};
