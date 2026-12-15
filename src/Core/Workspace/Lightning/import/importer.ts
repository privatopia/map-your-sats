// Shared contract and helpers of the Lightning file importers (Phoenix CSV, LND `lncli` JSON,
// Core Lightning bookkeeper CSV, and the Blink, Zeus, Alby Hub and Bull Bitcoin wallet CSVs). Importers are pure: text in, ledger entries and per-row problems
// out. They pick the fields a ledger keeps and never copy anything else, so preimages, routes,
// invoices, peer node IDs and macaroons in a file stop at this boundary.

import type { Network } from '../../../Bitcoin/network';
import type { CsvLimits } from '../../Trades/import/csv';
import {
  lightningEntrySchema,
  MAX_LIGHTNING_ENTRIES,
  type LightningEntry,
} from '../lightningRecords';

/** A row that produced no entry, with the reason. Rows are never dropped silently. */
export interface LightningImportProblem {
  /** CSV: the 1-based file line the row starts on. JSON: the 1-based position in its list.
   * 0: the file as a whole. */
  row: number;
  reason: string;
  /** Not an error: the row has no place in the ledger (a failed payment, an open invoice). */
  ignored?: boolean;
}

/** Result of reading one file. */
export interface LightningParseResult {
  /** Importer ID, also saved as each entry's `source`. */
  source: string;
  entries: LightningEntry[];
  /** Parallel to `entries`: the row each entry comes from (the first, when rows were merged). */
  rows: number[];
  problems: LightningImportProblem[];
  /** Some times in the file have no offset and no time zone was given: ask the user for the
   * time zone of the device that wrote the file and parse again. Never defaults to UTC. */
  needsTimeZone?: boolean;
}

export interface LightningImportOptions {
  /** The workspace's network. Formats that name a network are checked against it. */
  network?: Network;
  /**
   * Block time (ISO 8601 with offset) of an on-chain transaction the workspace knows, or
   * undefined. LND channel lists carry no dates; their entries take the time of the funding or
   * closing transaction, and a channel whose transaction is unknown is reported, not dated.
   */
  transactionTime?: (txid: string) => string | undefined;
  /** IANA time zone of the device that wrote the file (such as Europe/Berlin), chosen by the
   * user. Read only for times without an offset; a time with one keeps its own. */
  timeZone?: string;
}

export interface LightningImporter {
  id: string;
  /** Human name, such as "Phoenix (CSV export)". */
  label: string;
  /** What the user should know about this export before importing it, shown with the file. */
  hint?: string;
  detect(text: string): boolean;
  parse(text: string, options?: LightningImportOptions): LightningParseResult;
}

/** Upper bound on the text an importer reads. `lncli` output with payment attempts is verbose. */
export const MAX_LIGHTNING_IMPORT_BYTES = 25_000_000;

/** CSV histories (Phoenix, Core Lightning) are read up to the same size as any other file. A
 * routing node's file can hold far more rows than the entries it becomes. */
export const LIGHTNING_CSV_LIMITS: CsvLimits = {
  maxChars: MAX_LIGHTNING_IMPORT_BYTES,
  maxRecords: 500_000,
};
/** File problem when a CSV history has more rows than `LIGHTNING_CSV_LIMITS` allows. */
export const TOO_MANY_ROWS = 'The file has more than 500,000 rows';

/** A row that cannot become an entry. The message is fixed text and never repeats file content. */
export class LightningRowProblem extends Error {
  constructor(
    message: string,
    readonly ignored = false,
  ) {
    super(message);
    this.name = 'LightningRowProblem';
  }
}

/** Collects entries and problems for one file. Every row ends in exactly one list. */
export class LightningImportCollector {
  private readonly entries: LightningEntry[] = [];
  private readonly rows: number[] = [];
  private readonly problems: LightningImportProblem[] = [];
  private readonly ids = new Set<string>();

  constructor(readonly source: string) {}

  problem(row: number, reason: string, ignored = false) {
    this.problems.push(ignored ? { row, reason, ignored } : { row, reason });
  }

  /** Adds an entry after checking it against the ledger schema and the file's earlier rows. */
  add(row: number, entry: Omit<LightningEntry, 'source'>) {
    if (this.ids.has(entry.id)) return this.problem(row, 'Repeats an earlier row of this file');
    if (this.entries.length >= MAX_LIGHTNING_ENTRIES)
      return this.problem(row, 'The file has more entries than a workspace can hold');
    const fields = Object.entries({ ...entry, source: this.source }).filter(
      ([, value]) => value !== undefined,
    );
    const parsed = lightningEntrySchema.safeParse(Object.fromEntries(fields));
    if (!parsed.success) return this.problem(row, 'Row not recognised');
    this.ids.add(parsed.data.id);
    this.entries.push(parsed.data);
    this.rows.push(row);
  }

  /** Runs `parse` for one row; a `LightningRowProblem` becomes a problem with its own text, any
   * other error a generic one, so file content never reaches a message. */
  row(row: number, parse: () => void) {
    try {
      parse();
    } catch (error) {
      if (error instanceof LightningRowProblem) this.problem(row, error.message, error.ignored);
      else this.problem(row, 'Row not recognised');
    }
  }

  result(): LightningParseResult {
    return {
      source: this.source,
      entries: this.entries,
      rows: this.rows,
      problems: this.problems,
    };
  }
}

const MSAT_PER_SAT = 1000;

/** An exact integer from a JSON number or an integer string (`lncli` writes 64-bit integers as
 * strings), or undefined when it is not one or not safe. */
export function parseInteger(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!/^-?\d{1,20}$/.test(text)) return undefined;
  const big = BigInt(text);
  if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < -BigInt(Number.MAX_SAFE_INTEGER))
    return undefined;
  return Number(big);
}

/** Satoshis to millisatoshis, or undefined beyond the safe range. */
export function satToMsat(sat: number): number | undefined {
  const msat = sat * MSAT_PER_SAT;
  return Number.isSafeInteger(msat) ? msat : undefined;
}

/** A decimal bitcoin amount (at most 11 decimals, the millisatoshi precision) as exact
 * millisatoshis, or undefined. */
export function parseBtcMsat(text: string): number | undefined {
  const match = /^(-?)(\d{1,8})(?:\.(\d{1,11}))?$/.exec(text.trim());
  if (!match) return undefined;
  const msat = BigInt(match[2]) * 100_000_000_000n + BigInt((match[3] ?? '').padEnd(11, '0'));
  if (msat > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return match[1] && msat ? -Number(msat) : Number(msat);
}

/** An ISO 8601 date and time with `Z` or an offset, as a UTC timestamp; undefined without a
 * zone, since the parser does not guess one. */
export function isoTime(text: string): string | undefined {
  const value = text.trim();
  if (
    !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(
      value,
    )
  )
    return undefined;
  const normalized = value
    .replace(' ', 'T')
    .replace(/(\.\d{3})\d+/, '$1')
    .replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  return utcTime(Date.parse(normalized));
}

/** Unix seconds as a UTC timestamp; zero or less is no time. */
export function unixSecondsTime(value: unknown): string | undefined {
  const seconds = parseInteger(value);
  return seconds && seconds > 0 ? utcTime(seconds * 1000) : undefined;
}

/** Unix nanoseconds (an integer string or number) as a UTC timestamp. */
export function unixNanosTime(value: unknown): string | undefined {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^\d{1,20}$/.test(text.trim())) return undefined;
  const millis = Number(BigInt(text.trim()) / 1_000_000n);
  return millis > 0 ? utcTime(millis) : undefined;
}

function utcTime(millis: number): string | undefined {
  if (!Number.isFinite(millis)) return undefined;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** A 32-byte hash or transaction ID in hex, lowercase; undefined otherwise. */
export function hex32(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return /^[0-9a-f]{64}$/i.test(text) ? text.toLowerCase() : undefined;
}

/** A 32-byte hash as `lncli` (hex) or LND's REST interface (base64) writes it. */
export function hashBytes(value: unknown): string | undefined {
  const hex = hex32(value);
  if (hex || typeof value !== 'string') return hex;
  const text = value.trim();
  if (!/^[A-Za-z0-9+/_-]{43}=?$/.test(text)) return undefined;
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(44, '='));
    if (binary.length !== 32) return undefined;
    return Array.from(binary, (char) => char.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}

/** A `txid:vout` outpoint's transaction ID, lowercase; undefined otherwise. */
export function outpointTxid(value: string): string | undefined {
  const match = /^([0-9a-f]{64}):\d{1,10}$/i.exec(value.trim());
  return match ? match[1].toLowerCase() : undefined;
}

const MAX_NOTE = 1000;

/** Joins description texts into one note of at most 1000 characters; blank is none. */
export function noteOf(...parts: (string | undefined)[]): string | undefined {
  const note = parts
    .map((part) => part?.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ');
  return note ? note.slice(0, MAX_NOTE).trim() : undefined;
}
