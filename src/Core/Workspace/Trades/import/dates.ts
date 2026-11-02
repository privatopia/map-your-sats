// Portions adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker) @ f7c63dfa.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// Timestamp readers for exchange exports. Every result is an ISO 8601 UTC string. A time without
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

function iso(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  offsetMinutes = 0,
): string | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60)
    return undefined;
  const local = Date.UTC(year, month - 1, day, hour, minute, Math.min(second, 59));
  const check = new Date(local);
  if (check.getUTCDate() !== day || check.getUTCMonth() !== month - 1) return undefined;
  return new Date(local - offsetMinutes * 60_000).toISOString();
}

function clock(text: string): { hour: number; minute: number; second: number } | undefined {
  const match = /(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,]\d+)?\s*([ap]\.?m\.?)?/i.exec(text);
  if (!match) return undefined;
  let hour = Number(match[1]);
  const meridiem = match[4]?.toLowerCase().replace(/\./g, '');
  if (meridiem) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (meridiem === 'pm' ? 12 : 0);
  }
  return { hour, minute: Number(match[2]), second: Number(match[3] ?? 0) };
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

/**
 * Reads the timestamp formats seen in exchange exports:
 * - ISO 8601 with or without a zone: `2024-01-15T14:30:00Z`, `2022-07-02T08:53:13+02:00`,
 *   `2024-01-15 14:30:00`, `2025-12-30 23:22:22 PST`, `2024-01-15`
 * - day first: `09.12.2025 09:46:34`, `03/01/2025`
 * - month first only with `monthFirst`: `01/03/2025`
 * - month names: `Jan 01 2026 10:33:55`, `Dec. 19, 2017, 02:10 PM`, `3 sty 2025, 08:23:04`
 * - Unix seconds or milliseconds
 */
export function parseTimestamp(raw: string, options: { monthFirst?: boolean } = {}) {
  const text = raw.trim().replace(/^(\d{4}-\d{2}-\d{2})T/, '$1 ');
  if (!text) return undefined;
  if (/^\d{9,13}(\.\d+)?$/.test(text)) {
    const value = Number(text);
    const ms = text.split('.')[0].length > 11 ? value : value * 1000;
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }
  const time = clock(text.replace(/^\S+/, '')) ?? { hour: 0, minute: 0, second: 0 };
  const offset = zoneOffset(text.replace(/^\d{4}-\d{2}-\d{2}/, '')) ?? 0;
  let match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (match)
    return iso(+match[1], +match[2], +match[3], time.hour, time.minute, time.second, offset);
  match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(text);
  if (match) {
    const [first, second] = [+match[1], +match[2]];
    const [day, month] = options.monthFirst ? [second, first] : [first, second];
    return iso(+match[3], month, day, time.hour, time.minute, time.second, offset);
  }
  const words = text.replace(/,/g, ' ');
  match = /^(\d{1,2})\s+([^\d\s]+)\s+(\d{4})/.exec(words);
  if (match && monthNumber(match[2]))
    return iso(
      +match[3],
      monthNumber(match[2]),
      +match[1],
      time.hour,
      time.minute,
      time.second,
      offset,
    );
  match = /^([^\d\s]+)\s+(\d{1,2})\s+(\d{4})/.exec(words);
  if (match && monthNumber(match[1])) {
    const rest = words.slice(match[0].length);
    const restTime = clock(rest) ?? { hour: 0, minute: 0, second: 0 };
    const restOffset = zoneOffset(rest) ?? 0;
    return iso(
      +match[3],
      monthNumber(match[1]),
      +match[2],
      restTime.hour,
      restTime.minute,
      restTime.second,
      restOffset,
    );
  }
  return undefined;
}
