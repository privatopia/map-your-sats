// Helpers shared by the Lightning wallet CSV importers (Blink, Zeus, Alby Hub, Bull Bitcoin).
// Wallet apps write times with JavaScript's `Date#toString`, guard spreadsheet formulas with a
// leading apostrophe and give some amounts in fractional satoshis; these readers handle that once.

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { readCsvTable, type CsvTable } from '../../Trades/import/csv';
import { isTimeZone, timeZoneOffset } from '../../Trades/import/dates';
import {
  hex32,
  isoTime,
  LIGHTNING_CSV_LIMITS,
  LightningRowProblem,
  MAX_LIGHTNING_IMPORT_BYTES,
  TOO_MANY_ROWS,
  type LightningImportCollector,
} from './importer';

/** Row problem for a time that has no offset while the user has not chosen a time zone. */
export const NEEDS_TIME_ZONE =
  'The time has no time zone: choose the time zone of the device that exported the file';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A wall-clock time in `timeZone` as UTC milliseconds. Two passes settle DST changes. */
function zonedToUtc(local: number, timeZone: string): number {
  if (timeZone === 'UTC') return local;
  const first = local - timeZoneOffset(timeZone, local) * 60_000;
  return local - timeZoneOffset(timeZone, first) * 60_000;
}

/** Outcome of reading one wallet timestamp. */
export type WalletTime = { time: string } | { needsTimeZone: true } | undefined;

/**
 * A time as JavaScript's `Date#toString` writes it (`Fri May 08 2026 11:00:05 GMT+0200 (Central
 * European Summer Time)`; the zone name in brackets is optional and ignored), or an ISO 8601 time
 * with offset. The offset in the text decides. A time without an offset is read in `timeZone`,
 * the zone of the device the user chose; without one it is not guessed (`needsTimeZone`).
 */
export function walletTime(text: string, timeZone?: string): WalletTime {
  const value = text.trim();
  const iso = isoTime(value);
  if (iso) return { time: iso };
  const match =
    /^(?:[a-z]{3},?\s+)?([a-z]{3})\s+(\d{1,2}),?\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})(?:\s+(GMT|UTC)(?:([+-])(\d{2}):?(\d{2}))?)?(?:\s*\([^()]*\))?$/i.exec(
      value,
    );
  if (!match) return undefined;
  const month = MONTHS.indexOf(match[1].toLowerCase());
  const [day, year, hour, minute, second] = match.slice(2, 7).map(Number);
  if (month < 0 || hour > 23 || minute > 59 || second > 59) return undefined;
  const local = Date.UTC(year, month, day, hour, minute, second);
  const check = new Date(local);
  if (check.getUTCDate() !== day || check.getUTCMonth() !== month) return undefined;
  let millis: number;
  // `GMT` alone, as some engines write UTC, is an offset of zero.
  if (match[7]) {
    const offset = match[8]
      ? (match[8] === '-' ? -1 : 1) * (Number(match[9]) * 60 + Number(match[10]))
      : 0;
    millis = local - offset * 60_000;
  } else {
    if (!timeZone || !isTimeZone(timeZone)) return { needsTimeZone: true };
    millis = zonedToUtc(local, timeZone);
  }
  return { time: new Date(millis).toISOString() };
}

/** Before the genesis block: an app writes the epoch (1970) when it has no date. */
const EARLIEST = Date.UTC(2009, 0, 3);

/** Reads a row's time, or throws the row problem; records that a time zone is needed. */
export function rowTime(
  text: string,
  timeZone: string | undefined,
  needs: { timeZone: boolean },
): string {
  const read = walletTime(text, timeZone);
  if (read && 'needsTimeZone' in read) {
    needs.timeZone = true;
    throw new LightningRowProblem(NEEDS_TIME_ZONE);
  }
  if (!read || Date.parse(read.time) < EARLIEST)
    throw new LightningRowProblem('Date not recognised or without time zone');
  return read.time;
}

/** Removes the apostrophe a spreadsheet formula guard puts before text starting with `=`, `+`,
 * `-`, `@`, a tab or a carriage return (also after leading spaces). */
export function unguard(text: string): string {
  return /^'[\t\r ]*[=+\-@\t\r]/.test(text) ? text.slice(1) : text;
}

/** A decimal number of satoshis with at most three decimals, as exact millisatoshis; undefined
 * when it is not one, negative where not allowed, or beyond the safe range. */
export function satDecimalMsat(text: string, signed = false): number | undefined {
  const match = /^([+-]?)(\d{1,16})(?:\.(\d{1,3}))?$/.exec(text.trim());
  if (!match || (match[1] === '-' && !signed)) return undefined;
  const msat = BigInt(match[2]) * 1000n + BigInt((match[3] ?? '').padEnd(3, '0'));
  if (msat > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return match[1] === '-' && msat ? -Number(msat) : Number(msat);
}

/** A whole, non-negative number of satoshis; blank is `blank`. */
export function satCell(text: string, problem: string, blank?: number): number {
  if (!text && blank !== undefined) return blank;
  if (!/^\d{1,16}$/.test(text)) throw new LightningRowProblem(problem);
  const sats = Number(text);
  if (!Number.isSafeInteger(sats * 1000)) throw new LightningRowProblem(problem);
  return sats;
}

/** An optional 32-byte hex column: blank is none, anything else must be valid. */
export function hashCell(text: string, problem: string): string | undefined {
  if (!text) return undefined;
  const hash = hex32(text);
  if (!hash) throw new LightningRowProblem(problem);
  return hash;
}

/** The payment hash of a 32-byte preimage in hex: its SHA-256. The preimage is not kept. */
export function hashOfPreimage(preimage: string): string {
  return bytesToHex(sha256(hexToBytes(preimage)));
}

/** Reads `text` as a CSV table with the `required` headers, or reports a file problem. */
export function readWalletTable(
  text: string,
  required: readonly string[],
  out: LightningImportCollector,
  notThis: string,
): CsvTable | undefined {
  if (text.length > MAX_LIGHTNING_IMPORT_BYTES) {
    out.problem(0, 'The file is too large');
    return undefined;
  }
  let table: CsvTable | undefined;
  try {
    table = readCsvTable(text, required, ',', LIGHTNING_CSV_LIMITS);
  } catch {
    out.problem(0, TOO_MANY_ROWS);
    return undefined;
  }
  if (!table) out.problem(0, notThis);
  return table;
}
