import { isFiatMovement } from '../tradeKinds';
// Venue importers in detection order, and duplicate checks for their drafts.

import type { TradeDraft, TradeImporter } from '../tradeDraft';
import { parseTimestamp } from './dates';
import { bitcoinDeImporter } from './bitcoinDe';
import { bitvavoImporter } from './bitvavo';
import { binanceImporter } from './binance';
import { BISQ_SOURCE, bisqImporter } from './bisq';
import { bitcoin21Importer } from './bitcoin21';
import { bitpandaImporter } from './bitpanda';
import { bitstampImporter } from './bitstamp';
import { cashAppImporter } from './cashapp';
import { coinbaseFillsImporter, coinbaseHistoryImporter } from './coinbase';
import { krakenLedgerImporter, krakenTradesImporter } from './kraken';
import { revolutXImporter } from './revolutx';
import { riverImporter } from './river';
import { strikeImporter } from './strike';

/**
 * Every venue importer. Order matters only where header sets overlap: the more specific layout
 * comes first (Cash App before Strike, the Kraken ledger before generic matches).
 */
export const TRADE_IMPORTERS: readonly TradeImporter[] = [
  bitcoinDeImporter,
  bitvavoImporter,
  krakenLedgerImporter,
  krakenTradesImporter,
  binanceImporter,
  coinbaseFillsImporter,
  coinbaseHistoryImporter,
  cashAppImporter,
  strikeImporter,
  bitcoin21Importer,
  riverImporter,
  revolutXImporter,
  bitpandaImporter,
  bitstampImporter,
  bisqImporter,
];

/** The importer whose layout `text` has, or undefined when the file needs column mapping. */
export function detectImporter(text: string): TradeImporter | undefined {
  return TRADE_IMPORTERS.find((importer) => {
    try {
      return importer.detect(text);
    } catch {
      return false;
    }
  });
}

export function importerById(id: string): TradeImporter | undefined {
  return TRADE_IMPORTERS.find((importer) => importer.id === id);
}

/** What identifies a trade already in the ledger, for duplicate checks. `scope` is the venue
 * account or wallet it is booked on (`tradeScope`); absent, the place is unknown. */
export type TradeDraftIdentity = Pick<
  TradeDraft,
  | 'source'
  | 'externalRef'
  | 'kind'
  | 'occurredAt'
  | 'sats'
  | 'fiatAmount'
  | 'fiatCurrency'
  | 'feeAmount'
  | 'feeCurrency'
> & { scope?: string };

/** The place a trade is booked on, for duplicate checks: its venue account, else its wallet,
 * else none (''). */
export const tradeScope = (target: { accountId?: string; walletId?: string }): string =>
  target.accountId
    ? 'account:' + target.accountId
    : target.walletId
      ? 'wallet:' + target.walletId
      : '';

/** A venue reference as a trade stores it (`tradeFromDraft`): trimmed, at most 200 characters;
 * blank is none. */
const storedReference = (ref: string | undefined) => ref?.trim().slice(0, 200) || undefined;

/** A fee as a trade stores it: whole sats in BTC, else cents. */
const storedFee = (draft: TradeDraftIdentity) =>
  draft.feeAmount === undefined || !draft.feeCurrency
    ? ''
    : `${draft.feeCurrency === 'BTC' ? Math.round(draft.feeAmount) : Math.round(draft.feeAmount * 100) / 100}|${draft.feeCurrency}`;

/**
 * Duplicate key of a draft: source and venue reference, and whether it is a fee leg, when the
 * export has one, otherwise source, kind, time and amount (River, Revolut X and Bitstamp rows
 * carry no id). A fee leg adds its amount and currency: a venue can book several fees under one
 * reference.
 */
export function tradeDraftKey(draft: TradeDraftIdentity): string {
  const amount = isFiatMovement(draft.kind)
    ? `${draft.fiatAmount}|${draft.fiatCurrency}`
    : draft.sats;
  const ref = storedReference(draft.externalRef);
  const fee = draft.kind === 'fee' ? storedFee(draft) : '';
  if (draft.source === 'bitvavo' && ref)
    return JSON.stringify([draft.source, draft.kind, ref, ...(fee ? [fee] : [])]);
  // A venue can give a fee leg its trade's reference; it is a booking of its own.
  return ref
    ? `${draft.source}|ref|${draft.kind === 'fee' ? `fee|${fee}|` : ''}${ref}`
    : `${draft.source}|row|${draft.kind}|${draft.occurredAt}|${amount}${fee ? '|' + fee : ''}`;
}

/**
 * For each draft, whether it repeats an existing trade, or an earlier draft of the same file with
 * the same venue reference. Rows without a reference are compared only with existing trades:
 * two identical fills in one second are legitimate. `scopes`, parallel to `drafts`, gives the
 * place each draft is booked on (`tradeScope`): then only a trade on the same place repeats it,
 * so two venues may use the same order id. A draft or trade without a known place is compared
 * with those on any place. A Bisq trade ID belongs to the trade across wallets and accounts.
 */
export function findDuplicates(
  drafts: readonly TradeDraft[],
  existing: readonly TradeDraftIdentity[],
  scopes: readonly (string | undefined)[] = [],
): boolean[] {
  const scopedKey = (key: string, scope: string) => JSON.stringify([scope, key]);
  const anywhere = new Set<string>();
  const unplaced = new Set<string>();
  const placed = new Set<string>();
  const remember = (key: string, scope: string | undefined) => {
    anywhere.add(key);
    if (scope === undefined) unplaced.add(key);
    else placed.add(scopedKey(key, scope));
  };
  for (const identity of existing) remember(tradeDraftKey(identity), identity.scope);
  return drafts.map((draft, index) => {
    const scope =
      draft.source === BISQ_SOURCE && storedReference(draft.externalRef)
        ? undefined
        : scopes[index];
    const seen = (key: string) =>
      scope === undefined
        ? anywhere.has(key)
        : placed.has(scopedKey(key, scope)) || unplaced.has(key);
    const key = tradeDraftKey(draft);
    if (seen(key)) return true;
    if (!storedReference(draft.externalRef) && draft.occurredAt.length === 10) {
      // Previously the same file yielded midnight in its configured zone.
      // Compare that one legacy instant; other times on the date remain distinct.
      const midnight = parseTimestamp(draft.occurredAt + ' 00:00', {
        timeZone: draft.dateOnlyTimeZone,
      });
      if (midnight && seen(tradeDraftKey({ ...draft, occurredAt: midnight }))) return true;
    }
    if (storedReference(draft.externalRef)) remember(key, scope);
    return false;
  });
}
