// Picks the reader for a bank file: camt.053, Revolut, a German bank preset, or none (the user
// maps the columns, starting from `suggestBankMapping`). Everything runs locally; nothing is sent.

import { parseBankCsv, detectBankPreset, type BankCsvMapping } from './bankCsv';
import type { BankImportResult } from './bankRows';
import { isCamt053, parseCamt053 } from './camt053';
import { decodeBankFile } from './decode';
import { isRevolutStatement, parseRevolutStatement } from './revolut';

export type BankFileFormat =
  | { kind: 'camt053' }
  | { kind: 'revolut' }
  | { kind: 'preset'; id: string; label: string; mapping: BankCsvMapping };

/** The format of a bank file's text, or undefined when the columns must be mapped by hand. */
export function detectBankFormat(text: string): BankFileFormat | undefined {
  if (isCamt053(text)) return { kind: 'camt053' };
  if (isRevolutStatement(text)) return { kind: 'revolut' };
  const preset = detectBankPreset(text);
  return preset && { kind: 'preset', id: preset.id, label: preset.label, mapping: preset.mapping };
}

export interface ReadBankFileOptions {
  /** IANA zone of times written without one; UTC when absent. */
  timeZone?: string;
  /** Column mapping for a file no format recognises, or to override a preset. */
  mapping?: BankCsvMapping;
}

/**
 * Reads a bank file. With `mapping` the file is read as a mapped CSV; otherwise the detected
 * format reads it. Undefined when no format recognises the file and no mapping was given.
 */
export function readBankText(
  text: string,
  options: ReadBankFileOptions = {},
): BankImportResult | undefined {
  const { timeZone, mapping } = options;
  if (mapping) return parseBankCsv(text, mapping, { timeZone });
  const format = detectBankFormat(text);
  if (!format) return undefined;
  if (format.kind === 'camt053') return parseCamt053(text, { timeZone });
  if (format.kind === 'revolut') return parseRevolutStatement(text, { timeZone });
  return parseBankCsv(text, format.mapping, { timeZone, format: format.id });
}

/** `readBankText` for the bytes of a file, decoding UTF-8 or Windows-1252. */
export function readBankFile(
  bytes: Uint8Array,
  options: ReadBankFileOptions = {},
): BankImportResult | undefined {
  return readBankText(decodeBankFile(bytes), options);
}
