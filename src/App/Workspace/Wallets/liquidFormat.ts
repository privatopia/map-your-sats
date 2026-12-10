import type { LiquidKnownAsset } from '../../../Core/Liquid/assets';

/**
 * An exact amount of a Liquid asset in its units, from integer base units: no rounding, at
 * least `minFraction` decimals, trailing zeros beyond them dropped. Grouping and the decimal
 * separator follow the locale.
 */
export function formatLiquidAmount(
  amount: bigint,
  precision: number,
  locale?: string,
  minFraction = 2,
): string {
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const scale = 10n ** BigInt(precision);
  const whole = absolute / scale;
  let fraction = (absolute % scale).toString().padStart(precision, '0');
  while (fraction.length > Math.min(minFraction, precision) && fraction.endsWith('0'))
    fraction = fraction.slice(0, -1);
  const separator =
    new Intl.NumberFormat(locale).formatToParts(1.5).find((part) => part.type === 'decimal')
      ?.value ?? '.';
  const grouped = whole.toLocaleString(locale);
  return `${negative ? '−' : ''}${grouped}${fraction ? separator + fraction : ''}`;
}

/** An amount with its ticker, such as "1,234.50 EURx". */
export function formatAssetAmount(
  amount: bigint,
  asset: Pick<LiquidKnownAsset, 'ticker' | 'precision'>,
  locale?: string,
): string {
  return `${formatLiquidAmount(amount, asset.precision, locale, asset.ticker === 'L-BTC' ? 8 : 2)} ${asset.ticker}`;
}
