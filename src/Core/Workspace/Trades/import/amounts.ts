// Portions adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker) @ f7c63dfa.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// Exact decimal handling for exchange amounts. Amounts are read as text and converted to integer
// sats or cents without passing through binary floating point, so 0.1 + 0.2 style errors cannot
// change a row. The localized number rules come from BTC-Tracker's Revolut X parser.

import { MAX_MONEY_SATS } from '../../../Bitcoin/amount';
import type { FiatCurrency } from '../tradeDraft';

export const TRADE_FIAT_CURRENCIES = [
  'EUR',
  'USD',
  'CHF',
  'GBP',
] as const satisfies readonly FiatCurrency[];

/** A supported fiat currency code, or undefined for anything else (PLN, USDT, ...). */
export function fiatCurrency(code: string): FiatCurrency | undefined {
  const upper = code.trim().toUpperCase();
  return (TRADE_FIAT_CURRENCIES as readonly string[]).includes(upper)
    ? (upper as FiatCurrency)
    : undefined;
}

const CURRENCY_SYMBOLS: [RegExp, string][] = [
  [/zł|pln/i, 'PLN'],
  [/€|eur/i, 'EUR'],
  [/£|gbp/i, 'GBP'],
  [/chf/i, 'CHF'],
  [/\$|usd/i, 'USD'],
];

/** The currency named or symbolized in an amount ("44 500,00$" is USD, "0,00 PLN" is PLN). */
export function currencyInAmount(raw: string): string | undefined {
  for (const [pattern, code] of CURRENCY_SYMBOLS) if (pattern.test(raw)) return code;
  return undefined;
}

/**
 * Reduces an amount such as "44 500,00$", "0,00011234", "$1,252.41", "1.234,56 €", "-0.5 BTC" or
 * "1116.22401PLN" to a plain decimal string ("-1234.56"), or undefined when it holds no number.
 *
 * With `decimal: '.'` commas are always thousands separators. With `'auto'` the last of comma and
 * dot is the decimal separator, and a single comma followed by exactly three digits after a
 * non-zero integer part is a thousands separator.
 */
export function plainDecimal(raw: string, decimal: '.' | ',' | 'auto' = '.'): string | undefined {
  const prefix = raw.slice(0, Math.max(0, raw.search(/\d/)));
  const negative = /[-−]/.test(prefix) || (prefix.includes('(') && raw.includes(')'));
  let text = raw.replace(/[^\d.,]/g, '');
  if (!/\d/.test(text)) return undefined;
  if (decimal === '.') text = text.replace(/,/g, '');
  else if (decimal === ',') text = text.replace(/\./g, '').replace(',', '.');
  else {
    const lastComma = text.lastIndexOf(',');
    const lastDot = text.lastIndexOf('.');
    if (lastComma > -1 && lastDot > -1) {
      text =
        lastComma > lastDot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
    } else if (lastComma > -1) {
      const parts = text.split(',');
      const decimals = parts[parts.length - 1];
      const integer = parts.slice(0, -1).join('');
      const thousands = parts.length > 2 || (decimals.length === 3 && !/^0*$/.test(integer));
      text = thousands ? parts.join('') : `${integer}.${decimals}`;
    }
  }
  if ((text.match(/\./g) ?? []).length > 1) return undefined;
  if (text.startsWith('.')) text = `0${text}`;
  if (text.endsWith('.')) text = text.slice(0, -1);
  text = text.replace(/^0+(?=\d)/, '');
  return negative && /[1-9]/.test(text) ? `-${text}` : text;
}

/** Scales a plain decimal string to an integer of `places` decimals, rounding half away from zero. */
export function decimalToUnits(plain: string, places: number): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(plain);
  if (!match) throw new Error(`Not a decimal number: ${plain}`);
  const [, sign, whole, fraction = ''] = match;
  const kept = fraction.slice(0, places).padEnd(places, '0');
  let units = BigInt(whole + kept);
  if ((fraction[places] ?? '0') >= '5') units += 1n;
  return sign ? -units : units;
}

/**
 * Signed integer sats from a bitcoin amount ("0.00297BTC", "-0,0005"). Undefined for an empty
 * cell; throws for an amount beyond the 21 million BTC supply.
 */
export function parseSats(raw: string, decimal: '.' | ',' | 'auto' = '.'): number | undefined {
  const plain = plainDecimal(raw, decimal);
  if (plain === undefined) return undefined;
  const sats = decimalToUnits(plain, 8);
  if (sats > BigInt(MAX_MONEY_SATS) || sats < -BigInt(MAX_MONEY_SATS))
    throw new Error('Bitcoin amount exceeds the supply.');
  return Number(sats);
}

const MAX_CENTS = 100_000_000_000_000n;

/** Signed integer cents from a fiat amount. Undefined for an empty cell. */
export function parseCents(raw: string, decimal: '.' | ',' | 'auto' = '.'): number | undefined {
  const plain = plainDecimal(raw, decimal);
  if (plain === undefined) return undefined;
  const cents = decimalToUnits(plain, 2);
  if (cents > MAX_CENTS || cents < -MAX_CENTS) throw new Error('Fiat amount is too large.');
  return Number(cents);
}

/** A cents integer as the two-decimal number drafts carry. */
export const centsToAmount = (cents: number) => Math.abs(cents) / 100;

/** Cents for `sats` at a price of `priceCents` per bitcoin, rounded half away from zero. */
export function satsTimesPrice(sats: number, priceCents: number): number {
  const product = BigInt(Math.abs(sats)) * BigInt(Math.abs(priceCents));
  return Number((product + 50_000_000n) / 100_000_000n);
}
