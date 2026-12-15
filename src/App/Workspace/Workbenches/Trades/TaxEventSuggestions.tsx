import { useId } from 'react';
import { short } from '../../../../Core/Formatting';
import type { PriceAt } from '../../../../Core/Workspace/Trades/ledger';
import {
  assetSwapLegKey,
  confirmAssetSwapTrades,
  type AssetSwapLeg,
  type AssetSwapSuggestions,
} from '../../../../Core/Workspace/Trades/assetSwapTrades';
import {
  confirmLightningPaymentSale,
  type LightningPaymentRecord,
  type LightningPaymentSuggestions,
} from '../../../../Core/Workspace/Trades/lightningPaymentTrades';
import type { ProvenanceResult } from '../../../../Core/Workspace/Provenance/provenance';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { germanDate } from '../../../../Core/Workspace/Trades/lots';
import { useLocale, useTranslation } from '../../../i18n';
import { displayDay } from './tradesView';
import { useTradesFormat } from './useTradesFormat';

/**
 * Suggested tax events in Buys & sells (decisions T4 and T5): a Lightning payment explained as
 * sent to someone else is a sale at market price, and a round trip through Monero or another
 * coin a sale at market price when the bitcoin left and a purchase when it came back. Nothing is
 * recorded until the user confirms; a trade that lost its link is offered for linking again.
 */
export function TaxEventSuggestions({
  lightning,
  assetSwaps,
  workspace,
  provenance,
  active,
  priceAt,
  onChange,
  onNotice,
}: {
  lightning?: LightningPaymentSuggestions;
  assetSwaps?: AssetSwapSuggestions;
  workspace: Workspace;
  provenance: ProvenanceResult | undefined;
  active: boolean;
  priceAt?: PriceAt;
  onChange: (update: (workspace: Workspace) => Workspace) => void;
  onNotice: (message: string) => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const { btc, fiat, privateText } = useTradesFormat();
  const lightningId = useId();
  const swapsId = useId();
  const payments = [...(lightning?.sales ?? []), ...(lightning?.relinks ?? [])];
  const legs = [
    ...(assetSwaps?.sales ?? []),
    ...(assetSwaps?.purchases ?? []),
    ...(assetSwaps?.relinks ?? []),
  ];
  const blocked = assetSwaps?.blocked ?? [];
  if (!payments.length && !legs.length && !blocked.length) return null;
  const day = (at: string | undefined) =>
    at ? displayDay(germanDate(at), locale) : t('Unconfirmed');
  const valueText = (at: string | undefined, sats: number | undefined) => {
    const price = at && sats !== undefined ? priceAt?.(new Date(at)) : undefined;
    return price !== undefined && sats !== undefined
      ? t('{amount} at market price', {
          amount: fiat(Math.round(((price * sats) / 1e8) * 100) / 100, 'EUR', 2, locale),
        })
      : t('No market price for this day');
  };
  const apply = (update: (current: Workspace) => Workspace, done: string, failed: string) => {
    try {
      update(workspace);
    } catch (cause) {
      onNotice(t(cause instanceof Error ? cause.message : failed));
      return;
    }
    onChange(update);
    onNotice(t(done));
  };
  const recordPayment = (record: LightningPaymentRecord) =>
    apply(
      (current) => confirmLightningPaymentSale(current, record.ref),
      record.unlinkedTradeId
        ? 'Linked the payment to its sale again. What you entered for the sale is kept.'
        : 'Recorded the Lightning payment as a sale. Its EUR value is the market price until you enter another.',
      'Could not record the sale.',
    );
  const recordLegs = (records: readonly AssetSwapLeg[]) =>
    apply(
      (current) => confirmAssetSwapTrades(current, provenance, records.map(assetSwapLegKey)),
      records.length === 1
        ? 'Recorded the payment of the round trip. Its EUR value is the market price until you enter another.'
        : 'Recorded the payments of the round trip. Their EUR value is the market price until you enter another.',
      'Could not record the round trip.',
    );
  const mediumName = (leg: AssetSwapLeg) =>
    leg.mediumName ?? (leg.medium === 'monero' ? 'Monero' : t('another coin'));
  const legText = (leg: AssetSwapLeg) => (
    <>
      {day(leg.occurredAt)} · {leg.kind === 'sell' ? t('Sold') : t('Bought')}{' '}
      {leg.sats === undefined ? t('unknown amount') : `${btc(leg.sats, locale)} BTC`} ·{' '}
      {leg.kind === 'sell'
        ? t('into {medium}', { medium: privateText(mediumName(leg)) })
        : t('back from {medium}', { medium: privateText(mediumName(leg)) })}
    </>
  );
  const legReference = (leg: AssetSwapLeg) => {
    const id = leg.txid ?? leg.entry?.entryId ?? '';
    return (
      <code className="muted" title={privateText(id)}>
        {privateText(short(id))}
      </code>
    );
  };
  // One button records every open leg of a round trip together.
  const openByLink = new Map<string, AssetSwapLeg[]>();
  for (const leg of legs)
    openByLink.set(leg.bridgeId, [...(openByLink.get(leg.bridgeId) ?? []), leg]);
  return (
    <section className="trade-liquid-swaps compact-controls">
      {payments.length > 0 && (
        <section aria-labelledby={lightningId}>
          <h3 id={lightningId}>
            {t('Lightning payments to record as sales ({count})', { count: payments.length })}
          </h3>
          <p className="small muted">
            {t(
              'You said these Lightning payments went to someone else. For tax that is a sale of bitcoin at market value. Nothing is recorded until you confirm.',
            )}
          </p>
          <ul className="trade-liquid-swap-list">
            {payments.map((record) => (
              <li key={record.ref.counterpartyId + ':' + record.ref.entryId}>
                <span>
                  {day(record.occurredAt)} · {t('Paid')} {btc(record.sats, locale)} BTC
                  {record.note && <> · {privateText(record.note)}</>}
                </span>
                <span className="muted">{valueText(record.occurredAt, record.sats)}</span>
                <button
                  type="button"
                  className={record.unlinkedTradeId ? undefined : 'primary'}
                  disabled={!active}
                  aria-label={t('Record the Lightning payment of {date} as a sale', {
                    date: day(record.occurredAt),
                  })}
                  onClick={() => recordPayment(record)}
                >
                  {record.unlinkedTradeId ? t('Link again') : t('Record sale')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(legs.length > 0 || blocked.length > 0) && (
        <section aria-labelledby={swapsId}>
          <h3 id={swapsId}>
            {t('Round trips through another coin to record ({count})', { count: legs.length })}
          </h3>
          <p className="small muted">
            {t(
              'Leaving bitcoin for Monero or another coin is a sale at market value, and coming back a purchase at market value whose holding period starts again. Nothing is recorded until you confirm.',
            )}
          </p>
          <ul className="trade-liquid-swap-list">
            {legs.map((leg) => (
              <li key={assetSwapLegKey(leg)}>
                <span>{legText(leg)}</span>
                <span className="muted">{valueText(leg.occurredAt, leg.sats)}</span>
                {legReference(leg)}
                <button
                  type="button"
                  className={leg.unlinkedTradeId ? undefined : 'primary'}
                  disabled={!active}
                  aria-label={
                    leg.kind === 'sell'
                      ? t('Record the payment of {date} as a sale', { date: day(leg.occurredAt) })
                      : t('Record the payment of {date} as a purchase', {
                          date: day(leg.occurredAt),
                        })
                  }
                  onClick={() => recordLegs([leg])}
                >
                  {leg.unlinkedTradeId
                    ? t('Link again')
                    : leg.kind === 'sell'
                      ? t('Record sale')
                      : t('Record purchase')}
                </button>
              </li>
            ))}
            {blocked.map((leg) => (
              <li key={assetSwapLegKey(leg)}>
                <span>{legText(leg)}</span>
                <span className="muted">
                  {leg.blocked === 'bisq-import'
                    ? t('An imported Bisq trade already lists this transaction.')
                    : leg.blocked === 'own-answer'
                      ? t('You marked this payment as your own. Review the Lightning entry first.')
                      : leg.blocked === 'own-transfer'
                        ? t('This payment is a transfer between your accounts.')
                        : leg.blocked === 'has-trade'
                          ? t('Another purchase or sale is recorded on this payment.')
                          : t('The amount of this payment is not known.')}
                </span>
                {legReference(leg)}
              </li>
            ))}
          </ul>
          {[...openByLink.values()].some((group) => group.length > 1) && (
            <p>
              {[...openByLink.values()]
                .filter((group) => group.length > 1)
                .map((group) => (
                  <button
                    key={group[0].bridgeId}
                    type="button"
                    disabled={!active}
                    onClick={() => recordLegs(group)}
                  >
                    {t('Record the whole round trip into {medium} ({count})', {
                      medium: privateText(mediumName(group[0])),
                      count: group.length,
                    })}
                  </button>
                ))}
            </p>
          )}
        </section>
      )}
    </section>
  );
}
