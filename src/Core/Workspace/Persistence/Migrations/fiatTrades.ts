import { fiatRecordsSchema } from '../../Annotations/fiat';
import { tradesFromFiatRecords } from '../../Trades/transactionTrade';

/**
 * Version 8 to 9: per-transaction fiat records (`annotations.fiat`, keyed by `tx:<txid>`)
 * become trades linked to their transaction, with deterministic IDs and every field kept.
 * A bitcoin fee changes unit from BTC to sats. Records are checked against the version 8
 * rules first, so a malformed record fails as it did before; the input is never mutated.
 */
export function migrateFiatRecordsToTrades(
  raw: Record<string, unknown>,
  version: number,
): Record<string, unknown> {
  const annotations = raw.annotations;
  const document = { ...raw, version };
  if (!annotations || typeof annotations !== 'object' || Array.isArray(annotations))
    return document;
  const { fiat, ...rest } = annotations as Record<string, unknown>;
  if (fiat === undefined) return document;
  const trades = tradesFromFiatRecords(fiatRecordsSchema.parse(fiat));
  return {
    ...document,
    annotations: rest,
    ...(trades.length && { trades: { entries: trades } }),
  };
}
