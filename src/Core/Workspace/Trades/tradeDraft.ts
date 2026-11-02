// Shared contract between exchange/CSV importers and the trade ledger.
//
// Importers (one module per venue) turn an export file into TradeDraft rows. The ledger turns
// drafts into persisted trades after the user reviews them. Nothing here is persisted as is.

/** What happened, from the user's point of view. */
export type TradeDraftKind =
  /** Bitcoin bought (on a venue, from a person, ...). */
  | 'buy'
  /** Bitcoin sold. */
  | 'sell'
  /** Bitcoin withdrawn from a venue account to an on-chain address. */
  | 'withdrawal'
  /** Bitcoin deposited from an on-chain address into a venue account. */
  | 'deposit'
  /** A fee charged by the venue that is not part of a buy, sell or withdrawal row. */
  | 'fee';

export type FiatCurrency = 'EUR' | 'USD' | 'CHF' | 'GBP';

export interface TradeDraft {
  /** Importer id, e.g. "kraken-ledger", "bitpanda", "manual". */
  source: string;
  /** Venue-side id of the row (order id, ledger id, refid), for duplicate detection. */
  externalRef?: string;
  kind: TradeDraftKind;
  /** ISO 8601 timestamp in UTC. */
  occurredAt: string;
  /** Bitcoin amount in integer sats, always positive; `kind` gives the direction. */
  sats: number;
  /** Fiat paid (buy) or received (sell), excluding fees, when the row has one. */
  fiatAmount?: number;
  fiatCurrency?: FiatCurrency;
  /** Fee charged for this row, in `feeCurrency` (fiat) or 'BTC' (then in sats). */
  feeAmount?: number;
  feeCurrency?: FiatCurrency | 'BTC';
  /** On-chain transaction id when the export includes it (withdrawals, deposits). */
  txid?: string;
  /** Destination (withdrawal) or source (deposit) address when the export includes it. */
  address?: string;
  /** Free text from the export worth keeping (e.g. Coinbase notes). */
  note?: string;
}

/** Result of parsing one file. Unrecognised rows are reported, never dropped silently. */
export interface TradeImportResult {
  source: string;
  drafts: TradeDraft[];
  skipped: { line: number; reason: string }[];
}

/** One venue importer. `detect` must be cheap and work on the header line(s) alone. */
export interface TradeImporter {
  id: string;
  /** Human name, e.g. "Kraken (ledger export)". */
  label: string;
  detect(text: string): boolean;
  parse(text: string): TradeImportResult;
}
