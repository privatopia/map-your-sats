// Outside payments: fiat the user paid or received for bitcoin outside an exchange, such as a
// bank transfer to a P2P seller. The matcher pairs each with an inflow (paid: a purchase) or an
// outflow (received: a sale).
//
// The persisted shape mirrors `trades.fiatPayments` of workspace version 11. These types are kept
// in this one module so they can be replaced by re-exports of the schema types once the version
// 11 records are in place; nothing else in this folder declares a payment field.

import {
  FIAT_CURRENCIES,
  isTradeDate,
  MAX_FIAT_AMOUNT,
  type FiatCurrency,
} from '../Annotations/fiat';

/** Where a payment came from. `mapped`: a bank CSV read through a column mapping or preset. */
export const FIAT_PAYMENT_SOURCES = [
  'manual',
  'paste',
  'revolut-csv',
  'camt053',
  'mapped',
] as const;
export type FiatPaymentSource = (typeof FIAT_PAYMENT_SOURCES)[number];

export const FIAT_PAYMENT_STATUSES = ['open', 'matched', 'dismissed'] as const;
export type FiatPaymentStatus = (typeof FIAT_PAYMENT_STATUSES)[number];

export const FIAT_PAYMENT_DIRECTIONS = ['paid', 'received'] as const;
/** `paid`: the user paid fiat, a purchase. `received`: the user was paid, a sale. */
export type FiatPaymentDirection = (typeof FIAT_PAYMENT_DIRECTIONS)[number];

export interface FiatPayment {
  id: string;
  /** `YYYY-MM-DD` or an ISO 8601 timestamp with offset. */
  date: string;
  /** Positive, at most two decimals. */
  amount: number;
  currency: FiatCurrency;
  direction: FiatPaymentDirection;
  /** P2P platform name, such as Bisq or RoboSats; selects the matching profile. */
  platform?: string;
  /** The platform or person counterparty, when chosen. */
  counterpartyId?: string;
  note?: string;
  source: FiatPaymentSource;
  /** The statement's own reference for the row, to find it again on a re-import. */
  externalRef?: string;
  status: FiatPaymentStatus;
  /** The trade a confirmed match created; set exactly when `status` is `matched`. */
  tradeId?: string;
  /** Candidates the user said were not this payment, as candidate keys. */
  rejectedCandidates?: string[];
}

export const MAX_FIAT_PAYMENTS = 5_000;
export const MAX_REJECTED_CANDIDATES = 100;
export const MAX_FIAT_PAYMENT_NOTE = 1_000;
export const MAX_FIAT_PAYMENT_PLATFORM = 100;
export const MAX_FIAT_PAYMENT_REF = 200;

export { FIAT_CURRENCIES, type FiatCurrency };

const ISO_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** A calendar date or an ISO 8601 timestamp with an offset, as `FiatPayment.date` holds. */
export function isFiatPaymentDate(value: string): boolean {
  if (isTradeDate(value)) return true;
  return ISO_WITH_OFFSET.test(value) && !Number.isNaN(Date.parse(value));
}

/** A positive amount with at most two decimals inside the fiat budget. */
export function isFiatPaymentAmount(value: number): boolean {
  return (
    Number.isFinite(value) &&
    value > 0 &&
    value <= MAX_FIAT_AMOUNT &&
    Number(value.toFixed(2)) === value
  );
}

export const isFiatCurrency = (value: string): value is FiatCurrency =>
  (FIAT_CURRENCIES as readonly string[]).includes(value);

/** Two or more IBAN-shaped groups: country code, check digits, then 11 to 30 letters or digits,
 * optionally in blocks of four separated by single spaces. */
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g;

/** Removes anything shaped like an IBAN from free text, so a note never keeps one. */
export function withoutIban(text: string): string {
  return text
    .replace(IBAN, '[IBAN]')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
