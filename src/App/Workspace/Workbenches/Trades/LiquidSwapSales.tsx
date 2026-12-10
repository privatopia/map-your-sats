import { useId } from 'react';
import { short } from '../../../../Core/Formatting';
import type { PriceAt } from '../../../../Core/Workspace/Trades/ledger';
import {
  confirmLiquidSwapSale,
  type LiquidSwapRecord,
  type LiquidSwapSuggestions,
} from '../../../../Core/Workspace/Trades/liquidSwapTrades';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { useLocale, useTranslation } from '../../../i18n';
import { formatLiquidAmount } from '../../Wallets/liquidFormat';
import { germanDate } from '../../../../Core/Workspace/Trades/lots';
import { displayDay } from './tradesView';
import { useTradesFormat } from './useTradesFormat';

/** The other side of a swap, such as "1,234.50 EURx". */
export function swapLegText(leg: LiquidSwapRecord['swap']['received'], locale?: string): string {
  return `${formatLiquidAmount(BigInt(leg.amount), leg.asset.precision, locale)} ${leg.asset.ticker}`;
}

/** What confirmed swap sales received, by trade ID, to show beside their EUR question. */
export function swapSaleReceipts(
  swaps: readonly LiquidSwapRecord[],
  locale?: string,
): Map<string, string> {
  const receipts = new Map<string, string>();
  for (const record of swaps)
    if (record.tradeId && record.swap.direction === 'from-bitcoin')
      receipts.set(record.tradeId, swapLegText(record.swap.received, locale));
  return receipts;
}

/**
 * Liquid swaps in Buys & sells. A swap of L-BTC into EURx or USDt is a sale of bitcoin at market
 * value; it is suggested and recorded only when the user confirms it. A swap back into L-BTC
 * has no tax rule yet, so it is listed without a suggested purchase.
 */
export function LiquidSwapSales({
  swaps,
  workspace,
  active,
  priceAt,
  onChange,
  onNotice,
}: {
  swaps: LiquidSwapSuggestions;
  workspace: Workspace;
  active: boolean;
  priceAt?: PriceAt;
  onChange: (update: (workspace: Workspace) => Workspace) => void;
  onNotice: (message: string) => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const { btc, fiat, privateText } = useTradesFormat();
  const salesId = useId();
  const reverseId = useId();
  if (!swaps.sales.length && !swaps.reverse.length) return null;
  const day = (record: LiquidSwapRecord) =>
    record.occurredAt ? displayDay(germanDate(record.occurredAt), locale) : t('Unconfirmed');
  const confirm = (records: readonly LiquidSwapRecord[]) => {
    const apply = (current: Workspace) =>
      records.reduce((next, record) => confirmLiquidSwapSale(next, record.txid), current);
    try {
      apply(workspace);
    } catch (cause) {
      onNotice(t(cause instanceof Error ? cause.message : 'Could not record the sale.'));
      return;
    }
    onChange(apply);
    onNotice(
      t(
        records.length === 1
          ? 'Recorded the swap as a sale. Its EUR value is the market price until you enter another.'
          : 'Recorded {count} swaps as sales. Their EUR value is the market price until you enter another.',
        { count: records.length },
      ),
    );
  };
  const marketValue = (record: LiquidSwapRecord) => {
    const price = record.occurredAt ? priceAt?.(new Date(record.occurredAt)) : undefined;
    return price === undefined
      ? undefined
      : Math.round(((price * record.swap.sent.amount) / 1e8) * 100) / 100;
  };
  return (
    <section className="trade-liquid-swaps compact-controls">
      {swaps.sales.length > 0 && (
        <section aria-labelledby={salesId}>
          <div className="fifo-questions-heading">
            <h3 id={salesId}>
              {t('Liquid swaps to record as sales ({count})', { count: swaps.sales.length })}
            </h3>
            {swaps.sales.length > 1 && (
              <button type="button" disabled={!active} onClick={() => confirm(swaps.sales)}>
                {t('Record all as sales ({count})', { count: swaps.sales.length })}
              </button>
            )}
          </div>
          <p className="small muted">
            {t(
              'Swapping L-BTC into a stablecoin is a sale of bitcoin at market value. Nothing is recorded until you confirm.',
            )}
          </p>
          <ul className="trade-liquid-swap-list">
            {swaps.sales.map((record) => {
              const value = marketValue(record);
              return (
                <li key={record.txid}>
                  <span>
                    {day(record)} · {t('Sold')} {btc(record.swap.sent.amount, locale)} L-BTC ·{' '}
                    {t('received {amount}', {
                      amount: privateText(swapLegText(record.swap.received, locale)),
                    })}
                  </span>
                  <span className="muted">
                    {value !== undefined
                      ? t('{amount} at market price', { amount: fiat(value, 'EUR', 2, locale) })
                      : t('No market price for this day')}
                  </span>
                  <code className="muted" title={privateText(record.txid)}>
                    {privateText(short(record.txid))}
                  </code>
                  <button
                    type="button"
                    className="primary"
                    disabled={!active}
                    aria-label={t('Record the swap of {date} as a sale', { date: day(record) })}
                    onClick={() => confirm([record])}
                  >
                    {t('Record sale')}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {swaps.reverse.length > 0 && (
        <section aria-labelledby={reverseId}>
          <h3 id={reverseId}>{t('Swaps into L-BTC ({count})', { count: swaps.reverse.length })}</h3>
          <p className="small muted">
            {t(
              'No tax rule is set for swapping a stablecoin into L-BTC yet, so no purchase is suggested.',
            )}
          </p>
          <ul className="trade-liquid-swap-list">
            {swaps.reverse.map((record) => (
              <li key={record.txid}>
                <span>
                  {day(record)} ·{' '}
                  {t('received {amount}', {
                    amount: `${btc(record.swap.received.amount, locale)} L-BTC`,
                  })}{' '}
                  ·{' '}
                  {t('paid {amount}', {
                    amount: privateText(swapLegText(record.swap.sent, locale)),
                  })}
                </span>
                <code className="muted" title={privateText(record.txid)}>
                  {privateText(short(record.txid))}
                </code>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
