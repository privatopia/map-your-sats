// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Added for the outspend tri-state of the shared contract: missing evidence is never unspent.
import type { MempoolOutspend } from '../api/types';

/**
 * True when nothing names the spender of an output whose status was requested: no entry (the
 * array was shorter than `vout`), an entry marked unknown, or a spent entry without a txid.
 */
export function isSpenderUnknown(os: MempoolOutspend | undefined): boolean {
  return !os || !!os.unknown || (os.spent && !os.txid);
}

/** True only for positive evidence that the output is unspent. */
export function isKnownUnspent(os: MempoolOutspend | undefined): boolean {
  return !!os && !os.spent && !os.unknown;
}

/**
 * One entry per output. A missing entry becomes `{ spent: false, unknown: true }`; a spent entry
 * without a txid becomes `{ spent: true, unknown: true }` ("spent, spender unknown").
 */
export function normalizeOutspends(
  outspends: readonly MempoolOutspend[],
  outputCount: number,
): MempoolOutspend[] {
  return Array.from({ length: Math.max(outputCount, outspends.length) }, (_, index) => {
    const os = outspends[index];
    if (!os) return { spent: false, unknown: true };
    if (os.spent && !os.txid && !os.unknown) return { ...os, unknown: true };
    return os;
  });
}
