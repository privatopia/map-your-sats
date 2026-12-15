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

/** Statement spacing has no meaning in a reference, including those saved by older imports. */
export function normalizeBankReference(reference: string): string {
  return reference.trim().replace(/\s+/g, ' ');
}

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
/** The same in any letter case, written without spaces or in blocks of four (`de89 3704 …`). */
const IBAN_ANY_CASE =
  /\b[a-z]{2}\d{2}(?:[a-z0-9]{11,30}|(?: [a-z0-9]{4}){2,7}(?: [a-z0-9]{1,4})?)\b/gi;
/** A BIC after its label ("BIC: COBADEFFXXX", "Swift-Code DEUTDEFF"). */
const LABELLED_BIC =
  /\b(?:[Bb][Ii][Cc]|[Ss][Ww][Ii][Ff][Tt])(?:[ -]?[Cc]ode)?\s*[:=]?\s*[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?\b/g;
/** A BIC on its own: bank code, ISO country, location and, with 11 characters, the branch.
 * Eight capital letters alone are also ordinary words, so those need a digit in the location
 * or a branch to count without a label. */
const BIC = /\b[A-Z]{4}([A-Z]{2})(?:[A-Z0-9]{2}[A-Z0-9]{3}|[A-Z]\d|\d[A-Z0-9])\b/g;
const BIC_SHAPE = /^[A-Z]{4}([A-Z]{2})[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/;

/** ISO 3166-1 alpha-2 codes, the country part of a BIC. */
const COUNTRIES = new Set(
  (
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ ' +
    'BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM ' +
    'DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS ' +
    'GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN ' +
    'KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ ' +
    'MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM ' +
    'PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV ' +
    'SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI ' +
    'VN VU WF WS XK YE YT ZA ZM ZW'
  ).split(' '),
);

/** Whether `token` is shaped like a BIC: eight or eleven capitals and digits with a country. */
export function isBicShaped(token: string): boolean {
  const match = BIC_SHAPE.exec(token);
  return !!match && COUNTRIES.has(match[1]);
}

/** Removes anything shaped like an IBAN from free text, so a note never keeps one. */
export function withoutIban(text: string): string {
  return text
    .replace(IBAN, '[IBAN]')
    .replace(IBAN_ANY_CASE, '[IBAN]')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Removes account data from text taken from a bank statement (a note, a reference): IBANs in any
 * letter case and BICs, labelled or in their unmistakable forms. A statement's free text never
 * keeps them.
 */
export function withoutAccountData(text: string): string {
  return withoutIban(
    text
      .replace(LABELLED_BIC, '[BIC]')
      .replace(BIC, (token, country: string) => (COUNTRIES.has(country) ? '[BIC]' : token)),
  );
}
