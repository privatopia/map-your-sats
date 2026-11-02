import { z } from 'zod';
import {
  FIAT_CURRENCIES,
  FIAT_METHODS,
  MAX_FIAT_AMOUNT,
  MAX_FIAT_EVIDENCE,
  MAX_PREMIUM_PERCENT,
  MIN_PREMIUM_PERCENT,
  fiatEvidenceSchema,
  isTradeDate,
  type FiatCurrency,
  type FiatEvidence,
  type FiatMethod,
} from '../Annotations/fiat';
import {
  IMPORT_PAYMENT_TYPES,
  importTemplatesSchema,
  MAX_IMPORT_TEMPLATES,
  validateImportTemplates,
  type TradeImportTemplate,
} from './import/templateRecords';

/**
 * Persisted buys, sells and venue account movements (version 9). This is the one source of
 * truth for fiat values: a purchase or sale recorded on a transaction is a trade linked to it.
 *
 * A trade is linked to an on-chain transaction (`txid`), booked on a venue account
 * (`accountId`), or neither, which the ledger shows as needing information. Absent fields
 * mean "not recorded", never zero. A trade linked to a transaction may leave its kind, BTC
 * amount and date to the transaction.
 */
export const TRADE_KINDS = ['buy', 'sell', 'withdrawal', 'deposit', 'fee'] as const;
export type TradeKind = (typeof TRADE_KINDS)[number];

export const PAYMENT_ACCOUNT_TYPES = IMPORT_PAYMENT_TYPES;
export type PaymentAccountType = (typeof PAYMENT_ACCOUNT_TYPES)[number];

export const COST_BASIS_METHODS = ['fifo', 'moving-average'] as const;
export type CostBasisMethod = (typeof COST_BASIS_METHODS)[number];

export type TradeFeeCurrency = FiatCurrency | 'BTC';

export interface Trade {
  id: string;
  /** Absent only on a trade linked to a transaction: the transaction's direction decides. */
  kind?: TradeKind;
  /** `YYYY-MM-DD` or an ISO 8601 timestamp. Absent: the linked transaction's block time. */
  occurredAt?: string;
  /** Integer sats moved, always positive. Absent: the BTC the linked transaction moved. */
  sats?: number;
  /** Fiat paid (buy) or received (sell) including any premium, excluding fees. */
  fiatAmount?: number;
  fiatCurrency?: FiatCurrency;
  /** Premium over the market price in percent; may be zero or negative. */
  premiumPercent?: number;
  /** Fee in `feeCurrency`: fiat with two decimals, or integer sats for 'BTC'. */
  feeAmount?: number;
  feeCurrency?: TradeFeeCurrency;
  method?: FiatMethod;
  externalRef?: string;
  evidence?: FiatEvidence[];
  note?: string;
  /** Linked on-chain transaction. */
  txid?: string;
  /** Venue account the trade was booked on. */
  accountId?: string;
  /** Own wallet that received or sent the bitcoin, for a trade not linked yet. */
  walletId?: string;
  /** The person (cash), the platform or broker (online P2P) or the venue. */
  counterpartyId?: string;
  /** Trade partner on a P2P platform, when known. */
  partnerId?: string;
  paymentAccountId?: string;
  /** Importer that created the trade, e.g. "kraken-ledger"; absent for manual entries. */
  source?: string;
  /** Destination or source address from an import, used to suggest a transaction. */
  address?: string;
  /** Transaction ID an import reported: a suggestion until the user links it. */
  reportedTxid?: string;
}

/** A custodial account at an exchange or service: the user's own account, not their wallet.
 * It belongs to a counterparty of kind `own-account`, whose pool provenance already derives. */
export interface VenueAccount {
  id: string;
  counterpartyId: string;
}

/** How the user paid or was paid. Only the last four IBAN characters are ever kept. */
export interface PaymentAccount {
  id: string;
  name: string;
  type: PaymentAccountType;
  ibanLast4?: string;
}

export interface TradeSettings {
  /** Cost basis method; absent means no lot calculation (the default). */
  costBasis?: CostBasisMethod;
}

export interface TradeRecords {
  entries: Trade[];
  venueAccounts?: VenueAccount[];
  paymentAccounts?: PaymentAccount[];
  settings?: TradeSettings;
  /** Saved CSV import mappings, found again by the header row of the next file. */
  importTemplates?: TradeImportTemplate[];
}

export const MAX_TRADES = 50_000;
export const MAX_VENUE_ACCOUNTS = 200;
export const MAX_PAYMENT_ACCOUNTS = 200;
export const MAX_TRADE_SATS = 21_000_000 * 100_000_000;

const hasTwoDecimals = (value: number) => Number(value.toFixed(2)) === value;
const uuid = z.uuid().transform((id) => id.toLowerCase());
const txid = z
  .string()
  .regex(/^[0-9a-f]{64}$/i)
  .transform((value) => value.toLowerCase());

/** A calendar date or an ISO 8601 timestamp with an offset. */
export function isTradeTime(value: string): boolean {
  if (isTradeDate(value)) return true;
  return z.iso.datetime({ offset: true }).safeParse(value).success;
}

const tradeSchema = z
  .object({
    id: uuid,
    kind: z.enum(TRADE_KINDS).optional(),
    occurredAt: z.string().refine(isTradeTime, 'Use a date such as 2024-03-15.').optional(),
    sats: z.number().int().positive().max(MAX_TRADE_SATS).optional(),
    fiatAmount: z
      .number()
      .finite()
      .min(0)
      .max(MAX_FIAT_AMOUNT)
      .refine(hasTwoDecimals, 'Use at most two decimals.')
      .optional(),
    fiatCurrency: z.enum(FIAT_CURRENCIES).optional(),
    premiumPercent: z
      .number()
      .finite()
      .min(MIN_PREMIUM_PERCENT)
      .max(MAX_PREMIUM_PERCENT)
      .optional(),
    feeAmount: z.number().finite().min(0).max(MAX_TRADE_SATS).optional(),
    feeCurrency: z.enum([...FIAT_CURRENCIES, 'BTC']).optional(),
    method: z.enum(FIAT_METHODS).optional(),
    externalRef: z.string().trim().min(1).max(200).optional(),
    evidence: z.array(fiatEvidenceSchema).min(1).max(MAX_FIAT_EVIDENCE).optional(),
    note: z.string().trim().min(1).max(1000).optional(),
    txid: txid.optional(),
    accountId: uuid.optional(),
    walletId: uuid.optional(),
    counterpartyId: uuid.optional(),
    partnerId: uuid.optional(),
    paymentAccountId: uuid.optional(),
    source: z.string().trim().min(1).max(60).optional(),
    address: z.string().trim().min(1).max(120).optional(),
    reportedTxid: txid.optional(),
  })
  .refine(
    (trade) => trade.kind !== undefined || trade.txid !== undefined,
    'A trade needs a kind unless it is linked to a transaction.',
  )
  .refine(
    (trade) => (trade.feeAmount === undefined) === (trade.feeCurrency === undefined),
    'A fee needs both an amount and a currency.',
  )
  .refine(
    (trade) =>
      trade.feeAmount === undefined ||
      (trade.feeCurrency === 'BTC'
        ? Number.isInteger(trade.feeAmount) && trade.feeAmount <= MAX_TRADE_SATS
        : trade.feeAmount <= MAX_FIAT_AMOUNT && hasTwoDecimals(trade.feeAmount)),
    'Use whole sats for a bitcoin fee and at most two decimals for a fiat fee.',
  )
  .refine(
    (trade) =>
      !trade.evidence ||
      new Set(trade.evidence.map((entry) => entry.sha256)).size === trade.evidence.length,
    'Each evidence file is listed once.',
  );

export const tradeRecordsSchema: z.ZodType<TradeRecords> = z.object({
  entries: z.array(tradeSchema).max(MAX_TRADES),
  venueAccounts: z
    .array(z.object({ id: uuid, counterpartyId: uuid }))
    .max(MAX_VENUE_ACCOUNTS)
    .optional(),
  paymentAccounts: z
    .array(
      z.object({
        id: uuid,
        name: z.string().trim().min(1).max(100),
        type: z.enum(PAYMENT_ACCOUNT_TYPES),
        ibanLast4: z
          .string()
          .regex(/^[0-9A-Z]{4}$/)
          .optional(),
      }),
    )
    .max(MAX_PAYMENT_ACCOUNTS)
    .optional(),
  settings: z.object({ costBasis: z.enum(COST_BASIS_METHODS).optional() }).optional(),
  importTemplates: importTemplatesSchema.optional(),
});

/** Count raw trade records before schema allocation, like the other workspace budgets. */
export function assertTradeBudget(data: unknown): void {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  const raw = data as {
    entries?: unknown;
    venueAccounts?: unknown;
    paymentAccounts?: unknown;
    importTemplates?: unknown;
  };
  if (Array.isArray(raw.entries) && raw.entries.length > MAX_TRADES)
    throw new Error(`Workspace supports at most ${MAX_TRADES.toLocaleString('en-US')} trades.`);
  if (Array.isArray(raw.venueAccounts) && raw.venueAccounts.length > MAX_VENUE_ACCOUNTS)
    throw new Error(`Workspace supports at most ${MAX_VENUE_ACCOUNTS} venue accounts.`);
  if (Array.isArray(raw.paymentAccounts) && raw.paymentAccounts.length > MAX_PAYMENT_ACCOUNTS)
    throw new Error(`Workspace supports at most ${MAX_PAYMENT_ACCOUNTS} payment accounts.`);
  if (Array.isArray(raw.importTemplates) && raw.importTemplates.length > MAX_IMPORT_TEMPLATES)
    throw new Error(`Workspace supports at most ${MAX_IMPORT_TEMPLATES} import templates.`);
}

/** Whether two trades hold the same values, whatever their key order. */
export function sameTrade(left: Trade, right: Trade): boolean {
  const keys = (trade: Trade) =>
    (Object.keys(trade) as (keyof Trade)[]).filter((key) => trade[key] !== undefined).sort();
  const leftKeys = keys(left);
  const rightKeys = keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key, index) =>
        key === rightKeys[index] && JSON.stringify(left[key]) === JSON.stringify(right[key]),
    )
  );
}

/** Linked to a transaction as its purchase or sale (not as a venue withdrawal or deposit). */
export const isTransactionTrade = (trade: Trade) =>
  trade.txid !== undefined &&
  (trade.kind === undefined || trade.kind === 'buy' || trade.kind === 'sell');

/** Cross-record rules: unique IDs, references inside the trade records resolve, a
 * transaction carries at most one purchase or sale and one movement per venue account. */
export function validateTradeRecords(records: TradeRecords): TradeRecords {
  const ids = new Set<string>();
  const unique = (id: string, what: string) => {
    if (ids.has(id)) throw new Error(`Trades contain a duplicate ${what} ID.`);
    ids.add(id);
  };
  const accounts = new Set<string>();
  const accountParties = new Set<string>();
  for (const account of records.venueAccounts ?? []) {
    unique(account.id, 'venue account');
    if (accountParties.has(account.counterpartyId))
      throw new Error('A counterparty has at most one venue account.');
    accountParties.add(account.counterpartyId);
    accounts.add(account.id);
  }
  const payments = new Set<string>();
  for (const account of records.paymentAccounts ?? []) {
    unique(account.id, 'payment account');
    payments.add(account.id);
  }
  validateImportTemplates(records.importTemplates ?? []);
  const transactionTrades = new Set<string>();
  const movements = new Set<string>();
  for (const trade of records.entries) {
    unique(trade.id, 'trade');
    if (trade.accountId && !accounts.has(trade.accountId))
      throw new Error('A trade refers to a venue account that does not exist.');
    if (trade.paymentAccountId && !payments.has(trade.paymentAccountId))
      throw new Error('A trade refers to a payment account that does not exist.');
    if (!trade.txid) continue;
    if (isTransactionTrade(trade)) {
      if (transactionTrades.has(trade.txid))
        throw new Error('A transaction carries at most one purchase or sale.');
      transactionTrades.add(trade.txid);
    } else {
      const key = `${trade.txid}|${trade.accountId ?? ''}|${trade.kind}`;
      if (movements.has(key))
        throw new Error('A transaction is linked to one movement per venue account.');
      movements.add(key);
    }
  }
  return records;
}

export function parseTradeRecords(data: unknown): TradeRecords {
  return validateTradeRecords(tradeRecordsSchema.parse(data));
}

/** Replace a workspace's trade records with a validated, compact copy; an empty set is no
 * field at all, so a workspace without trades saves as before. */
export function withTradeRecords<T extends { trades?: TradeRecords }>(
  workspace: T,
  records: TradeRecords,
): T {
  const next = { ...workspace };
  if (
    !records.entries.length &&
    !records.venueAccounts?.length &&
    !records.paymentAccounts?.length &&
    !records.settings?.costBasis &&
    !records.importTemplates?.length
  ) {
    delete next.trades;
    return next;
  }
  const clean: TradeRecords = { entries: records.entries };
  if (records.venueAccounts?.length) clean.venueAccounts = records.venueAccounts;
  if (records.paymentAccounts?.length) clean.paymentAccounts = records.paymentAccounts;
  if (records.settings?.costBasis) clean.settings = { costBasis: records.settings.costBasis };
  if (records.importTemplates?.length) clean.importTemplates = records.importTemplates;
  return { ...next, trades: parseTradeRecords(clean) };
}
