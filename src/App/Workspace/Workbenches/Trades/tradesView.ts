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
  account: 'Choose the venue account',
  kind: 'Choose buy or sell',
  sats: 'Enter the BTC amount',
  date: 'Enter the date',
  fiat: 'Enter the fiat amount',
  'transaction-not-loaded': 'Load the linked transaction',
};

export const issueSummary = (row: LedgerRow) =>
  row.issues.map((issue) => ISSUE_TEXT[issue]).join('; ');

/** BTC with eight grouped decimals, without the unit (the column names it). */
export function btc(sats: number | undefined): string {
  return sats === undefined ? '' : formatBitcoinAmount(sats).replace(/ BTC$/, '');
}

const fiatFormats = new Map<string, Intl.NumberFormat>();
export function fiat(value: number | undefined, currency = 'EUR', digits = 2): string {
  if (value === undefined) return '';
  const key = `${currency}:${digits}`;
  let format = fiatFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    fiatFormats.set(key, format);
  }
  return format.format(value);
}

export function percent(value: number | undefined): string {
  if (value === undefined) return '';
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;
}

/** Date (and time when recorded) for the table. */
export function tradeDateText(row: Pick<LedgerRow, 'occurredAt' | 'time'>): string {
  if (row.time === undefined || !row.occurredAt) return '';
  const date = new Date(row.time);
  const day = date.toISOString().slice(0, 10);
  return row.occurredAt.length === 10 ? day : `${day} ${date.toISOString().slice(11, 16)}`;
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
export function btcInput(sats: number | undefined): string {
  if (sats === undefined) return '';
  return `${Math.floor(sats / 1e8)}.${String(sats % 1e8).padStart(8, '0')}`;
}

export const todayDate = () => new Date().toISOString().slice(0, 10);
