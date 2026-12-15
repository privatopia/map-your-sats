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
import { amounts, feeFields, fiatFields, ImportCollector, isTxid, joinNotes } from './drafts';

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

type SaleStage = 'instant' | 'initiated' | 'executed' | 'cancelled' | 'unknown';

/** Where a sale row stands in a target order's life, as its description says. */
function saleStage(description: string): SaleStage {
  const text = description.trim().toLowerCase();
  if (text.includes('cancel') || text.includes('expire')) return 'cancelled';
  if (!text.includes('target order') && !text.includes('limit order')) return 'instant';
  if (text.startsWith('initiated')) return 'initiated';
  if (text.startsWith('executed')) return 'executed';
  return 'unknown';
}

/** How a sale row of a target order books: as the sale with its reservation, or not at all. */
type TargetRole = { execution: CsvRow; reservation: CsvRow } | { skip: string };

/**
 * The Activity export books a target sale in two rows under one Reference: "Initiated target
 * order" reserves the bitcoin (its BTC amount with the fee in it, no fiat), then "Executed target
 * order" credits the fiat (no BTC) or "Cancelled/expired target order" returns the bitcoin. An
 * executed pair is one sale at the execution; an open or cancelled order moves nothing. Any
 * other set of sale rows under one Reference is reported, never guessed.
 */
function targetSaleRoles(rows: readonly CsvRow[], amountColumn: string) {
  const groups = new Map<string, CsvRow[]>();
  for (const row of rows) {
    const type = row.get('transaction type').toLowerCase();
    const reference = row.get('reference');
    if ((type === 'sale' || type === 'sell') && reference)
      groups.set(reference, [...(groups.get(reference) ?? []), row]);
  }
  const roles = new Map<CsvRow, TargetRole>();
  const legOf = (row: CsvRow) => ({
    row,
    btc: parseSats(row.get('amount btc')) ?? 0,
    cash: parseCents(row.get(amountColumn)) ?? 0,
    stage: saleStage(row.get('description')),
  });
  const classifyGroup = (members: readonly CsvRow[]) => {
    const legs = members.map(legOf);
    if (legs.every((leg) => leg.stage === 'instant')) return;
    const reserves = (leg: (typeof legs)[number]) =>
      leg.stage === 'initiated' && leg.btc < 0 && !leg.cash;
    const skipAll = (reason: string) => {
      for (const leg of legs) roles.set(leg.row, { skip: reason });
    };
    if (legs.length === 1) {
      const [leg] = legs;
      skipAll(
        reserves(leg)
          ? 'Open target order; its bitcoin is still in the account'
          : leg.stage === 'executed'
            ? 'Executed target order without the row that reserved its bitcoin'
            : 'Target order row not recognised',
      );
      return;
    }
    const reservation = legs.length === 2 ? legs.find(reserves) : undefined;
    const then = legs.find((leg) => leg !== reservation);
    if (!reservation || !then) {
      skipAll('Target order rows not recognised');
      return;
    }
    if (then.stage === 'cancelled' && then.btc === -reservation.btc && !then.cash) {
      skipAll('Cancelled target order');
      return;
    }
    if (
      then.stage === 'executed' &&
      !then.btc &&
      then.cash > 0 &&
      !parseSats(then.row.get('fee btc'))
    ) {
      roles.set(then.row, { execution: then.row, reservation: reservation.row });
      roles.set(reservation.row, { skip: 'Target order reservation; booked with its execution' });
      return;
    }
    skipAll('Target order rows not recognised');
  };
  for (const members of groups.values()) {
    try {
      classifyGroup(members);
    } catch (error) {
      // A malformed amount in one group is reported on its rows, as `ImportCollector.row` does.
      const skip = error instanceof Error ? error.message : 'Target order rows not recognised';
      for (const row of members) roles.set(row, { skip });
    }
  }
  return roles;
}

/** Strike rounds amount, fee and price to cents; a figure this close is the bitcoin's worth. */
const PRICE_TOLERANCE_CENTS = 2;

/**
 * The fiat amount before the fee, in cents. A buy's amount is read as paid before its fee and a
 * sale's as received before its fee, unless the row's own price shows the other reading: a buy
 * amount less the fee, or a sale amount plus the fee, that is the bitcoin's worth at that price
 * (and nearer to it than the amount itself) already has the fee in it.
 */
function fiatBeforeFee(cash: number, fee: number, buy: boolean, worth: number | undefined) {
  if (!fee || worth === undefined) return cash;
  const other = buy ? cash - fee : cash + fee;
  const gap = (figure: number) => Math.abs(figure - worth);
  return gap(other) <= PRICE_TOLERANCE_CENTS && gap(other) < gap(cash) ? other : cash;
}

/**
 * A row paid over Lightning: its destination is an invoice, LNURL or Lightning address, or its
 * type or description says so. Its `Transaction Hash` is then a payment hash.
 */
function isLightningPayment(type: string, description: string, destination: string) {
  const target = destination.trim().toLowerCase();
  return (
    /^(?:lightning:)?(?:lnbc|lntb|lntbs|lnbcrt|lnurl)/.test(target) ||
    /^[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(target) ||
    `${type} ${description}`.includes('lightning')
  );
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
    /** An executed target sale: the reservation's bitcoin, with its fee in it, sold at the
     * execution's time for its fiat. */
    const bookTargetSale = (reservation: CsvRow, execution: CsvRow) => {
      const gross = Math.abs(parseSats(reservation.get('amount btc')) ?? 0);
      const fee = Math.abs(parseSats(reservation.get('fee btc')) ?? 0);
      if (fee >= gross) return out.skip(execution.line, 'Check the bitcoin amount and fee');
      const fiatFee = feeFields(execution.get(feeColumn), currency);
      if (fee && fiatFee.feeAmount)
        return out.skip(execution.line, 'The sale has both a bitcoin fee and a fiat fee');
      out.add(execution.line, {
        externalRef: execution.get('reference'),
        occurredAt: parseTimestamp(dateOf(execution), { monthFirst: !!monthFirst }) ?? '',
        kind: 'sell',
        sats: gross - fee,
        ...amounts(
          fiatFields(parseCents(execution.get(amountColumn)), currency),
          fee ? feeFields(reservation.get('fee btc'), 'BTC') : fiatFee,
          'Target order',
        ),
      });
    };
    const targetSales = targetSaleRoles(rows, amountColumn);
    for (const row of rows)
      out.row(row.line, () => {
        if (row.get('status').toLowerCase() === 'reversed')
          return out.skip(row.line, 'Reversed transaction');
        const target = targetSales.get(row);
        if (target && 'skip' in target) return out.skip(row.line, target.skip);
        if (target) return bookTargetSale(target.reservation, target.execution);
        const type = row.get('transaction type').toLowerCase();
        const description = row.get('description').toLowerCase();
        const sats = parseSats(row.get('amount btc')) ?? 0;
        const cents = parseCents(row.get(amountColumn)) ?? 0;
        const price = parseCents(row.get('exchange rate', 'btc price'));
        const occurredAt = parseTimestamp(dateOf(row), { monthFirst: !!monthFirst }) ?? '';
        const externalRef = row.get('transaction id', 'reference') || undefined;
        const hash = row.get('transaction hash');
        const destination = row.get('destination');
        const lightning = isLightningPayment(type, description, destination);
        // A Lightning row's hash is its payment hash, never an on-chain transaction id.
        const txid = !lightning && isTxid(hash) ? hash.toLowerCase() : undefined;
        const paymentHash = lightning && isTxid(hash) ? hash.toLowerCase() : undefined;
        const note = joinNotes(
          row.get('note'),
          paymentHash && `Lightning payment hash ${paymentHash}`,
        );
        const base = { externalRef, occurredAt, sats: Math.abs(sats) };

        if (type === 'deposit' || type === 'withdrawal')
          if (!sats) return out.skip(row.line, `Fiat ${type}`);
        if ((type === 'send' || type === 'withdrawal') && sats < 0) {
          // `Amount BTC` is the whole debit with `Fee BTC` in it: the bitcoin sent is the rest.
          const fee = Math.abs(parseSats(row.get('fee btc')) ?? 0);
          if (fee >= -sats) return out.skip(row.line, 'Check the bitcoin amount and fee');
          out.add(row.line, {
            ...base,
            sats: -sats - fee,
            kind: 'withdrawal',
            txid,
            paymentHash,
            address: (!lightning && destination) || undefined,
            ...amounts({}, feeFields(row.get('fee btc'), 'BTC'), note),
          });
          return;
        }
        if ((type === 'receive' || type === 'deposit') && sats > 0) {
          out.add(row.line, {
            ...base,
            kind: 'deposit',
            txid,
            paymentHash,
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
          const fee = feeFields(row.get(feeColumn), currency);
          const feeCents = Math.round((fee.feeAmount ?? 0) * 100);
          const before = fiatBeforeFee(
            Math.abs(cents),
            feeCents,
            sats > 0,
            price ? satsTimesPrice(Math.abs(sats), price) : undefined,
          );
          out.add(row.line, {
            ...base,
            kind: sats > 0 ? 'buy' : 'sell',
            ...amounts(fiatFields(before, currency), fee, note),
          });
          return;
        }
        out.skip(row.line, `Strike ${type || 'entry'} is not a trade`);
      });
    return out.result();
  },
};
