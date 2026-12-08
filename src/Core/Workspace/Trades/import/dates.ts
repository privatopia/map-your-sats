// Portions adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker) @ f7c63dfa.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// Timestamp readers for exchange exports. A date without a clock stays a civil date. A time without
// a zone is read as UTC; venues that export local time without saying so are noted per importer.
// Month names (English and Polish) follow BTC-Tracker's Revolut X parser.

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  sty: 1, lut: 2, kwi: 4, maj: 5, cze: 6, lip: 7, sie: 8, wrz: 9, paz: 10, lis: 11, gru: 12,
}; // prettier-ignore

/** Fixed offsets, in hours, of the zone abbreviations US venues write after a time. */
const ZONES: Record<string, number> = {
  utc: 0, gmt: 0, z: 0,
  est: -5, edt: -4, cst: -6, cdt: -5, mst: -7, mdt: -6, pst: -8, pdt: -7,
}; // prettier-ignore

/** Minutes `timeZone` is ahead of UTC at the instant `utcMs`, from the runtime's zone data. */
export function timeZoneOffset(timeZone: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(utcMs));
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  const local = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour') % 24,
    part('minute'),
    part('second'),
  );
  return Math.round((local - Math.floor(utcMs / 1000) * 1000) / 60_000);
}

/** True when the runtime knows `timeZone` (an IANA name such as Europe/Berlin). */
export function isTimeZone(timeZone: string): boolean {
  if (timeZone === 'UTC') return true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** A local wall-clock time in `timeZone` as UTC milliseconds. Two passes settle DST changes. */
function zonedToUtc(local: number, timeZone: string): number {
  const first = local - timeZoneOffset(timeZone, local) * 60_000;
  return local - timeZoneOffset(timeZone, first) * 60_000;
}

/** `offsetMinutes` undefined: the time has no zone of its own and is local to `timeZone`. */
function iso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  offsetMinutes: number | undefined,
  timeZone: string,
  millisecond = 0,
): string | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60)
    return undefined;
  const local = Date.UTC(year, month - 1, day, hour, minute, Math.min(second, 59), millisecond);
  const check = new Date(local);
  if (check.getUTCDate() !== day || check.getUTCMonth() !== month - 1) return undefined;
  if (offsetMinutes === undefined)
    return new Date(timeZone === 'UTC' ? local : zonedToUtc(local, timeZone)).toISOString();
  return new Date(local - offsetMinutes * 60_000).toISOString();
}

function clock(
  text: string,
): { hour: number; minute: number; second: number; millisecond: number } | undefined {
  const match = /(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*([ap]\.?m\.?)?/i.exec(text);
  if (!match) return undefined;
  let hour = Number(match[1]);
  const meridiem = match[5]?.toLowerCase().replace(/\./g, '');
  if (meridiem) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (meridiem === 'pm' ? 12 : 0);
  }
  return {
    hour,
    minute: Number(match[2]),
    second: Number(match[3] ?? 0),
    millisecond: Number((match[4] ?? '').slice(0, 3).padEnd(3, '0')),
  };
}

function zoneOffset(text: string): number | undefined {
  const numeric = /\d:\d{2}(?::\d{2})?(?:[.,]\d+)?\s*([+-]\d{2}:?\d{2}|Z)\s*$/i.exec(text.trim());
  if (numeric) {
    if (/^z$/i.test(numeric[1])) return 0;
    const [, sign, hours, minutes] = /([+-])(\d{2}):?(\d{2})/.exec(numeric[1])!;
    return (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
  }
  const word = /\b([a-z]{1,4})\s*$/i.exec(text.trim())?.[1]?.toLowerCase();
  return word && word in ZONES ? ZONES[word] * 60 : undefined;
}

const monthNumber = (name: string) =>
  MONTHS[
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/ł/g, 'l')
      .replace('.', '')
      .slice(0, 3)
  ];

/** How the numeric dates of a file are ordered: year first, day first or month first. */
export type DateOrder = 'ymd' | 'dmy' | 'mdy';

/**
 * The order of the numeric dates among `values`, or undefined when they fit more than one (every
 * day of the month 12 or lower). ISO dates are year first; a first part above 12 is a day.
 */
export function detectDateOrder(values: readonly string[]): DateOrder | undefined {
  let dayFirst = false;
  let monthFirst = false;
  let yearFirst = false;
  for (const value of values) {
    const text = value.trim();
    if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(text)) yearFirst = true;
    const match = /^(\d{1,2})[./-](\d{1,2})[./-]\d{4}/.exec(text);
    if (!match) continue;
    if (+match[1] > 12) dayFirst = true;
    if (+match[2] > 12) monthFirst = true;
  }
  if (dayFirst && !monthFirst) return 'dmy';
  if (monthFirst && !dayFirst) return 'mdy';
  if (yearFirst && !dayFirst && !monthFirst) return 'ymd';
  return undefined;
}

export interface TimestampOptions {
  /** Read `01/03/2025` as January 3 rather than 1 March. */
  monthFirst?: boolean;
  /** Preserve CSV fractions when the venue provides a stable row identifier. */
  milliseconds?: boolean;
  /** Zone of times written without one; UTC when absent. */
  timeZone?: string;
}

/**
 * Reads the timestamp formats seen in exchange exports:
 * - ISO 8601 with or without a zone: `2024-01-15T14:30:00Z`, `2022-07-02T08:53:13+02:00`,
 *   `2024-01-15 14:30:00`, `2025-12-30 23:22:22 PST`, `2024-01-15`
 * - day first: `09.12.2025 09:46:34`, `03/01/2025`
 * - month first only with `monthFirst`: `01/03/2025`
 * - month names: `Jan 01 2026 10:33:55`, `Dec. 19, 2017, 02:10 PM`, `3 sty 2025, 08:23:04`
 * - Unix seconds or milliseconds
 */
export function parseTimestamp(raw: string, options: TimestampOptions = {}) {
  const zone = options.timeZone ?? 'UTC';
  const text = raw
    .trim()
    .replace(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})/, (_, y: string, m: string, d: string) =>
      [y, m.padStart(2, '0'), d.padStart(2, '0')].join('-'),
    )
    .replace(/^(\d{4}-\d{2}-\d{2})T/, '$1 ');
  if (!text) return undefined;
  if (/^\d{9,13}(\.\d+)?$/.test(text)) {
    const value = Number(text);
    const ms = text.split('.')[0].length > 11 ? value : value * 1000;
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }
  const parse = (year: number, month: number, day: number, rest: string) => {
    if (!rest.trim()) {
      // Validate in UTC before taking the civil day. Applying the venue's zone
      // to a date without a clock could move it to a different calendar day.
      return iso(year, month, day, 0, 0, 0, 0, 'UTC')?.slice(0, 10);
    }
    const time = clock(rest);
    return (
      time &&
      iso(
        year,
        month,
        day,
        time.hour,
        time.minute,
        time.second,
        zoneOffset(rest),
        zone,
        options.milliseconds ? time.millisecond : 0,
      )
    );
  };
  let match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (match) return parse(+match[1], +match[2], +match[3], text.slice(match[0].length));
  match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(text);
  if (match) {
    const [first, second] = [+match[1], +match[2]];
    const [day, month] = options.monthFirst ? [second, first] : [first, second];
    return parse(+match[3], month, day, text.slice(match[0].length));
  }
  const words = text.replace(/,/g, ' ');
  match = /^(\d{1,2})\s+([^\d\s]+)\s+(\d{4})/.exec(words);
  if (match && monthNumber(match[2]))
    return parse(+match[3], monthNumber(match[2]), +match[1], words.slice(match[0].length));
  match = /^([^\d\s]+)\s+(\d{1,2})\s+(\d{4})/.exec(words);
  if (match && monthNumber(match[1]))
    return parse(+match[3], monthNumber(match[1]), +match[2], words.slice(match[0].length));
  return undefined;
}
