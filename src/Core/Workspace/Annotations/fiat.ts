import { z } from 'zod';

/**
 * Human-recorded fiat values of a purchase (inflow) or sale (outflow), kept beside the other
 * annotations. Absent means "not recorded", never zero. The currency is stored with each
 * value so further currencies need no migration. Prices per BTC are derived, never stored.
 */
export const FIAT_CURRENCIES = ['EUR'] as const;
export type FiatCurrency = (typeof FIAT_CURRENCIES)[number];

export interface FiatRecord {
  currency: FiatCurrency;
  /** Fiat actually paid or received, including any premium; at most two decimals. */
  amount?: number;
  /** Premium over the market price in percent; may be zero or negative. */
  premiumPercent?: number;
}

export const MAX_FIAT_AMOUNT = 1_000_000_000_000;
export const MIN_PREMIUM_PERCENT = -100;
export const MAX_PREMIUM_PERCENT = 1000;
export const MAX_FIAT_RECORDS = 50_000;

const hasTwoDecimals = (value: number) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6;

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
  })
  .refine(
    (record) => record.amount !== undefined || record.premiumPercent !== undefined,
    'An empty fiat record is stored as no record.',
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

/**
 * Record, change or clear a transaction's fiat values in one update. Fields left out keep
 * their value; `undefined` clears a field, and a record with neither field is removed.
 */
export function setTransactionFiat<T extends WithFiat>(
  workspace: T,
  txid: string,
  change: { amount?: number | undefined; premiumPercent?: number | undefined },
  currency: FiatCurrency = 'EUR',
): T {
  if (!/^[0-9a-f]{64}$/.test(txid)) throw new Error('Fiat values belong to a transaction.');
  const key = `tx:${txid}`;
  const previous = workspace.annotations.fiat?.[key];
  const merged = { ...previous, currency, ...change };
  const next: FiatRecord = { currency };
  if (merged.amount !== undefined) next.amount = merged.amount;
  if (merged.premiumPercent !== undefined) next.premiumPercent = merged.premiumPercent;
  const records = { ...workspace.annotations.fiat };
  if (next.amount === undefined && next.premiumPercent === undefined) {
    if (!previous) return workspace;
    delete records[key];
  } else {
    fiatRecordSchema.parse(next);
    if (
      previous &&
      previous.currency === next.currency &&
      previous.amount === next.amount &&
      previous.premiumPercent === next.premiumPercent
    )
      return workspace;
    records[key] = next;
  }
  const annotations = { ...workspace.annotations };
  if (Object.keys(records).length) annotations.fiat = records;
  else delete annotations.fiat;
  return { ...workspace, annotations };
}

/** Derived price per BTC; unknown without a recorded amount or a positive BTC amount. */
export function fiatPricePerBtc(amount: number | undefined, valueSats: number | undefined) {
  if (amount === undefined || !valueSats || valueSats <= 0) return undefined;
  return amount / (valueSats / 100_000_000);
}
