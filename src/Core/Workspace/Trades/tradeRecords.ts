import { TRADE_KINDS, isBtcCredit, isFiatMovement, type TradeKind } from './tradeKinds';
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
export { TRADE_KINDS, type TradeKind } from './tradeKinds';

export const PAYMENT_ACCOUNT_TYPES = IMPORT_PAYMENT_TYPES;
export type PaymentAccountType = (typeof PAYMENT_ACCOUNT_TYPES)[number];

export const COST_BASIS_METHODS = ['fifo', 'moving-average'] as const;
export type CostBasisMethod = (typeof COST_BASIS_METHODS)[number];

export type TradeFeeCurrency = FiatCurrency | 'BTC';

export const FIAT_AMOUNT_SOURCES = ['market-price', 'entered'] as const;
export type FiatAmountSource = (typeof FIAT_AMOUNT_SOURCES)[number];

/** Whether the trade holds the EUR value its `fiatAmountSource` describes. */
export function hasSourcedEurValue(trade: Trade): boolean {
  if (isBtcCredit(trade.kind)) return trade.creditBasisEur !== undefined;
  if (trade.eurValue !== undefined) return true;
  return trade.fiatAmount !== undefined && (trade.fiatCurrency ?? 'EUR') === 'EUR';
}

/** The BTC fee a trade records, in sats. */
const btcFeeOf = (trade: Trade) => (trade.feeCurrency === 'BTC' ? trade.feeAmount : undefined);

/** Keep the source marker only while the value it describes is unchanged since `previous`.
 * A EUR value answered for an amount in another currency goes with it when that amount,
 * its currency, the BTC amount or the kind changes. */
export function withCurrentEurSource(previous: Trade | undefined, next: Trade): Trade {
  const result = withCurrentSource(previous, next);
  // The gross sats belong to the basis: whoever sets a basis (an answer, or the editor) sets the
  // gross it covers with it, so they go only with the basis.
  if (result.creditBasisSats === undefined || result.creditBasisEur !== undefined) return result;
  const { creditBasisSats: _sats, ...rest } = result;
  return rest;
}

function withCurrentSource(previous: Trade | undefined, next: Trade): Trade {
  if (
    next.eurValue !== undefined &&
    ((next.fiatCurrency ?? 'EUR') === 'EUR' ||
      next.fiatAmount === undefined ||
      (previous &&
        (previous.fiatAmount !== next.fiatAmount ||
          previous.fiatCurrency !== next.fiatCurrency ||
          previous.sats !== next.sats ||
          previous.kind !== next.kind)))
  ) {
    const { eurValue: _value, fiatAmountSource: _source, ...rest } = next;
    return rest;
  }
  if (!next.fiatAmountSource || !previous) return next;
  // The same EUR value saved again as entered keeps the source it had.
  if (
    next.fiatAmountSource === 'entered' &&
    (next.eurValue !== undefined || next.creditBasisEur !== undefined) &&
    previous.eurValue === next.eurValue &&
    previous.creditBasisEur === next.creditBasisEur
  ) {
    const { fiatAmountSource: _entered, ...rest } = next;
    next = previous.fiatAmountSource
      ? { ...rest, fiatAmountSource: previous.fiatAmountSource }
      : rest;
    if (!next.fiatAmountSource) return next;
  }
  // A confirmed market price is the price of the booking's day times its BTC amount, for a
  // credit its gross receipt including the withheld BTC fee. A new amount, fee or date drops
  // it with its marker, so the EUR question returns for the new values.
  if (
    previous.fiatAmountSource === 'market-price' &&
    next.fiatAmountSource === 'market-price' &&
    (previous.sats !== next.sats ||
      previous.occurredAt !== next.occurredAt ||
      (isBtcCredit(next.kind) && btcFeeOf(previous) !== btcFeeOf(next)))
  ) {
    if (isBtcCredit(next.kind)) {
      if (previous.creditBasisEur === next.creditBasisEur) {
        const { creditBasisEur: _basis, fiatAmountSource: _source, ...rest } = next;
        return rest;
      }
    } else if (next.eurValue !== undefined) {
      if (previous.eurValue === next.eurValue) {
        const { eurValue: _value, fiatAmountSource: _source, ...rest } = next;
        return rest;
      }
    } else if (
      previous.fiatAmount === next.fiatAmount &&
      previous.fiatCurrency === next.fiatCurrency
    ) {
      const {
        fiatAmount: _amount,
        fiatCurrency: _currency,
        fiatAmountSource: _source,
        ...rest
      } = next;
      return rest;
    }
  }
  // A EUR value or credit basis the user typed over the previous one, for the same booking.
  if (
    next.fiatAmountSource === 'entered' &&
    (previous.eurValue !== next.eurValue || previous.creditBasisEur !== next.creditBasisEur) &&
    previous.kind === next.kind &&
    previous.sats === next.sats &&
    previous.fiatAmount === next.fiatAmount &&
    previous.fiatCurrency === next.fiatCurrency
  )
    return next;
  if (
    previous.fiatAmountSource === next.fiatAmountSource &&
    previous.kind === next.kind &&
    previous.fiatAmount === next.fiatAmount &&
    previous.fiatCurrency === next.fiatCurrency &&
    previous.creditBasisEur === next.creditBasisEur &&
    previous.eurValue === next.eurValue
  )
    return next;
  const { fiatAmountSource: _dropped, ...rest } = next;
  return rest;
}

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
  /** User-confirmed total EUR acquisition basis of the gross BTC credit, including applicable fees. */
  creditBasisEur?: number;
  /** The gross sats `creditBasisEur` was answered for: the credit with every BTC fee withheld
   * from it, also fee bookings tied to it. While the gross differs the answer no longer
   * counts and the EUR question returns. Set with every basis, answered or typed in the
   * editor. Absent: a basis saved without it, which counts while no fee booking is tied to the
   * credit; otherwise the question returns once. */
  creditBasisSats?: number;
  /** The EUR value of a buy or sale whose `fiatAmount` is in another currency, as the user
   * answered it. It goes when that amount, its currency, the BTC amount or the kind changes. */
  eurValue?: number;
  /** How the user answered a missing EUR value: the market price of the day, or an amount they
   * entered. It describes `fiatAmount` (EUR), `eurValue`, or `creditBasisEur` on a BTC credit.
   * `entered` also when typed in the editor over `eurValue` or `creditBasisEur`. Absent: the
   * value came from an import or the editor's paid or received amount. Changing that value
   * otherwise drops the marker. */
  fiatAmountSource?: FiatAmountSource;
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
  /** Liquid transaction this trade records, such as the sale an L-BTC swap into a stablecoin
   * is (version 10). Never together with `txid`; one trade per Liquid transaction. */
  liquidTxid?: string;
  /** Venue account the trade was booked on. */
  accountId?: string;
  /** User-confirmed reciprocal movement on another own venue account. */
  pairedTransferId?: string;
  /** User excluded this entry from automatic statement matching. */
  skipAutomaticTransfer?: boolean;
  /** The user accepted purchase cost 0 for BTC this disposal sold beyond the recorded
   * purchases (German FIFO); the warning becomes a note. */
  uncoveredAcknowledged?: true;
  /** The sats beyond the recorded purchases the user accepted at cost 0. The acceptance counts
   * only while the disposal's uncovered sats do not exceed it; an acceptance saved without it
   * counts for nothing, so the user confirms again. */
  uncoveredAcknowledgedSats?: number;
  /** The user's answer for a withdrawal. True: sent to someone else, for tax a disposal at
   * the market price. False: still the user's. Absent: a decision about its reported
   * address applies, otherwise the bitcoin stayed the user's. */
  sentToSomeoneElse?: boolean;
  /** On a purchase the user entered to answer a "sold more than bought" question
   * (`enterCoveringPurchase`): the sale or trade it covers. An import compares its buys with
   * such purchases so the same purchase is not counted twice. */
  coversSaleId?: string;
  /** Own wallet that received or sent the bitcoin, for a trade not linked yet. */
  walletId?: string;
  /** The person (cash), the platform or broker (online P2P) or the venue. */
  counterpartyId?: string;
  /** Trade partner on a P2P platform, when known. */
  partnerId?: string;
  paymentAccountId?: string;
  /** Importer that created the trade, e.g. "kraken-ledger"; absent for manual entries.
   * `manual` marks a purchase the user entered to cover a sale; it needs no link. */
  source?: string;
  /** Destination or source address from an import, used to suggest a transaction. */
  address?: string;
  /** Transaction ID an import reported: a suggestion until the user links it. */
  reportedTxid?: string;
  reportedBankLast4?: string;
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
  /** No longer used: kept as saved so older answers are not lost. */
  exchangeHistoryDeclaration?: string;
  /** No longer used: kept as saved so older answers are not lost. */
  depositFunding?: {
    history: string;
    answers: Record<string, { withdrawal: string; sats: number }[]>;
  };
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

const fiatAmountSchema = z
  .number()
  .finite()
  .min(0)
  .max(MAX_FIAT_AMOUNT)
  .refine(hasTwoDecimals, 'Use at most two decimals.');

const tradeSchema = z
  .object({
    id: uuid,
    kind: z.enum(TRADE_KINDS).optional(),
    occurredAt: z.string().refine(isTradeTime, 'Use a date such as 2024-03-15.').optional(),
    sats: z.number().int().nonnegative().max(MAX_TRADE_SATS).optional(),
    fiatAmount: fiatAmountSchema.optional(),
    creditBasisEur: fiatAmountSchema.optional(),
    creditBasisSats: z.number().int().positive().max(MAX_TRADE_SATS).optional(),
    eurValue: fiatAmountSchema.optional(),
    fiatAmountSource: z.enum(FIAT_AMOUNT_SOURCES).optional(),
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
    liquidTxid: txid.optional(),
    accountId: uuid.optional(),
    pairedTransferId: uuid.optional(),
    skipAutomaticTransfer: z.boolean().optional(),
    sentToSomeoneElse: z.boolean().optional(),
    coversSaleId: uuid.optional(),
    uncoveredAcknowledged: z.literal(true).optional(),
    uncoveredAcknowledgedSats: z.number().int().positive().max(MAX_TRADE_SATS).optional(),
    walletId: uuid.optional(),
    counterpartyId: uuid.optional(),
    partnerId: uuid.optional(),
    paymentAccountId: uuid.optional(),
    source: z.string().trim().min(1).max(60).optional(),
    address: z.string().trim().min(1).max(120).optional(),
    reportedTxid: txid.optional(),
    reportedBankLast4: z
      .string()
      .regex(/^[A-Z0-9]{4}$/)
      .optional(),
  })
  .refine(
    (trade) =>
      isFiatMovement(trade.kind)
        ? trade.sats === 0 &&
          !!trade.fiatCurrency &&
          (trade.fiatAmount ?? 0) > 0 &&
          trade.feeCurrency !== 'BTC' &&
          !trade.txid &&
          !trade.liquidTxid
        : trade.sats !== 0,
    'A fiat movement needs a positive fiat amount, currency and zero BTC. Bitcoin amounts must be positive.',
  )
  .refine(
    (trade) => trade.creditBasisEur === undefined || isBtcCredit(trade.kind),
    'Clear the credit acquisition basis before changing the type.',
  )
  .refine(
    (trade) => trade.creditBasisSats === undefined || trade.creditBasisEur !== undefined,
    'The gross sats of a credit basis need the basis.',
  )
  .refine(
    (trade) =>
      trade.eurValue === undefined ||
      ((trade.kind === undefined || trade.kind === 'buy' || trade.kind === 'sell') &&
        trade.fiatAmount !== undefined &&
        (trade.fiatCurrency ?? 'EUR') !== 'EUR'),
    'A EUR value belongs to a buy or sale recorded in another currency.',
  )
  .refine(
    (trade) => trade.fiatAmountSource === undefined || hasSourcedEurValue(trade),
    'A EUR value source needs its EUR value.',
  )
  .refine(
    (trade) => trade.kind !== undefined || trade.txid !== undefined,
    'A trade needs a kind unless it is linked to a transaction.',
  )
  .refine(
    (trade) => trade.txid === undefined || trade.liquidTxid === undefined,
    'A trade records either a Bitcoin or a Liquid transaction.',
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
  exchangeHistoryDeclaration: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  depositFunding: z
    .object({
      history: z.string().regex(/^[0-9a-f]{64}$/),
      answers: z.record(
        uuid,
        z
          .array(
            z.object({ withdrawal: uuid, sats: z.number().int().positive().max(MAX_TRADE_SATS) }),
          )
          .min(1)
          .max(100),
      ),
    })
    .optional(),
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
    depositFunding?: { answers?: Record<string, unknown> };
    entries?: unknown;
    venueAccounts?: unknown;
    paymentAccounts?: unknown;
    importTemplates?: unknown;
  };
  if (raw.depositFunding?.answers && typeof raw.depositFunding.answers === 'object') {
    let parts = 0;
    for (const answer of Object.values(raw.depositFunding.answers)) {
      if (!Array.isArray(answer) || answer.length > 100 || (parts += answer.length) > MAX_TRADES)
        throw new Error('Too many transfer funding records.');
    }
  }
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

/** A Bitvavo or mapped withdrawal may report the debit including its BTC fee.
 * Bitcoin.de books its network fee separately; manual amounts already denote BTC moved. */
export function venueTransferAmounts(entry: Trade): number[] {
  if (!entry.sats) return [];
  if (
    entry.kind === 'withdrawal' &&
    (entry.source === 'bitvavo' || entry.source === 'csv') &&
    entry.feeCurrency === 'BTC' &&
    entry.feeAmount &&
    entry.feeAmount < entry.sats
  )
    return [entry.sats, entry.sats - entry.feeAmount];
  return [entry.sats];
}

/** Whether two booked movements can represent the same direct transfer, apart from existing pairs. */
export function compatibleVenueTransfers(a: Trade, b: Trade): boolean {
  const [out, incoming] = a.kind === 'withdrawal' ? [a, b] : [b, a];
  return (
    out.kind === 'withdrawal' &&
    incoming.kind === 'deposit' &&
    !!out.accountId &&
    !!incoming.accountId &&
    out.accountId !== incoming.accountId &&
    !out.txid &&
    !incoming.txid &&
    !out.walletId &&
    !incoming.walletId &&
    !!incoming.sats &&
    venueTransferAmounts(out).includes(incoming.sats) &&
    !(incoming.feeCurrency === 'BTC' && incoming.feeAmount) &&
    !(out.reportedTxid && incoming.reportedTxid && out.reportedTxid !== incoming.reportedTxid) &&
    !!out.occurredAt &&
    !!incoming.occurredAt &&
    Date.parse(out.occurredAt) <= Date.parse(incoming.occurredAt)
  );
}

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
  const entriesById = new Map(records.entries.map((entry) => [entry.id, entry]));
  const transactionTrades = new Set<string>();
  const liquidTrades = new Set<string>();
  const movements = new Set<string>();
  for (const trade of records.entries) {
    unique(trade.id, 'trade');
    if (trade.liquidTxid) {
      if (liquidTrades.has(trade.liquidTxid))
        throw new Error('A Liquid transaction carries at most one trade.');
      liquidTrades.add(trade.liquidTxid);
    }
    if (trade.accountId && !accounts.has(trade.accountId))
      throw new Error('A trade refers to a venue account that does not exist.');
    if (trade.paymentAccountId && !payments.has(trade.paymentAccountId))
      throw new Error('A trade refers to a payment account that does not exist.');
    if (trade.pairedTransferId) {
      const other = entriesById.get(trade.pairedTransferId);
      if (other?.pairedTransferId !== trade.id || !compatibleVenueTransfers(trade, other))
        throw new Error('Unlink the venue transfer before changing its booking details.');
    }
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
  // Retired answers carry over unchanged; nothing reads them, but they are the user's.
  if (records.exchangeHistoryDeclaration)
    clean.exchangeHistoryDeclaration = records.exchangeHistoryDeclaration;
  if (records.depositFunding) clean.depositFunding = records.depositFunding;
  if (records.venueAccounts?.length) clean.venueAccounts = records.venueAccounts;
  if (records.paymentAccounts?.length) clean.paymentAccounts = records.paymentAccounts;
  if (records.settings?.costBasis) clean.settings = { costBasis: records.settings.costBasis };
  if (records.importTemplates?.length) clean.importTemplates = records.importTemplates;
  return { ...next, trades: parseTradeRecords(clean) };
}
