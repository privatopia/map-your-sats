import type { MatchFactor, ScoredMatch } from '../../../../../Core/Workspace/FiatPayments/matching';
import { PLATFORM_PROFILES } from '../../../../../Core/Workspace/FiatPayments/platformProfiles';
import type { FiatPayment } from '../../../../../Core/Workspace/FiatPayments/fiatPayments';
import type { useTranslation } from '../../../../i18n';

type Translate = ReturnType<typeof useTranslation>;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * A payment date as the user reads it: a calendar date as is, a timestamp as date and time in
 * `timeZone` (the zone the statement was read in, or this device's).
 */
export function paymentDateText(date: string, timeZone: string): string {
  if (date.length <= 10) return date;
  const time = Date.parse(date);
  if (!Number.isFinite(time)) return date;
  let format = dateTimeFormats.get(timeZone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat('sv-SE', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
    } catch {
      return `${date.slice(0, 10)} ${date.slice(11, 16)}`;
    }
    dateTimeFormats.set(timeZone, format);
  }
  return format.format(time);
}

/** A signed percentage, such as "+4.1 %". */
export function signedPercent(value: number, decimals = 1): string {
  const scale = 10 ** decimals;
  const rounded = Math.round(value * scale) / scale;
  const shown = Object.is(rounded, -0) ? 0 : rounded;
  return `${shown > 0 ? '+' : ''}${shown.toFixed(decimals)} %`;
}

function bandText(t: Translate, match: Pick<ScoredMatch, 'band'>) {
  return t('{min} to {max} %', {
    min: (Math.round(match.band.min * 10) / 10).toString(),
    max: (Math.round(match.band.max * 10) / 10).toString(),
  });
}

/** "Arrived 6 h after the payment" and its variants, as the engine words them. */
export function delayText(
  t: Translate,
  delayMs: number,
  dateOnly: boolean,
  direction: FiatPayment['direction'],
): string {
  const paid = direction === 'paid';
  const after = delayMs >= 0;
  const amount = Math.abs(delayMs);
  if (dateOnly) {
    const days = Math.floor(amount / DAY_MS);
    if (after && days === 0)
      return t(paid ? 'Arrived on the payment day' : 'Sent on the payment day');
    const count = after ? days : Math.max(1, Math.ceil(amount / DAY_MS));
    if (count === 1)
      return t(
        paid
          ? after
            ? 'Arrived 1 day after the payment day'
            : 'Arrived 1 day before the payment day'
          : after
            ? 'Sent 1 day after the payment day'
            : 'Sent 1 day before the payment day',
      );
    return t(
      paid
        ? after
          ? 'Arrived {count} days after the payment day'
          : 'Arrived {count} days before the payment day'
        : after
          ? 'Sent {count} days after the payment day'
          : 'Sent {count} days before the payment day',
      { count },
    );
  }
  const hours = amount / HOUR_MS;
  const span =
    hours < 48
      ? t('{count} h', { count: Math.max(1, Math.round(hours)) })
      : t('{count} days', { count: Math.round(hours / 24) });
  return t(
    paid
      ? after
        ? 'Arrived {span} after the payment'
        : 'Arrived {span} before the payment'
      : after
        ? 'Sent {span} after the payment'
        : 'Sent {span} before the payment',
    { span },
  );
}

/** A scoring reason in the user's language. Unknown factors keep the engine's English. */
export function factorText(
  t: Translate,
  factor: MatchFactor,
  match: Pick<ScoredMatch, 'band' | 'platform' | 'delayMs'>,
  direction: FiatPayment['direction'],
): string {
  const platform = PLATFORM_PROFILES[match.platform]?.name ?? match.platform;
  const platformName = t(platform);
  const values = factor.values ?? {};
  switch (factor.id) {
    case 'premium-inside':
    case 'premium-near':
      return t(
        factor.id === 'premium-inside'
          ? 'Premium {premium}, inside the {platform} band ({band})'
          : 'Premium {premium}, near the {platform} band ({band})',
        {
          premium: signedPercent(Number(values.premium ?? 0)),
          platform: platformName,
          band: bandText(t, match),
        },
      );
    case 'deposit-unusual':
      return t('Assumes an unusual security deposit of {deposit}', {
        deposit: `${Number(values.depositPercent ?? 0).toFixed(1)} %`,
      });
    case 'in-window':
      return t('{delay}, inside the {platform} window', {
        delay: delayText(t, match.delayMs, values.dateOnly === 1, direction),
        platform: platformName,
      });
    case 'lightning-rail':
      return t(
        direction === 'paid'
          ? 'Received over Lightning, as {platform} settles'
          : 'Paid over Lightning, as {platform} settles',
        { platform: platformName },
      );
    case 'rail-unusual':
      return t(
        factor.label.includes('Lightning')
          ? '{platform} does not settle over Lightning'
          : '{platform} does not settle with bitcoin on chain',
        { platform: platformName },
      );
    case 'same-counterparty':
      return t(
        direction === 'paid'
          ? "Already assigned to this payment's sender"
          : "Already assigned to this payment's recipient",
      );
    case 'only-candidate':
      return t(
        direction === 'paid'
          ? 'Only arrival that fits this payment'
          : 'Only payment that fits this payment',
      );
    case 'several-candidates':
      return t('{count} candidates fit this payment', { count: Number(values.count ?? 0) });
    case 'contested':
      return t(
        Number(values.count) === 1
          ? 'Also fits 1 other payment'
          : 'Also fits {count} other payments',
        { count: Number(values.count ?? 0) },
      );
    case 'escrow-input':
      return factor.label.startsWith('Paid from a single')
        ? t('Paid from a single script input, like an escrow release')
        : t('Paid from several script inputs, like a batched escrow release');
    default:
      return t(factor.label);
  }
}

/** Fixed parts of reader messages and their German, for messages that carry a value. */
const MESSAGE_PATTERNS: readonly [RegExp, string][] = [
  [/^Date "(.*)" not recognised$/s, 'Date "{value}" not recognised'],
  [/^Currency "(.*)" is not supported$/s, 'Currency "{value}" is not supported'],
  [/^Not booked \((.*)\)$/s, 'Not booked ({value})'],
  [/^Not completed \((.*)\)$/s, 'Not completed ({value})'],
  [/^No sign or direction: read as (paid|received)$/, 'No sign or direction: read as {value}'],
  [/^Revolut fee of (.*) not included$/s, 'Revolut fee of {value} not included'],
  [/^Paste at most (\d+) rows\.$/, 'Paste at most {value} rows.'],
  [
    /^camt\.053\.001\.(\d+) is read like 001\.08 but was not checked\.$/,
    'camt.053.001.{value} is read like 001.08 but was not checked.',
  ],
];

/** A message of the bank readers or the payment edits in the user's language. */
export function readerMessage(t: Translate, message: string): string {
  for (const [pattern, key] of MESSAGE_PATTERNS) {
    const found = pattern.exec(message);
    if (!found) continue;
    const value = found[1];
    return t(key, { value: value === 'paid' || value === 'received' ? t(value) : value });
  }
  return t(message);
}
