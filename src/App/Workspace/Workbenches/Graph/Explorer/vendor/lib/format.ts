// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Trimmed to the formatters the graph explorer uses.

/** Always displays amounts in sats with locale-aware thousand separators. */
export function formatSats(sats: number, locale?: string): string {
  return `${sats.toLocaleString(locale)} sats`;
}

/** Format a number with en-US locale. */
export function fmtN(n: number): string {
  return n.toLocaleString('en-US');
}

/** Calculate virtual size from transaction weight. */
export function calcVsize(weight: number): number {
  return Math.ceil(weight / 4);
}
