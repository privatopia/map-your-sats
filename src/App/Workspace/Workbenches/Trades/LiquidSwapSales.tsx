import { useId } from 'react';
import { short } from '../../../../Core/Formatting';
import type { PriceAt } from '../../../../Core/Workspace/Trades/ledger';
import {
  confirmLiquidSwapPurchase,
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

/**
 * What the other side of each confirmed swap trade was, by trade ID, to show beside its EUR
 * question: what a sale received, or what a purchase paid.
 */
export function swapTradeReceipts(
  swaps: readonly LiquidSwapRecord[],
  locale?: string,
): Map<string, string> {
  const receipts = new Map<string, string>();
  for (const record of swaps) {
    if (!record.tradeId) continue;
    if (record.swap.direction === 'from-bitcoin')
      receipts.set(record.tradeId, swapLegText(record.swap.received, locale));
    else if (record.swap.direction === 'to-bitcoin')
      receipts.set(record.tradeId, swapLegText(record.swap.sent, locale));
  }
  return receipts;
}

/**
 * Liquid swaps in Buys & sells. A swap of L-BTC into EURx or USDt is a sale of bitcoin at market
 * value, and a swap back into L-BTC a purchase at market value. Each is suggested and recorded
 * only when the user confirms it. A swap whose trade lost its link is offered for linking that
 * trade again, and wallets still being scanned are named, since their swaps are not listed yet.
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
  const purchasesId = useId();
  const relinksId = useId();
  const incomplete = (workspace.wallets.liquid ?? []).filter((wallet) =>
    swaps.incompleteWalletIds.includes(wallet.id),
  );
  if (!swaps.sales.length && !swaps.purchases.length && !swaps.relinks.length && !incomplete.length)
    return null;
  const day = (record: LiquidSwapRecord) =>
    record.occurredAt ? displayDay(germanDate(record.occurredAt), locale) : t('Unconfirmed');
  const confirmOne = (current: Workspace, record: LiquidSwapRecord) =>
    record.swap.direction === 'from-bitcoin'
      ? confirmLiquidSwapSale(current, record.txid)
      : confirmLiquidSwapPurchase(current, record.txid);
  const confirm = (records: readonly LiquidSwapRecord[], done: string, failed: string) => {
    const apply = (current: Workspace) => records.reduce(confirmOne, current);
    try {
      apply(workspace);
    } catch (cause) {
      onNotice(t(cause instanceof Error ? cause.message : failed));
      return;
    }
    onChange(apply);
    onNotice(t(done, { count: records.length }));
  };
  const recordSales = (records: readonly LiquidSwapRecord[]) =>
    confirm(
      records,
      records.length === 1
        ? 'Recorded the swap as a sale. Its EUR value is the market price until you enter another.'
        : 'Recorded {count} swaps as sales. Their EUR value is the market price until you enter another.',
      'Could not record the sale.',
    );
  const recordPurchases = (records: readonly LiquidSwapRecord[]) =>
    confirm(
      records,
      records.length === 1
        ? 'Recorded the swap as a purchase. Its EUR value is the market price until you enter another.'
        : 'Recorded {count} swaps as purchases. Their EUR value is the market price until you enter another.',
      'Could not record the purchase.',
    );
  const relink = (record: LiquidSwapRecord) =>
    confirm(
      [record],
      'Linked the swap to its trade again. What you entered for the trade is kept.',
      'Could not link the swap.',
    );
  const marketValue = (record: LiquidSwapRecord, sats: number) => {
    const price = record.occurredAt ? priceAt?.(new Date(record.occurredAt)) : undefined;
    return price === undefined ? undefined : Math.round(((price * sats) / 1e8) * 100) / 100;
  };
  const valueText = (record: LiquidSwapRecord, sats: number) => {
    const value = marketValue(record, sats);
    return value !== undefined
      ? t('{amount} at market price', { amount: fiat(value, 'EUR', 2, locale) })
      : t('No market price for this day');
  };
  const txid = (record: LiquidSwapRecord) => (
    <code className="muted" title={privateText(record.txid)}>
      {privateText(short(record.txid))}
    </code>
  );
  const saleText = (record: LiquidSwapRecord) => (
    <>
      {day(record)} · {t('Sold')} {btc(record.swap.sent.amount, locale)} L-BTC ·{' '}
      {t('received {amount}', { amount: privateText(swapLegText(record.swap.received, locale)) })}
    </>
  );
  const purchaseText = (record: LiquidSwapRecord) => (
    <>
      {day(record)} · {t('Bought')} {btc(record.swap.received.amount, locale)} L-BTC ·{' '}
      {t('paid {amount}', { amount: privateText(swapLegText(record.swap.sent, locale)) })}
    </>
  );
  return (
    <section className="trade-liquid-swaps compact-controls">
      {incomplete.length > 0 && (
        <p className="small muted">
          {t('Swaps of {wallets} are suggested once their scan is complete.', {
            wallets: incomplete.map((wallet) => wallet.name).join(', '),
          })}
        </p>
      )}
      {swaps.sales.length > 0 && (
        <section aria-labelledby={salesId}>
          <div className="fifo-questions-heading">
            <h3 id={salesId}>
              {t('Liquid swaps to record as sales ({count})', { count: swaps.sales.length })}
            </h3>
            {swaps.sales.length > 1 && (
              <button type="button" disabled={!active} onClick={() => recordSales(swaps.sales)}>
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
            {swaps.sales.map((record) => (
              <li key={record.txid}>
                <span>{saleText(record)}</span>
                <span className="muted">{valueText(record, record.swap.sent.amount)}</span>
                {txid(record)}
                <button
                  type="button"
                  className="primary"
                  disabled={!active}
                  aria-label={t('Record the swap of {date} as a sale', { date: day(record) })}
                  onClick={() => recordSales([record])}
                >
                  {t('Record sale')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {swaps.purchases.length > 0 && (
        <section aria-labelledby={purchasesId}>
          <div className="fifo-questions-heading">
            <h3 id={purchasesId}>
              {t('Liquid swaps to record as purchases ({count})', {
                count: swaps.purchases.length,
              })}
            </h3>
            {swaps.purchases.length > 1 && (
              <button
                type="button"
                disabled={!active}
                onClick={() => recordPurchases(swaps.purchases)}
              >
                {t('Record all as purchases ({count})', { count: swaps.purchases.length })}
              </button>
            )}
          </div>
          <p className="small muted">
            {t(
              'Swapping a stablecoin into L-BTC is a purchase of bitcoin at market value on the swap day. Nothing is recorded until you confirm.',
            )}
          </p>
          <ul className="trade-liquid-swap-list">
            {swaps.purchases.map((record) => (
              <li key={record.txid}>
                <span>{purchaseText(record)}</span>
                <span className="muted">{valueText(record, record.swap.received.amount)}</span>
                {txid(record)}
                <button
                  type="button"
                  className="primary"
                  disabled={!active}
                  aria-label={t('Record the swap of {date} as a purchase', { date: day(record) })}
                  onClick={() => recordPurchases([record])}
                >
                  {t('Record purchase')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {swaps.relinks.length > 0 && (
        <section aria-labelledby={relinksId}>
          <h3 id={relinksId}>
            {t('Recorded Liquid swaps found again ({count})', { count: swaps.relinks.length })}
          </h3>
          <p className="small muted">
            {t(
              'These swaps were recorded, left the workspace and are back. Linking keeps what you entered for each trade.',
            )}
          </p>
          <ul className="trade-liquid-swap-list">
            {swaps.relinks.map((record) => (
              <li key={record.txid}>
                <span>
                  {record.swap.direction === 'from-bitcoin'
                    ? saleText(record)
                    : purchaseText(record)}
                </span>
                {txid(record)}
                <button
                  type="button"
                  disabled={!active}
                  aria-label={t('Link the swap of {date} to its trade again', {
                    date: day(record),
                  })}
                  onClick={() => relink(record)}
                >
                  {t('Link again')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
