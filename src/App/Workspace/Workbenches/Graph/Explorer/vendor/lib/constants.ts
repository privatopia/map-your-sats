// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Trimmed to the constants the graph explorer uses.

/** Number of satoshis per bitcoin. */
export const SATS_PER_BTC = 100_000_000;

/** Format validation for transaction IDs (64 hex chars). */
export const TXID_RE = /^[a-fA-F0-9]{64}$/;

/**
 * Small output threshold in satoshis. Outputs under 1000 sats are drawn as dust
 * on graph edges.
 */
export const DUST_THRESHOLD = 1000;

/** Truncate a string showing first 8 and last `tailLen` characters. */
export function truncateId(s: string, tailLen = 4): string {
  if (s.length <= 8 + tailLen + 3) return s;
  return `${s.slice(0, 8)}...${s.slice(-tailLen)}`;
}
