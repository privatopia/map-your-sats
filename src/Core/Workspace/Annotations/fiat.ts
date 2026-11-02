import { z } from 'zod';
import { sha256 } from '@noble/hashes/sha2.js';

/**
 * Human-recorded fiat values of a purchase (inflow) or sale (outflow), kept beside the other
 * annotations. Absent means "not recorded", never zero. The currency is stored with each
 * value so further currencies need no migration. Prices per BTC are derived, never stored.
 */
export const FIAT_CURRENCIES = ['EUR'] as const;
export type FiatCurrency = (typeof FIAT_CURRENCIES)[number];

/** A fee may be charged in fiat (trading fee) or in bitcoin (withdrawal fee). */
export const FIAT_FEE_CURRENCIES = ['EUR', 'BTC'] as const;
export type FiatFeeCurrency = (typeof FIAT_FEE_CURRENCIES)[number];

export const FIAT_METHODS = ['sepa', 'cash', 'card', 'voucher', 'other'] as const;
export type FiatMethod = (typeof FIAT_METHODS)[number];

/** A document kept outside the workspace, identified by the SHA-256 of its bytes. The file
 * itself is never stored or sent; the hash lets the user show later which file they meant. */
export interface FiatEvidence {
  name: string;
  /** Lowercase hex SHA-256 of the file. */
  sha256: string;
  note?: string;
}

export interface FiatRecord {
  currency: FiatCurrency;
  /** Fiat actually paid or received, including any premium; at most two decimals. */
  amount?: number;
  /** Premium over the market price in percent; may be zero or negative. */
  premiumPercent?: number;
  /** Fee charged for the trade, in `feeCurrency`. */
  feeAmount?: number;
  feeCurrency?: FiatFeeCurrency;
  /** How the fiat moved. */
  method?: FiatMethod;
  /** Calendar date of the trade (`YYYY-MM-DD`), which may differ from the confirmation. */
  tradeDate?: string;
  /** Exchange order, trade or withdrawal ID. */
  externalRef?: string;
  evidence?: FiatEvidence[];
}

/** Every optional field of a fiat record; the currency alone is no record. */
export type FiatChange = {
  [K in Exclude<keyof FiatRecord, 'currency'>]?: FiatRecord[K] | undefined;
};
const FIAT_FIELDS = [
  'amount',
  'premiumPercent',
  'feeAmount',
  'feeCurrency',
  'method',
  'tradeDate',
  'externalRef',
  'evidence',
] as const satisfies readonly (keyof FiatChange)[];

export const MAX_FIAT_AMOUNT = 1_000_000_000_000;
export const MIN_PREMIUM_PERCENT = -100;
export const MAX_PREMIUM_PERCENT = 1000;
export const MAX_FIAT_RECORDS = 50_000;
export const MAX_FIAT_EVIDENCE = 20;
const MAX_FEE_BTC = 21_000_000;

/**
 * True when `value` is the number a decimal with at most `places` decimals parses to. Compares
 * the rounded decimal rather than an absolute tolerance, which large amounts exceed.
 */
const hasDecimals = (places: number) => (value: number) => Number(value.toFixed(places)) === value;
const hasTwoDecimals = hasDecimals(2);

/** A real calendar date in `YYYY-MM-DD` form. */
export function isTradeDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const fiatEvidenceSchema = z.object({
  name: z.string().trim().min(1).max(200),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  note: z.string().trim().min(1).max(1000).optional(),
});

export const fiatRecordSchema = z
  .object({
    currency: z.enum(FIAT_CURRENCIES),
    amount: z
      .number()
      .finite()
      .min(0)
      .max(MAX_FIAT_AMOUNT)
      .refine(hasTwoDecimals, 'Use at most two decimals.')
      .optional(),
    premiumPercent: z
      .number()
      .finite()
      .min(MIN_PREMIUM_PERCENT)
      .max(MAX_PREMIUM_PERCENT)
      .optional(),
    feeAmount: z.number().finite().min(0).max(MAX_FIAT_AMOUNT).optional(),
    feeCurrency: z.enum(FIAT_FEE_CURRENCIES).optional(),
    method: z.enum(FIAT_METHODS).optional(),
    tradeDate: z.string().refine(isTradeDate, 'Use a date such as 2024-03-15.').optional(),
    externalRef: z.string().trim().min(1).max(200).optional(),
    evidence: z.array(fiatEvidenceSchema).min(1).max(MAX_FIAT_EVIDENCE).optional(),
  })
  .refine(
    (record) => FIAT_FIELDS.some((field) => record[field] !== undefined),
    'An empty fiat record is stored as no record.',
  )
  .refine(
    (record) => (record.feeAmount === undefined) === (record.feeCurrency === undefined),
    'A fee needs both an amount and a currency.',
  )
  .refine(
    (record) =>
      record.feeAmount === undefined ||
      (record.feeCurrency === 'BTC'
        ? record.feeAmount <= MAX_FEE_BTC && hasDecimals(8)(record.feeAmount)
        : hasTwoDecimals(record.feeAmount)),
    'Use at most two decimals for a fiat fee and eight for a bitcoin fee.',
  )
  .refine(
    (record) =>
      !record.evidence ||
      new Set(record.evidence.map((entry) => entry.sha256)).size === record.evidence.length,
    'Each evidence file is listed once.',
  );

/** Keyed by the transaction reference `tx:<txid>`. */
export const fiatRecordsSchema = z
  .record(z.string().regex(/^tx:[0-9a-f]{64}$/), fiatRecordSchema)
  .refine(
    (records) => Object.keys(records).length <= MAX_FIAT_RECORDS,
    `Workspace supports at most ${MAX_FIAT_RECORDS.toLocaleString('en-US')} fiat records.`,
  );

export type FiatRecords = Record<string, FiatRecord>;

/** Reads a typed amount. Empty is `undefined`; a comma decimal separator is accepted. */
export function parseFiatAmount(text: string): number | undefined {
  const value = text.trim().replace(/\s/g, '').replace(',', '.');
  if (!value) return undefined;
  if (!/^\d+(\.\d{1,2})?$/.test(value))
    throw new Error('Enter an amount with at most two decimals.');
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount > MAX_FIAT_AMOUNT) throw new Error('Amount is too large.');
  return amount;
}

/** Reads a typed premium percentage. Empty is `undefined`. */
export function parsePremiumPercent(text: string): number | undefined {
  const value = text.trim().replace(',', '.').replace(/%$/, '').trim();
  if (!value) return undefined;
  if (!/^[-+]?\d+(\.\d+)?$/.test(value)) throw new Error('Enter a percentage, such as 4 or -2.5.');
  const premium = Number(value);
  if (premium < MIN_PREMIUM_PERCENT || premium > MAX_PREMIUM_PERCENT)
    throw new Error(`Enter a premium between ${MIN_PREMIUM_PERCENT} and ${MAX_PREMIUM_PERCENT}%.`);
  return premium;
}

type WithFiat = { annotations: { fiat?: FiatRecords } };

export function transactionFiat(workspace: WithFiat, txid: string): FiatRecord | undefined {
  return workspace.annotations.fiat?.[`tx:${txid}`];
}

/** Reads a typed fee. Fiat fees take two decimals, bitcoin fees eight. */
export function parseFeeAmount(text: string, currency: FiatFeeCurrency): number | undefined {
  const value = text.trim().replace(/\s/g, '').replace(',', '.');
  if (!value) return undefined;
  const places = currency === 'BTC' ? 8 : 2;
  if (!new RegExp(`^\\d+(\\.\\d{1,${places}})?$`).test(value))
    throw new Error(`Enter a fee with at most ${places} decimals.`);
  const fee = Number(value);
  if (!Number.isFinite(fee) || fee > (currency === 'BTC' ? MAX_FEE_BTC : MAX_FIAT_AMOUNT))
    throw new Error('Fee is too large.');
  return fee;
}

const sameRecord = (left: FiatRecord, right: FiatRecord) =>
  left.currency === right.currency &&
  FIAT_FIELDS.every((field) => JSON.stringify(left[field]) === JSON.stringify(right[field]));

/**
 * Record, change or clear a transaction's fiat values in one update. Fields left out keep
 * their value; `undefined` clears a field, and a record with no field left is removed.
 * Clearing the fee amount also clears its currency.
 */
export function setTransactionFiat<T extends WithFiat>(
  workspace: T,
  txid: string,
  change: FiatChange,
  currency: FiatCurrency = 'EUR',
): T {
  if (!/^[0-9a-f]{64}$/.test(txid)) throw new Error('Fiat values belong to a transaction.');
  const key = `tx:${txid}`;
  const previous = workspace.annotations.fiat?.[key];
  const merged: FiatRecord = { ...previous, currency, ...change };
  if ('feeAmount' in change && change.feeAmount === undefined) merged.feeCurrency = undefined;
  if (merged.feeAmount !== undefined && merged.feeCurrency === undefined)
    merged.feeCurrency = 'EUR';
  if (merged.evidence && !merged.evidence.length) merged.evidence = undefined;
  const next: FiatRecord = { currency };
  for (const field of FIAT_FIELDS)
    if (merged[field] !== undefined) Object.assign(next, { [field]: merged[field] });
  const records = { ...workspace.annotations.fiat };
  if (!FIAT_FIELDS.some((field) => next[field] !== undefined)) {
    if (!previous) return workspace;
    delete records[key];
  } else {
    fiatRecordSchema.parse(next);
    if (previous && sameRecord(previous, next)) return workspace;
    records[key] = next;
  }
  const annotations = { ...workspace.annotations };
  if (Object.keys(records).length) annotations.fiat = records;
  else delete annotations.fiat;
  return { ...workspace, annotations };
}

/** Lowercase hex SHA-256 of a file's bytes, computed locally with WebCrypto. */
export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Largest evidence file that is fingerprinted. */
export const MAX_FIAT_EVIDENCE_BYTES = 1_000_000_000;
const EVIDENCE_CHUNK_BYTES = 8 * 1024 * 1024;

/**
 * SHA-256 of an evidence file, read in bounded chunks so a large file never sits in memory
 * whole. Larger files than `MAX_FIAT_EVIDENCE_BYTES` are refused before reading.
 */
export async function sha256HexOfFile(
  file: Blob,
  chunkBytes = EVIDENCE_CHUNK_BYTES,
): Promise<string> {
  if (file.size > MAX_FIAT_EVIDENCE_BYTES)
    throw new Error(
      `The file is larger than ${(MAX_FIAT_EVIDENCE_BYTES / 1_000_000_000).toLocaleString('en-US')} GB.`,
    );
  const hash = sha256.create();
  for (let offset = 0; offset < file.size; offset += chunkBytes)
    hash.update(new Uint8Array(await file.slice(offset, offset + chunkBytes).arrayBuffer()));
  return [...hash.digest()].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Add one evidence entry, replacing an entry for the same file. */
export function addFiatEvidence<T extends WithFiat>(
  workspace: T,
  txid: string,
  entry: FiatEvidence,
): T {
  const evidence = transactionFiat(workspace, txid)?.evidence ?? [];
  const parsed = fiatEvidenceSchema.parse(entry);
  const kept = evidence.filter((item) => item.sha256 !== parsed.sha256);
  if (kept.length >= MAX_FIAT_EVIDENCE)
    throw new Error(`A transaction keeps at most ${MAX_FIAT_EVIDENCE} evidence files.`);
  return setTransactionFiat(workspace, txid, { evidence: [...kept, parsed] });
}

export function removeFiatEvidence<T extends WithFiat>(
  workspace: T,
  txid: string,
  sha256: string,
): T {
  const evidence = transactionFiat(workspace, txid)?.evidence ?? [];
  return setTransactionFiat(workspace, txid, {
    evidence: evidence.filter((item) => item.sha256 !== sha256),
  });
}

/** Derived price per BTC; unknown without a recorded amount or a positive BTC amount. */
export function fiatPricePerBtc(amount: number | undefined, valueSats: number | undefined) {
  if (amount === undefined || !valueSats || valueSats <= 0) return undefined;
  return amount / (valueSats / 100_000_000);
}

export interface FiatPrices {
  /** Recorded amount per BTC moved. */
  price?: number;
  /** Including a fiat fee: what a purchase cost or a sale returned, per BTC. */
  netPrice?: number;
  /** Market price implied by the recorded premium. */
  marketPrice?: number;
}

/**
 * Prices derived from a record and the BTC it refers to. Purchases add a fiat fee to the cost,
 * sales subtract it from the proceeds. The premium means the same in both directions: how far
 * the traded price was above (positive) or below (negative) the market.
 */
export function fiatPrices(
  record: FiatRecord | undefined,
  valueSats: number | undefined,
  direction: 'paid' | 'received',
): FiatPrices {
  const price = fiatPricePerBtc(record?.amount, valueSats);
  if (price === undefined || !record) return {};
  const fee = record.feeCurrency === 'EUR' ? record.feeAmount : undefined;
  const netPrice =
    fee === undefined
      ? undefined
      : fiatPricePerBtc(
          Math.max(0, direction === 'paid' ? record.amount! + fee : record.amount! - fee),
          valueSats,
        );
  const marketPrice =
    record.premiumPercent !== undefined && record.premiumPercent > MIN_PREMIUM_PERCENT
      ? price / (1 + record.premiumPercent / 100)
      : undefined;
  return {
    price,
    ...(netPrice !== undefined ? { netPrice } : {}),
    ...(marketPrice !== undefined ? { marketPrice } : {}),
  };
}
