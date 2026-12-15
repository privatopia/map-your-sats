// Outside payments: fiat the user paid or received for bitcoin outside an exchange, such as a
// bank transfer to a P2P seller. The matcher pairs each with an inflow (paid: a purchase) or an
// outflow (received: a sale).
//
// The persisted shape is `trades.fiatPayments` of workspace version 11, declared with the trade
// records; this module re-exports it with the checks the edits and readers share.

import { FIAT_CURRENCIES, MAX_FIAT_AMOUNT, type FiatCurrency } from '../Annotations/fiat';
import { isTradeTime, type FiatPayment } from '../Trades/tradeRecords';

export {
  FIAT_PAYMENT_SOURCES,
  FIAT_PAYMENT_STATUSES,
  MAX_FIAT_PAYMENTS,
  MAX_REJECTED_CANDIDATES,
  fiatPaymentCandidateKey,
  parseFiatPaymentCandidateKey,
  type FiatPayment,
  type FiatPaymentCandidate,
  type FiatPaymentSource,
  type FiatPaymentStatus,
} from '../Trades/tradeRecords';

export const FIAT_PAYMENT_DIRECTIONS = [
  'paid',
  'received',
] as const satisfies readonly FiatPayment['direction'][];
/** `paid`: the user paid fiat, a purchase. `received`: the user was paid, a sale. */
export type FiatPaymentDirection = FiatPayment['direction'];

export const MAX_FIAT_PAYMENT_NOTE = 1_000;
export const MAX_FIAT_PAYMENT_PLATFORM = 100;
export const MAX_FIAT_PAYMENT_REF = 200;

export { FIAT_CURRENCIES, type FiatCurrency };

/** A calendar date or an ISO 8601 timestamp with an offset, as `FiatPayment.date` holds. */
export function isFiatPaymentDate(value: string): boolean {
  return isTradeTime(value);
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
