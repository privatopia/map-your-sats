// Venue importers in detection order, and duplicate checks for their drafts.

import type { TradeDraft, TradeImporter } from '../tradeDraft';
import { binanceImporter } from './binance';
import { bitcoin21Importer } from './bitcoin21';
import { bitpandaImporter } from './bitpanda';
import { bitstampImporter } from './bitstamp';
import { cashAppImporter } from './cashapp';
import { coinbaseFillsImporter, coinbaseHistoryImporter } from './coinbase';
import { krakenLedgerImporter, krakenTradesImporter } from './kraken';
import { revolutXImporter } from './revolutx';
import { riverImporter } from './river';
import { strikeImporter } from './strike';

/**
 * Every venue importer. Order matters only where header sets overlap: the more specific layout
 * comes first (Cash App before Strike, the Kraken ledger before generic matches).
 */
export const TRADE_IMPORTERS: readonly TradeImporter[] = [
  krakenLedgerImporter,
  krakenTradesImporter,
  binanceImporter,
  coinbaseFillsImporter,
  coinbaseHistoryImporter,
  cashAppImporter,
  strikeImporter,
  bitcoin21Importer,
  riverImporter,
  revolutXImporter,
  bitpandaImporter,
  bitstampImporter,
];

/** The importer whose layout `text` has, or undefined when the file needs column mapping. */
export function detectImporter(text: string): TradeImporter | undefined {
  return TRADE_IMPORTERS.find((importer) => {
    try {
      return importer.detect(text);
    } catch {
      return false;
    }
  });
}

export function importerById(id: string): TradeImporter | undefined {
  return TRADE_IMPORTERS.find((importer) => importer.id === id);
}

/** What identifies a trade already in the ledger, for duplicate checks. */
export type TradeDraftIdentity = Pick<
  TradeDraft,
  'source' | 'externalRef' | 'kind' | 'occurredAt' | 'sats'
>;

/**
 * Duplicate key of a draft: source and venue reference when the export has one, otherwise
 * source, kind, time and amount (River, Revolut X and Bitstamp rows carry no id).
 */
export function tradeDraftKey(draft: TradeDraftIdentity): string {
  return draft.externalRef
    ? `${draft.source}|ref|${draft.externalRef}`
    : `${draft.source}|row|${draft.kind}|${draft.occurredAt}|${draft.sats}`;
}

/**
 * For each draft, whether it repeats an existing trade, or an earlier draft of the same file with
 * the same venue reference. Rows without a reference are compared only with existing trades:
 * two identical fills in one second are legitimate.
 */
export function findDuplicates(
  drafts: readonly TradeDraft[],
  existing: readonly TradeDraftIdentity[],
): boolean[] {
  const seen = new Set(existing.map(tradeDraftKey));
  return drafts.map((draft) => {
    const key = tradeDraftKey(draft);
    if (seen.has(key)) return true;
    if (draft.externalRef) seen.add(key);
    return false;
  });
}
