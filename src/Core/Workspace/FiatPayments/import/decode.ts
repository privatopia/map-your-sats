// Text of a bank file. German banks export UTF-8 with or without a byte order mark, ISO-8859-1
// or Windows-1252; the first decoding that reads every byte wins.

/** Bank statements of a few years stay well below this. */
export const MAX_BANK_FILE_BYTES = 5_000_000;

/**
 * Decodes the bytes of a bank file: UTF-8 when it has a UTF-8 byte order mark or is valid UTF-8,
 * otherwise Windows-1252 (a superset of the printable ISO-8859-1 range). The byte order mark is
 * removed.
 */
export function decodeBankFile(bytes: Uint8Array): string {
  if (bytes.length > MAX_BANK_FILE_BYTES) throw new Error('The file exceeds 5 MB.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
