import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { ChevronRight, Download } from 'lucide-react';
import { Modal } from '../../../Dialogs/Modal';
import { useLocale, useTranslation } from '../../../i18n';
import { download } from '../../../../Core/Browser/download';
import type {
  FifoLot,
  FifoPoolLot,
  FifoStep,
  FifoStepOutflowSlice,
  FifoStepSlice,
  FifoTrace,
} from '../../../../Core/Workspace/Trades/fifoSteps';
import type {
  PooledFifoEurSource,
  PooledFifoMovementKind,
} from '../../../../Core/Workspace/Trades/pooledFifo';
import { exportFifoSteps } from '../../../../Core/Workspace/Trades/tradeExports';
import { KIND_NAMES, displayDay } from './tradesView';
import { useTradesFormat } from './useTradesFormat';
import './fifo-steps.css';

const PAGE = 50;
/** Pools up to this many rows open with their step; larger ones on request. */
const OPEN_POOL_LOTS = 20;
/** Lots a disposal used, listed before "Show all". */
const SLICE_ROWS = 20;
const MARKET_PRICE_UNCONFIRMED = 'Market price used, please confirm';

const MOVEMENT_NAMES: Record<Exclude<PooledFifoMovementKind, 'btc-credit'>, string> = {
  buy: 'Buy',
  'entered-buy': 'Entered purchase',
  sell: 'Sell',
  sent: 'Sent to someone else',
  'btc-fee': 'BTC fee',
  'network-fee': 'Network fee',
};

const SOURCE_NAMES: Record<PooledFifoEurSource, string> = {
  recorded: 'Recorded EUR value',
  'market-price': 'Market price',
  'market-price-confirmed': 'Market price confirmed',
  entered: 'EUR value entered',
  'trade-price': 'Trade price',
};

export interface FifoStepsDialogProps {
  trace: FifoTrace;
  /** The account or wallet of a step's trade. */
  place: (step: FifoStep) => string;
  /** Close the view and open the trade in the editor. */
  openTrade?: (tradeId: string) => void;
  /** A movement ID (a sale's trade ID) to show first. */
  focusStepId?: string;
  /** Bookings whose cost 0 the user accepted, for the CSV. */
  acknowledged?: ReadonlySet<string>;
  onClose: () => void;
}

export function FifoStepsDialog({
  trace,
  place,
  openTrade,
  focusStepId,
  acknowledged,
  onClose,
}: FifoStepsDialogProps) {
  const t = useTranslation();
  const locale = useLocale();
  // Resolved against the current trace: a price refresh rebuilds the steps.
  const target = useMemo(
    () => (focusStepId ? trace.steps.find((step) => step.id === focusStepId) : undefined),
    [trace, focusStepId],
  );
  const [year, setYear] = useState<number | undefined>(target?.year);
  // Network fees use lots but are no disposals: the filter leaves them out with the buys.
  const [onlyDisposals, setOnlyDisposals] = useState(false);
  const years = useMemo(() => [...new Set(trace.steps.map((step) => step.year))], [trace]);
  const filtered = useMemo(
    () =>
      trace.steps.filter(
        (step) => (year === undefined || step.year === year) && (!onlyDisposals || !!step.disposal),
      ),
    [trace, year, onlyDisposals],
  );
  // A bounded page of steps: from `start`, `limit` steps. A target opens the page it is on.
  const [start, setStart] = useState(() => {
    const position = target ? filtered.indexOf(target) : -1;
    return position < 0 ? 0 : Math.floor(position / PAGE) * PAGE;
  });
  const [limit, setLimit] = useState(PAGE);
  const shown = filtered.slice(start, start + limit);
  const skipped = trace.result.skipped.length;

  const showTarget = useEffectEvent(() => {
    if (!target) return;
    const element = document.getElementById(stepElementId(target.index));
    element?.scrollIntoView?.({ block: 'start' });
    element?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (focusStepId) showTarget();
  }, [focusStepId]);

  const filterBy = (next: { year?: number; onlyDisposals?: boolean }) => {
    if ('year' in next) setYear(next.year);
    if (next.onlyDisposals !== undefined) setOnlyDisposals(next.onlyDisposals);
    setStart(0);
    setLimit(PAGE);
  };

  return (
    <Modal title={t('FIFO step by step')} onClose={onClose} className="fifo-steps-dialog">
      <p className="fifo-steps-intro">
        {t(
          'FIFO uses your oldest bitcoin first: each sale takes the oldest lots still in the pool. For privately held BTC, a sale more than one year after purchase is tax-free.',
        )}
      </p>
      <div className="fifo-steps-toolbar compact-controls">
        <label className="trade-filter">
          {t('Year')}
          <select
            value={year ?? ''}
            onChange={(event) =>
              filterBy({ year: event.target.value ? Number(event.target.value) : undefined })
            }
          >
            <option value="">{t('All years')}</option>
            {years.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
        <label className="fifo-steps-check">
          <input
            type="checkbox"
            checked={onlyDisposals}
            onChange={(event) => filterBy({ onlyDisposals: event.target.checked })}
          />
          {t('Only sales and other disposals')}
        </label>
        <span className="fifo-steps-count" aria-live="polite">
          {t(filtered.length === 1 ? '{shown} of 1 step' : '{shown} of {total} steps', {
            shown: shown.length,
            total: filtered.length,
          })}
        </span>
        <button
          type="button"
          disabled={!filtered.length}
          onClick={() =>
            download(
              'fifo-steps' + (year === undefined ? '' : '-' + year) + '.csv',
              exportFifoSteps(trace, filtered, place, acknowledged),
              'text/csv;charset=utf-8',
            )
          }
        >
          <Download size={14} aria-hidden="true" />
          {' ' + t('Download unencrypted CSV')}
        </button>
      </div>
      {skipped > 0 && (
        <p className="fifo-steps-note">
          {t('Date or BTC amount missing. These bookings are not included.')} ({skipped})
        </p>
      )}
      {!trace.steps.length ? (
        !skipped && <p className="fifo-steps-empty">{t('No buys or sales recorded yet.')}</p>
      ) : !filtered.length ? (
        <p className="fifo-steps-empty">{t('No steps match this filter.')}</p>
      ) : (
        <>
          {start > 0 && (
            <button
              type="button"
              className="fifo-steps-earlier"
              onClick={() => {
                setStart((current) => Math.max(0, current - PAGE));
                setLimit((current) => current + Math.min(PAGE, start));
              }}
            >
              {t('Show {count} earlier', { count: Math.min(PAGE, start) })}
            </button>
          )}
          <ol className="fifo-steps-list">
            {shown.map((step) => (
              <StepItem
                key={step.index}
                step={step}
                trace={trace}
                place={place}
                openTrade={openTrade}
                targeted={!!focusStepId && step.id === focusStepId}
                locale={locale}
              />
            ))}
          </ol>
        </>
      )}
      {start + shown.length < filtered.length && (
        <button
          type="button"
          className="fifo-steps-more"
          onClick={() => setLimit((current) => current + PAGE)}
        >
          {t('Show {count} more', {
            count: Math.min(PAGE, filtered.length - start - shown.length),
          })}
        </button>
      )}
    </Modal>
  );
}

const stepElementId = (index: number) => 'fifo-step-' + index;

function StepItem({
  step,
  trace,
  place,
  openTrade,
  targeted,
  locale,
}: {
  step: FifoStep;
  trace: FifoTrace;
  place: (step: FifoStep) => string;
  openTrade?: (tradeId: string) => void;
  targeted: boolean;
  locale: ReturnType<typeof useLocale>;
}) {
  const t = useTranslation();
  // Amounts and places are masked while privacy mode is on; the CSV keeps them.
  const { btc, fiat, privateText, profitOrLoss } = useTradesFormat();
  const totals = trace.totalsAfter(step.index);
  const usedUp = usedUpLots(step);
  // Open with the step only when the rows the pool lists stay few.
  const [poolOpen, setPoolOpen] = useState(
    () => totals.openLots + (usedUp.length <= OPEN_POOL_LOTS ? usedUp.length : 0) <= OPEN_POOL_LOTS,
  );
  const name =
    step.movement === 'btc-credit' ? KIND_NAMES[step.tradeKind] : MOVEMENT_NAMES[step.movement];
  const feeOf =
    step.movement === 'btc-fee' && step.tradeKind !== 'fee' ? t(KIND_NAMES[step.tradeKind]) : '';
  const venue = privateText(place(step));
  const acquire = step.kind === 'acquire';
  const source = step.eurSource && t(SOURCE_NAMES[step.eurSource]);
  const awaiting =
    step.eurSource === 'market-price' && step.movement !== 'sent' && step.movement !== 'btc-fee';
  const { disposal, outflow } = step;
  return (
    <li className={'fifo-step' + (targeted ? ' is-target' : '')}>
      <h3 className="fifo-step-title" id={stepElementId(step.index)} tabIndex={-1}>
        <span className="fifo-step-number">{step.index + 1}</span>
        <span className="fifo-step-day">{displayDay(step.day, locale)}</span>
        <strong>
          {t(name)}
          {feeOf && ' (' + feeOf + ')'}
        </strong>
        <span className="fifo-step-amount">
          {(acquire ? '+' : '−') + btc(step.sats, locale) + ' BTC'}
        </span>
        {!step.outflow && (
          <span className="fifo-step-amount">
            {step.eur === undefined ? t('EUR value unknown') : fiat(step.eur, 'EUR', 2, locale)}
          </span>
        )}
        {venue && <span className="fifo-step-venue">{venue}</span>}
      </h3>
      <p className="fifo-step-meta">
        {step.eurPerBtc !== undefined && (
          <span>{t('{price} per BTC', { price: fiat(step.eurPerBtc, 'EUR', 2, locale) })}</span>
        )}
        {source && <span className={awaiting ? 'fifo-market-price' : undefined}>{source}</span>}
        {step.feeEur !== undefined && step.feeEur > 0 && (
          <span>
            {t(acquire ? 'Includes {amount} fees' : 'After {amount} fees', {
              amount: fiat(step.feeEur, 'EUR', 2, locale),
            })}
          </span>
        )}
        {step.at.length > 10 && <span className="fifo-step-time">{step.at}</span>}
        {openTrade && (
          <button type="button" className="text-button" onClick={() => openTrade(step.tradeId)}>
            {t('Open entry')}
          </button>
        )}
      </p>
      {disposal && (
        <>
          <p className="fifo-step-result">
            <span>
              {t('Cost')}: {fiat(disposal.cost, 'EUR', 2, locale) || t('Unknown')}
            </span>
            <span>
              {disposal.gain === undefined ? t('Result unknown') : profitOrLoss(disposal.gain)}
            </span>
            {disposal.marketPriced && (
              <span className="fifo-market-price">{t(MARKET_PRICE_UNCONFIRMED)}</span>
            )}
            {disposal.taxFreeSats > 0 && (
              <span>
                {t('{amount} BTC held over one year', {
                  amount: btc(disposal.taxFreeSats, locale),
                })}
              </span>
            )}
            {disposal.taxableSats > 0 && (
              <span>
                {t('{amount} BTC within one year', { amount: btc(disposal.taxableSats, locale) })}
              </span>
            )}
            {disposal.uncoveredSats > 0 && (
              <span className="fifo-step-warning">
                {t('{amount} BTC without a matching purchase, cost 0 assumed', {
                  amount: btc(disposal.uncoveredSats, locale),
                })}
              </span>
            )}
          </p>
          <SlicesTable slices={disposal.slices} soldDay={step.day} locale={locale} />
        </>
      )}
      {outflow && (
        <>
          <p className="fifo-step-result">
            <span>
              {t('Cost')}: {fiat(outflow.cost, 'EUR', 2, locale) || t('Unknown')}
            </span>
            <span>{t('No disposal, not taxable')}</span>
            {outflow.uncoveredSats > 0 && (
              <span className="fifo-step-warning">
                {t('{amount} BTC without a matching purchase', {
                  amount: btc(outflow.uncoveredSats, locale),
                })}
              </span>
            )}
          </p>
          {outflow.slices.length > 0 && <OutflowTable slices={outflow.slices} locale={locale} />}
        </>
      )}
      <details
        className="fifo-step-pool"
        open={poolOpen}
        onToggle={(event) => setPoolOpen(event.currentTarget.open)}
      >
        <summary>
          <ChevronRight size={16} aria-hidden="true" className="fifo-sale-chevron" />
          {t('Pool after this step')}
          <span className="fifo-step-pool-totals">
            {t(totals.openLots === 1 ? '{amount} BTC in 1 lot' : '{amount} BTC in {count} lots', {
              amount: btc(totals.sats, locale),
              count: totals.openLots,
            })}
            {totals.knownSats > 0 &&
              ' · ' +
                t('Cost {amount}', { amount: fiat(totals.knownCost, 'EUR', 2, locale) }) +
                (totals.knownSats < totals.sats
                  ? ' ' +
                    t('for {amount} BTC with known cost', {
                      amount: btc(totals.knownSats, locale),
                    })
                  : '')}
          </span>
        </summary>
        {poolOpen && (
          <PoolTable
            step={step}
            trace={trace}
            usedUp={usedUp.length <= OPEN_POOL_LOTS ? usedUp : []}
            locale={locale}
          />
        )}
      </details>
    </li>
  );
}

function SlicesTable({
  slices,
  soldDay,
  locale,
}: {
  slices: readonly FifoStepSlice[];
  soldDay: string;
  locale: ReturnType<typeof useLocale>;
}) {
  const t = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const { btc, fiat } = useTradesFormat();
  const amount = (value: number | undefined) => fiat(value, 'EUR', 2, locale) || t('Unknown');
  const listed = showAll ? slices : slices.slice(0, SLICE_ROWS);
  return (
    <>
      <div className="fifo-steps-scroll">
        <table className="fifo-steps-table" aria-label={t('Lots used')}>
          <thead>
            <tr>
              <th scope="col">{t('Lot')}</th>
              <th scope="col">{t('Purchase date')}</th>
              <th scope="col" className="numeric">
                {t('BTC')}
              </th>
              <th scope="col" className="numeric">
                {t('Cost')}
              </th>
              <th scope="col" className="numeric">
                {t('Proceeds')}
              </th>
              <th scope="col" className="numeric">
                {t('Profit or loss')}
              </th>
              <th scope="col">{t('Holding period')}</th>
              <th scope="col">{t('Tax-free from')}</th>
            </tr>
          </thead>
          <tbody>
            {listed.map((slice, i) => (
              <tr key={i} className={slice.assumedZeroCost ? 'is-uncovered' : undefined}>
                <th scope="row">
                  {slice.lot
                    ? t('Lot {number}', { number: slice.lot.number })
                    : t('No matching purchase')}
                  {slice.usedUp && <small>{t('Used up')}</small>}
                </th>
                <td>
                  {slice.lot
                    ? displayDay(slice.lot.acquiredDay, locale)
                    : t(slice.assumedZeroCost ? 'Cost 0 assumed' : 'Unknown')}
                </td>
                <td className="numeric">{btc(slice.sats, locale)}</td>
                <td className="numeric">
                  {amount(slice.cost)}
                  {slice.lot?.marketPriced && (
                    <small className="fifo-market-price">{t(MARKET_PRICE_UNCONFIRMED)}</small>
                  )}
                </td>
                <td className="numeric">{amount(slice.proceeds)}</td>
                <td className="numeric">{amount(slice.gain)}</td>
                <td>
                  {t(slice.period)}
                  {slice.heldDays !== undefined && (
                    <small>
                      {t(slice.heldDays === 1 ? 'Held for one day' : 'Held for {days} days', {
                        days: slice.heldDays,
                      })}
                    </small>
                  )}
                </td>
                <td>
                  {slice.lot
                    ? taxFreeText(slice.lot.taxFreeFrom, soldDay, locale, t)
                    : t('Not applicable')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {listed.length < slices.length && (
        <button type="button" className="text-button" onClick={() => setShowAll(true)}>
          {t('Show all {count} lots', { count: slices.length })}
        </button>
      )}
    </>
  );
}

/** The lots a network fee used: no proceeds, no gain, no holding period. */
function OutflowTable({
  slices,
  locale,
}: {
  slices: readonly FifoStepOutflowSlice[];
  locale: ReturnType<typeof useLocale>;
}) {
  const t = useTranslation();
  const { btc, fiat } = useTradesFormat();
  return (
    <div className="fifo-steps-scroll">
      <table className="fifo-steps-table" aria-label={t('Lots used')}>
        <thead>
          <tr>
            <th scope="col">{t('Lot')}</th>
            <th scope="col">{t('Purchase date')}</th>
            <th scope="col" className="numeric">
              {t('BTC')}
            </th>
            <th scope="col" className="numeric">
              {t('Cost')}
            </th>
          </tr>
        </thead>
        <tbody>
          {slices.map((slice, i) => (
            <tr key={i}>
              <th scope="row">
                {t('Lot {number}', { number: slice.lot.number })}
                {slice.usedUp && <small>{t('Used up')}</small>}
              </th>
              <td>{displayDay(slice.lot.acquiredDay, locale)}</td>
              <td className="numeric">{btc(slice.sats, locale)}</td>
              <td className="numeric">
                {fiat(slice.cost, 'EUR', 2, locale) || t('Unknown')}
                {slice.lot.marketPriced && (
                  <small className="fifo-market-price">{t(MARKET_PRICE_UNCONFIRMED)}</small>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Lots a disposal or network fee used up, in the order it used them. */
const usedUpLots = (step: FifoStep) =>
  [...(step.disposal?.slices ?? []), ...(step.outflow?.slices ?? [])].flatMap((slice) =>
    slice.usedUp && slice.lot ? [slice.lot] : [],
  );

function PoolTable({
  step,
  trace,
  usedUp,
  locale,
}: {
  step: FifoStep;
  trace: FifoTrace;
  /** Lots the step used up, listed before the open ones. */
  usedUp: readonly FifoLot[];
  locale: ReturnType<typeof useLocale>;
}) {
  const t = useTranslation();
  const pool = useMemo(() => trace.poolAfter(step.index), [trace, step.index]);
  const { btc, fiat } = useTradesFormat();
  const amount = (value: number | undefined) => fiat(value, 'EUR', 2, locale) || t('Unknown');
  const rows: {
    lot: FifoPoolLot | FifoLot;
    status?: string;
    left?: FifoPoolLot;
  }[] = [
    ...usedUp.map((lot) => ({ lot, status: t('Used up') })),
    ...pool.lots.map((lot) => ({
      lot,
      left: lot,
      status: lot.change && t(lot.change === 'new' ? 'New' : 'Reduced'),
    })),
  ];
  return (
    <>
      {rows.length > 0 ? (
        <div className="fifo-steps-scroll">
          <table className="fifo-steps-table" aria-label={t('Pool after this step')}>
            <thead>
              <tr>
                <th scope="col">{t('Lot')}</th>
                <th scope="col">{t('Purchase date')}</th>
                <th scope="col" className="numeric">
                  {t('BTC left')}
                </th>
                <th scope="col" className="numeric">
                  {t('Bought')}
                </th>
                <th scope="col" className="numeric">
                  {t('Cost per BTC')}
                </th>
                <th scope="col" className="numeric">
                  {t('Cost left')}
                </th>
                <th scope="col">{t('Tax-free from')}</th>
                <th scope="col">{t('Change')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ lot, left, status }) => (
                <tr
                  key={lot.number}
                  className={
                    !left ? 'is-used-up' : left.change ? 'is-changed is-' + left.change : undefined
                  }
                >
                  <th scope="row">{t('Lot {number}', { number: lot.number })}</th>
                  <td>{displayDay(lot.acquiredDay, locale)}</td>
                  <td className="numeric">{btc(left ? left.remainingSats : 0, locale)}</td>
                  <td className="numeric">{btc(lot.sats, locale)}</td>
                  <td className="numeric">
                    {lot.cost === undefined
                      ? t('Unknown')
                      : fiat((lot.cost * 1e8) / lot.sats, 'EUR', 2, locale)}
                  </td>
                  <td className="numeric">
                    {left ? amount(left.remainingCost) : fiat(0, 'EUR', 2, locale)}
                  </td>
                  <td>{taxFreeText(lot.taxFreeFrom, step.day, locale, t)}</td>
                  <td>{status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="fifo-steps-empty">{t('The pool is empty.')}</p>
      )}
      {pool.averageCost !== undefined && (
        <p className="fifo-step-average">
          {t('Average cost {amount} per BTC, for information only. FIFO does not use it.', {
            amount: fiat(pool.averageCost, 'EUR', 2, locale),
          })}
          {pool.knownSats < pool.sats &&
            ' ' +
              t('Known cost for {known} of {total} BTC', {
                known: btc(pool.knownSats, locale),
                total: btc(pool.sats, locale),
              }) +
              '.'}
        </p>
      )}
    </>
  );
}

/** The tax-free date, marked when the step's day has reached it. */
function taxFreeText(
  from: string,
  day: string,
  locale: ReturnType<typeof useLocale>,
  t: ReturnType<typeof useTranslation>,
) {
  const date = displayDay(from, locale);
  // Chronologically: an expanded year (`+010000-…`) does not sort as text.
  return Date.parse(day) >= Date.parse(from) ? t('{date} (reached)', { date }) : date;
}
