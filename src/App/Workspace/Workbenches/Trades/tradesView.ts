import { t, getLocale } from '../../../i18n';
import { formatBitcoinAmount } from '../../../../Core/Formatting';
import type { FiatMethod } from '../../../../Core/Workspace/Annotations/fiat';
import type { TradeIssue, LedgerRow } from '../../../../Core/Workspace/Trades/ledger';
import type { PaymentAccountType, TradeKind } from '../../../../Core/Workspace/Trades/tradeRecords';

export const KIND_NAMES: Record<TradeKind, string> = {
  buy: 'Buy',
  sell: 'Sell',
  withdrawal: 'Withdrawal',
  deposit: 'Deposit',
  fee: 'Fee',
  'affiliate-credit': 'BTC affiliate credit',
  'rebate-credit': 'BTC rebate',
  'fiat-deposit': 'Fiat deposit',
  'fiat-withdrawal': 'Fiat withdrawal',
  'fiat-affiliate': 'Fiat affiliate credit',
  'fiat-rebate': 'Fiat rebate',
};

export const METHOD_NAMES: Record<FiatMethod, string> = {
  sepa: 'SEPA transfer',
  cash: 'Cash',
  card: 'Card',
  voucher: 'Voucher',
  other: 'Other',
};

export const PAYMENT_TYPE_NAMES: Record<PaymentAccountType, string> = {
  cash: 'Cash',
  bank: 'Bank',
  card: 'Card',
  other: 'Other',
};

/** What a "?" row still needs, in the words of the editor fields. */
export const ISSUE_TEXT: Record<TradeIssue, string> = {
  link: 'Link a transaction or venue account',
  kind: 'Choose buy or sell',
  sats: 'Enter the BTC amount',
  date: 'Enter the date',
  fiat: 'Enter the fiat amount',
  'transaction-not-loaded': 'Load the linked transaction',
};

export const issueSummary = (row: LedgerRow) =>
  row.issues.map((issue) => t(ISSUE_TEXT[issue])).join('; ');

/*
 * These formatters show the real values: exports and copies use them directly. Text on screen
 * comes from `useTradesFormat()`, whose `btc`, `fiat`, `privateText` and `profitOrLoss` mask the
 * value while privacy mode is on.
 */

/** BTC with eight grouped decimals, without the unit (the column names it). */
export function btc(sats: number | undefined, locale = getLocale()): string {
  return sats === undefined
    ? ''
    : formatBitcoinAmount(sats)
        .replace(/ BTC$/, '')
        .replace('.', locale === 'de' ? ',' : '.');
}

/** Label the economic result so a loss cannot be mistaken for tax due. */
export function profitOrLoss(value: number, amountText: (value: number) => string = fiat) {
  const amount = amountText(Math.abs(value));
  if (value === 0) return t('Break-even ({amount})', { amount });
  return t(value < 0 ? '{amount} loss' : '{amount} profit', { amount });
}

const fiatFormats = new Map<string, Intl.NumberFormat>();
export function fiat(
  value: number | undefined,
  currency = 'EUR',
  digits = 2,
  locale = getLocale(),
): string {
  if (value === undefined) return '';
  // A value that rounds to zero shows as zero, never "−€0".
  if (Math.abs(value) < 0.5 / 10 ** digits) value = 0;
  const key = `${locale}:${currency}:${digits}`;
  let format = fiatFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    fiatFormats.set(key, format);
  }
  return format.format(value);
}

/** A change in percent. Privacy mode keeps it visible: it reveals no amount. */
export function percent(value: number | undefined, locale = getLocale()): string {
  if (value === undefined) return '';
  // A value that rounds to zero shows as "0.0%", never "−0.0%" or "+0.0%".
  if (Math.abs(value) < 0.05) value = 0;
  return `${value > 0 ? '+' : ''}${value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false })}%`;
}

/** Date (and time when recorded) for the table. */
export function tradeDateText(
  row: Pick<LedgerRow, 'occurredAt' | 'time'>,
  locale = getLocale(),
): string {
  if (row.time === undefined || !row.occurredAt) return '';
  const date = new Date(row.time);
  const day = displayDay(row.occurredAt, locale);
  return row.occurredAt.length === 10 ? day : `${day} ${date.toISOString().slice(11, 16)}`;
}

export function displayDay(iso: string, locale = getLocale()): string {
  const date = new Date(iso);
  if (locale === 'de')
    return date.toLocaleDateString('de-DE', {
      timeZone: 'UTC',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  // An expanded year (`+010000-…`) keeps all its digits.
  const text = date.toISOString();
  return text.slice(0, text.indexOf('T'));
}

/** Reads a typed BTC amount (dot or comma, up to eight decimals) as sats. Empty is undefined. */
export function parseBtcAmount(text: string): number | undefined {
  const value = text.trim().replace(/[\s ]/g, '').replace(',', '.');
  if (!value) return undefined;
  if (!/^\d+(\.\d{1,8})?$/.test(value))
    throw new Error('Enter a BTC amount with at most eight decimals, such as 0.0125.');
  const [whole, fraction = ''] = value.split('.');
  const sats = Number(whole) * 100_000_000 + Number(fraction.padEnd(8, '0'));
  if (!Number.isSafeInteger(sats) || sats <= 0) throw new Error('Enter a positive BTC amount.');
  return sats;
}

/** BTC text for an input from sats, without grouping. */
export function btcInput(sats: number | undefined, locale = getLocale()): string {
  if (sats === undefined) return '';
  return `${Math.floor(sats / 1e8)}${locale === 'de' ? ',' : '.'}${String(sats % 1e8).padStart(8, '0')}`;
}

export const todayDate = () => new Date().toISOString().slice(0, 10);

export function numberInput(value: number, locale = getLocale()) {
  return String(value).replace('.', locale === 'de' ? ',' : '.');
}
