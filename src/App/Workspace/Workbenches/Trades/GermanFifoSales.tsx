import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { TaxSlice } from '../../../../Core/Workspace/Trades/germanFifo';
import type { TaxYearSale } from './taxYearResult';
import { useLocale, useTranslation } from '../../../i18n';
import { useTradesFormat } from './useTradesFormat';

interface SaleLinks {
  location: (pool: string) => string;
  day: (at: string) => string;
  renderReference?: (id: string, label?: string) => ReactNode;
  /** Bookings valued at the market price until the user confirms. */
  marketPriced?: ReadonlySet<string>;
  /** Open FIFO step by step at a sale, from the button that asked for it. */
  showStep?: (saleId: string, launcher: HTMLButtonElement) => void;
}

export function GermanFifoSales({
  sales,
  year,
  ...links
}: SaleLinks & { sales: TaxYearSale[]; year: number }) {
  const t = useTranslation();
  return (
    <section className="fifo-sales" aria-label={t('Sales in the tax year')}>
      <h4>
        {t('Sales in the tax year')} ({sales.length})
      </h4>
      {sales.length === 0 ? (
        <p>{t('No sales recorded for {year}.', { year })}</p>
      ) : (
        sales.map((sale) => <Sale key={sale.row.id} sale={sale} {...links} />)
      )}
    </section>
  );
}

function Sale({
  sale,
  location,
  day,
  renderReference,
  marketPriced,
  showStep,
}: SaleLinks & { sale: TaxYearSale }) {
  const t = useTranslation();
  const locale = useLocale();
  // Amounts, places and references are masked while privacy mode is on.
  const { btc, privateText, profitOrLoss } = useTradesFormat();
  const { row, slices, feeSlices } = sale;
  // The sale's result includes the BTC its fee disposed of.
  const lots = [...slices, ...feeSlices];
  const venue = row.accountId
    ? location('account:' + row.accountId)
    : row.walletIds.map((wallet) => location('wallet:' + wallet)).join(', ');
  const date = row.occurredAt && day(row.occurredAt);
  const duration = slices[0]?.heldDays;
  const partialGain = sale.unresolvedSats !== undefined && sale.unresolvedSats > 0;
  const commonDays = duration !== undefined && slices.every((slice) => slice.heldDays === duration);
  const assumedZeroCost = lots.some((slice) => slice.assumedZeroCost);
  const estimated =
    !!marketPriced &&
    (marketPriced.has(row.id) ||
      lots.some((slice) => !!slice.acquisition && marketPriced.has(slice.acquisition)));
  return (
    <details className="fifo-sale">
      <summary>
        <ChevronRight size={16} aria-hidden="true" className="fifo-sale-chevron" />
        <span className="fifo-sale-summary">
          <span className="fifo-sale-identity">
            <strong>{date}</strong>
            {venue && <span>{privateText(venue)}</span>}
            {row.trade.externalRef && <small>{privateText(row.trade.externalRef)}</small>}
          </span>
          <span className="fifo-sale-quantity">
            {row.sats === undefined
              ? t('BTC amount missing')
              : t('{amount} BTC sold', { amount: btc(row.sats, locale) })}
          </span>
          <span className="fifo-sale-result">
            {lots.some((slice) => slice.period === 'Within one year') ? (
              <span>
                {sale.within === undefined
                  ? t('Result within one year unknown')
                  : t(
                      partialGain
                        ? 'Within one year so far: {result}'
                        : 'Within one year: {result}',
                      { result: profitOrLoss(sale.within) },
                    )}
              </span>
            ) : (
              lots.length > 0 &&
              lots.every((slice) => slice.period === 'Over one year') && (
                <span>{t('All BTC held over one year')}</span>
              )
            )}
            {commonDays && (
              <small>
                {t(duration === 1 ? 'Held for one day' : 'Held for {days} days', {
                  days: duration,
                })}
              </small>
            )}
            {sale.unresolvedSats !== undefined && sale.unresolvedSats > 0 && (
              <span>
                {t('{amount} BTC unresolved', { amount: btc(sale.unresolvedSats, locale) })}
              </span>
            )}
            {assumedZeroCost && (
              <small>{t('Cost 0 assumed for BTC without a matching purchase')}</small>
            )}
            {estimated && (
              <small className="fifo-market-price">{t('Market price used, please confirm')}</small>
            )}
            {sale.reasons
              .filter((reason) => reason !== 'BTC amount missing' || row.sats !== undefined)
              .map((reason) => (
                <small key={reason}>{t(reason)}</small>
              ))}
          </span>
        </span>
      </summary>
      <div className="fifo-sale-details">
        <span className="fifo-sale-actions">
          {renderReference?.(row.id, t('Open sale entry'))}
          {showStep && slices.length > 0 && (
            <button
              type="button"
              className="text-button"
              aria-haspopup="dialog"
              onClick={(event) => showStep(row.id, event.currentTarget)}
            >
              {t('Show in FIFO steps')}
            </button>
          )}
        </span>
        {lots.length > 0 && (
          <ol className="fifo-sale-lots" aria-label={t('BTC allocated to this sale')}>
            {lots.map((slice, i) => (
              <SaleLot
                key={i}
                slice={slice}
                fee={i >= slices.length}
                day={day}
                location={location}
                renderReference={renderReference}
              />
            ))}
          </ol>
        )}
      </div>
    </details>
  );
}

function SaleLot({
  slice,
  fee,
  day,
  renderReference,
}: SaleLinks & { slice: TaxSlice; fee: boolean }) {
  const t = useTranslation();
  const locale = useLocale();
  const { btc, fiat } = useTradesFormat();
  const date = slice.acquired && day(slice.acquired);
  const acquisition =
    slice.acquisition && renderReference?.(slice.acquisition, date || t('Open source entry'));
  return (
    <li>
      <dl className="fifo-sale-values">
        <div>
          <dt>{t('Purchase date')}</dt>
          <dd>
            {date
              ? acquisition || date
              : t(slice.assumedZeroCost ? 'No matching purchase · cost 0 assumed' : 'Unknown')}
          </dd>
          {!date && acquisition && <dd>{acquisition}</dd>}
        </div>
        <div>
          <dt>{t('BTC')}</dt>
          <dd>{btc(slice.sats, locale)}</dd>
          {fee && <dd className="small muted">{t('BTC fee')}</dd>}
        </div>
        <div>
          <dt>{t('Holding period')}</dt>
          <dd>{t(slice.period)}</dd>
          {slice.heldDays !== undefined && (
            <dd className="small muted">
              {t(slice.heldDays === 1 ? 'Held for one day' : 'Held for {days} days', {
                days: slice.heldDays,
              })}
            </dd>
          )}
        </div>
        {(['proceeds', 'cost', 'gain'] as const).map((key) => (
          <div key={key}>
            <dt>{t({ proceeds: 'Proceeds', cost: 'Cost', gain: 'Profit or loss' }[key])}</dt>
            <dd>{fiat(slice[key], 'EUR', 2, locale) || t('Unknown')}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}
