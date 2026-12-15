// A small RFC 4180 reader for exchange exports. Written for this project rather than taken from a
// library: exports are small, and the cases that matter here (quoted separators, doubled quotes,
// line breaks inside quotes, CRLF, a UTF-8 byte order mark, semicolon-separated files) fit in one
// screen of code that is easy to test.

/** One parsed record with the 1-based file line it starts on. */
export interface CsvRecord {
  line: number;
  cells: string[];
}

export type CsvDelimiter = ',' | ';' | '\t';

/** Upper bound on the text an importer reads, checked again here for callers without a file. */
export const MAX_TRADE_IMPORT_BYTES = 5_000_000;

/** How much text and how many records a reader accepts. */
export interface CsvLimits {
  maxChars: number;
  maxRecords: number;
}

/** Exchange exports. Importers with a larger file budget (Lightning histories) pass their own. */
const TRADE_CSV_LIMITS: CsvLimits = { maxChars: MAX_TRADE_IMPORT_BYTES, maxRecords: 100_000 };

/**
 * Splits CSV text into records. Quotes may wrap any field; `""` inside quotes is one quote.
 * Blank lines are dropped. An unterminated quote ends at the end of the text.
 */
export function parseCsv(
  text: string,
  delimiter: CsvDelimiter = ',',
  limits: CsvLimits = TRADE_CSV_LIMITS,
): CsvRecord[] {
  if (text.length > limits.maxChars)
    throw new Error(`The file exceeds ${limits.maxChars / 1_000_000} MB.`);
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let touched = false;
  const endRecord = () => {
    cells.push(cell);
    if (touched || cells.length > 1 || cell !== '') {
      if (records.length >= limits.maxRecords) throw new Error('The file has too many rows.');
      records.push({ line: recordLine, cells });
    }
    cells = [];
    cell = '';
    touched = false;
  };
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index++;
        } else quoted = false;
      } else {
        if (char === '\n') line++;
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      touched = true;
    } else if (char === delimiter) {
      cells.push(cell);
      cell = '';
      touched = true;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index++;
      endRecord();
      line++;
      recordLine = line;
    } else cell += char;
  }
  if (cell !== '' || cells.length || touched) endRecord();
  return records;
}

/** The delimiter of the first non-empty line: semicolon when at least as common as comma (such
 * files use decimal commas), tab when more common, else comma. */
export function detectDelimiter(text: string): CsvDelimiter {
  const first =
    text
      .replace(/^﻿/, '')
      .split(/\r?\n/, 20)
      .find((line) => line.trim()) ?? '';
  const count = (char: string) => first.split(char).length - 1;
  const commas = count(',');
  if (count(';') && count(';') >= commas && count(';') >= count('\t')) return ';';
  if (count('\t') > commas) return '\t';
  return ',';
}

/** A header-addressed view of a CSV export. Header names are matched trimmed and lowercase. */
export interface CsvTable {
  headers: string[];
  /** Data rows after the header line. */
  rows: CsvRow[];
}

export interface CsvRow {
  line: number;
  cells: string[];
  /** The trimmed cell under `header` (any of several aliases), or '' when absent. */
  get(...headers: string[]): string;
}

export const normalizeHeader = (header: string) =>
  header.replace(/^﻿/, '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Reads `text` as a table whose header is the first record containing every `required` header.
 * Some venues (Bitpanda, Coinbase) put a few lines of account details above the header.
 */
export function readCsvTable(
  text: string,
  required: readonly string[] = [],
  delimiter: CsvDelimiter = ',',
  limits?: CsvLimits,
): CsvTable | undefined {
  const records = parseCsv(text, delimiter, limits);
  const wanted = required.map(normalizeHeader);
  const headerIndex = records.findIndex((record) => {
    const names = record.cells.map(normalizeHeader);
    return wanted.every((name) => names.includes(name));
  });
  if (headerIndex < 0) return undefined;
  const headers = records[headerIndex].cells.map(normalizeHeader);
  const position = new Map<string, number>();
  headers.forEach((name, index) => {
    if (!position.has(name)) position.set(name, index);
  });
  const rows = records.slice(headerIndex + 1).map(({ line, cells }) => ({
    line,
    cells,
    get(...names: string[]) {
      for (const name of names) {
        if (!name) continue;
        const index = position.get(normalizeHeader(name));
        if (index !== undefined) return (cells[index] ?? '').trim();
      }
      return '';
    },
  }));
  return { headers, rows };
}

/**
 * The normalized header cells of the first records, for cheap detection. Reads at most a few
 * kilobytes so `detect` stays fast on large files.
 */
export function headerCandidates(text: string, lines = 12): string[][] {
  const head = text.slice(0, 8192);
  const cut = head.length < text.length ? head.slice(0, head.lastIndexOf('\n') + 1) : head;
  return parseCsv(cut, detectDelimiter(cut))
    .slice(0, lines)
    .map((record) => record.cells.map(normalizeHeader));
}

/** True when one of the first records contains every header in `required`. */
export function hasHeaders(text: string, required: readonly string[]): boolean {
  const wanted = required.map(normalizeHeader);
  return headerCandidates(text).some((cells) => wanted.every((name) => cells.includes(name)));
}
