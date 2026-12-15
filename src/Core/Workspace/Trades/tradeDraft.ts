// Shared contract between exchange/CSV importers and the trade ledger.
//
// Importers (one module per venue) turn an export file into TradeDraft rows. The ledger turns
// drafts into persisted trades after the user reviews them. Nothing here is persisted as is.

/** What happened, from the user's point of view. */
export type TradeDraftKind = import('./tradeKinds').TradeKind;

export type FiatCurrency = 'EUR' | 'USD' | 'CHF' | 'GBP';

export interface TradeDraft {
  /** Importer id, e.g. "kraken-ledger", "bitpanda", "manual". */
  source: string;
  /** Venue-side id of the row (order id, ledger id, refid), for duplicate detection. */
  externalRef?: string;
  kind: TradeDraftKind;
  /** UTC timestamp or a civil YYYY-MM-DD when the source supplied no clock. */
  occurredAt: string;
  /** Source zone used to recognise legacy imports that converted this date to midnight. */
  dateOnlyTimeZone?: string;
  /** Bitcoin amount in integer sats, always positive; `kind` gives the direction. 0 for a fiat
   * movement, and for a fee charged in fiat only, which is saved without a BTC amount. */
  sats: number;
  /** Fiat paid (buy) or received (sell), excluding fees, when the row has one. */
  fiatAmount?: number;
  fiatCurrency?: FiatCurrency;
  /** Fee charged for this row, in `feeCurrency` (fiat) or 'BTC' (then in sats). */
  feeAmount?: number;
  feeCurrency?: FiatCurrency | 'BTC';
  /** On-chain transaction id when the export includes it (withdrawals, deposits). */
  txid?: string;
  /** Payment hash of a Lightning withdrawal or deposit, lowercase hex, when the export includes
   * it: matched with a ledger entry of an own Lightning account (`Lightning/transfers.ts`). */
  paymentHash?: string;
  /** Destination (withdrawal) or source (deposit) address when the export includes it. */
  address?: string;
  reportedBankLast4?: string;
  /** Draft requires verification of settlement before the user opts in. */
  confirmSettlement?: boolean;
  /** Free text from the export worth keeping (e.g. Coinbase notes). */
  note?: string;
  /** Premium over the market price in percent, when a mapped column has it. */
  premiumPercent?: number;
  /**
   * Names from mapped columns, linked to a counterparty, payment account, or wallet or venue
   * account of the workspace before the draft is saved (`import/entityLinks.ts`).
   */
  counterpartyName?: string;
  paymentAccountName?: string;
  accountName?: string;
}

/** A row the importer left out: unreadable, or ignored on purpose (`ignored`). */
export interface SkippedImportRow {
  line: number;
  reason: string;
  /** The user chose to leave rows like this out; not an error. */
  ignored?: boolean;
  /** Outside a bitcoin ledger, not an error: another asset, or an account entry without an amount. */
  leftOut?: { asset: string } | { accountEntry: string };
}

/** Result of parsing one file. Unrecognised rows are reported, never dropped silently. */
export interface TradeImportResult {
  source: string;
  drafts: TradeDraft[];
  skipped: SkippedImportRow[];
  /** File line of each draft, parallel to `drafts`. */
  lines?: number[];
  /** Points worth checking per draft index, such as a buy without a fiat amount. */
  warnings?: Record<number, string[]>;
}

/** One venue importer. `detect` must be cheap and work on the header line(s) alone. */
export interface TradeImporter {
  /** Exchange name when the format label also describes an export type. */
  venueName?: string;
  id: string;
  /** Human name, e.g. "Kraken (ledger export)". */
  label: string;
  detect(text: string): boolean;
  parse(text: string): TradeImportResult;
}
