import { useId, useMemo, useState, type ReactNode } from 'react';
import { useTranslation, useLocale, type Locale } from '../../../i18n';
import { download } from '../../../../Core/Browser/download';
import {
  fifoSalesForYear,
  section23Result,
  soldOverOneYearSats,
  type FifoYear,
} from '../../../../Core/Workspace/Trades/germanFifo';
import { exportFifoAllYears, exportFifoYear } from '../../../../Core/Workspace/Trades/tradeExports';
import type { LedgerRow } from '../../../../Core/Workspace/Trades/ledger';
import type { LightningPaymentsOutsideFifo } from '../../../../Core/Workspace/Trades/lightningPaymentTrades';
import { GermanFifoSales } from './GermanFifoSales';
import { germanDate, type ReadonlyLotDisposal } from '../../../../Core/Workspace/Trades/lots';
import { salesWithOwnFees } from './taxYearResult';
import { useTradesFormat } from './useTradesFormat';

/** The build's version; absent where no build defines it (tests). */
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : undefined;

/** Other net §23 gains or losses as entered: none counts as 0, anything unreadable is NaN. */
function otherAmount(other: string) {
  const text = other.trim();
  if (!text) return 0;
  return /^-?\d+(?:[.,]\d{1,2})?$/.test(text) ? Number(text.replace(',', '.')) : NaN;
}

function displayDay(value: string, locale: Locale) {
  const day = germanDate(value);
  if (locale === 'en') return day;
  const [year, month, date] = day.split('-');
  return date + '.' + month + '.' + year;
}

type ReviewReference = {
  renderReference?: (id: string, date?: string) => ReactNode;
  /** Open FIFO step by step at a sale, from the button that asked for it. */
  showStep?: (saleId: string, launcher: HTMLButtonElement) => void;
  /** Bookings valued at the market price until the user confirms (`marketPriced`). */
  marketPriced?: ReadonlySet<string>;
  /** Bookings whose cost 0 the user accepted, for the CSV export. */
  acknowledged?: ReadonlySet<string>;
  /** The configured price source by name, for the CSV export. */
  priceSource?: string;
  /** Lightning payments left out of FIFO per tax year, for the method block. */
  lightningPayments?: ReadonlyMap<number, LightningPaymentsOutsideFifo>;
};

export function GermanFifoReport({
  reports,
  report,
  rows,
  disposals,
  selectYear,
  location,
  renderReference,
  marketPriced,
  acknowledged,
  priceSource,
  lightningPayments,
  showStep,
}: ReviewReference & {
  rows?: readonly LedgerRow[];
  /** All disposals of the calculation; the report picks those of its year. */
  disposals?: readonly ReadonlyLotDisposal[];
  reports: FifoYear[];
  report?: FifoYear;
  selectYear: (year: number) => void;
  location: (id: string) => string;
}) {
  const t = useTranslation();
  // Other private sales entered per tax year, kept while switching between years.
  const [otherByYear, setOtherByYear] = useState<Readonly<Record<number, string>>>({});
  const noYearsId = useId();
  const sources = useMemo(
    () =>
      new Map(
        (rows ?? []).flatMap((row) =>
          row.trade.fiatAmountSource ? [[row.id, row.trade.fiatAmountSource] as const] : [],
        ),
      ),
    [rows],
  );
  const exportOptions = {
    acknowledged,
    location,
    appVersion: APP_VERSION,
    priceSource,
    lightningPayments,
  };
  const years = reports.map((entry) => entry.year);
  return (
    <section className="fifo-report" aria-label={t('German FIFO report')}>
      <div className="fifo-heading compact-controls">
        <h3>{t('German FIFO report')}</h3>
        {report && (
          <label className="trade-filter">
            {t('Tax year')}
            <select
              value={report.year}
              onChange={(event) => selectYear(Number(event.target.value))}
            >
              {reports.map((r) => (
                <option key={r.year}>{r.year}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {rows?.some((row) => row.kind === 'sell' && row.time === undefined) && (
        <p>
          {t(
            'Sales without a date are not included in any tax year. Enter their dates to include them.',
          )}
        </p>
      )}
      {report ? (
        <YearDetails
          key={report.year}
          rows={rows}
          disposals={disposals}
          report={report}
          other={otherByYear[report.year] ?? ''}
          setOther={(value) => setOtherByYear((current) => ({ ...current, [report.year]: value }))}
          location={location}
          renderReference={renderReference}
          marketPriced={marketPriced}
          showStep={showStep}
        />
      ) : (
        <p id={noYearsId}>{t('No dated disposals to report.')}</p>
      )}
      <div className="fifo-exports">
        {report && (
          <button
            type="button"
            onClick={() =>
              download(
                'german-fifo-' + report.year + '.csv',
                exportFifoYear(
                  report,
                  otherAmount(otherByYear[report.year] ?? ''),
                  marketPriced,
                  sources,
                  exportOptions,
                ),
                'text/csv;charset=utf-8',
              )
            }
          >
            {t('Export unencrypted FIFO CSV')}
          </button>
        )}
        <button
          type="button"
          disabled={!years.length}
          aria-describedby={years.length ? undefined : noYearsId}
          onClick={() =>
            download(
              'german-fifo-' +
                Math.min(...years) +
                (years.length > 1 ? '-' + Math.max(...years) : '') +
                '.csv',
              exportFifoAllYears(
                reports,
                (year) => otherAmount(otherByYear[year] ?? ''),
                marketPriced,
                sources,
                exportOptions,
              ),
              'text/csv;charset=utf-8',
            )
          }
        >
          {t('Download all years, unencrypted (CSV)')}
        </button>
      </div>
      <CalculationMethod
        priceSource={priceSource}
        lightningPayments={lightningPayments}
        year={report?.year}
      />
    </section>
  );
}

function YearDetails({
  report,
  rows,
  disposals,
  location,
  renderReference,
  marketPriced,
  other,
  setOther,
  showStep,
}: ReviewReference & {
  report: FifoYear;
  rows?: readonly LedgerRow[];
  disposals?: readonly ReadonlyLotDisposal[];
  location: (id: string) => string;
  other: string;
  setOther: (value: string) => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
  // Amounts are masked while privacy mode is on; the CSV keeps them.
  const { btc, fiat, profitOrLoss } = useTradesFormat();
  const ledgerSales = useMemo(() => (rows ? fifoSalesForYear(report, rows) : []), [report, rows]);
  // Each sale with its own BTC fee; what remains are the other disposals.
  const { sales, other: otherSlices } = useMemo(
    () => salesWithOwnFees(report, ledgerSales),
    [report, ledgerSales],
  );
  const olderSats = useMemo(
    () =>
      soldOverOneYearSats(
        (disposals ?? []).filter(
          (disposal) => Number(germanDate(disposal.at).slice(0, 4)) === report.year,
        ),
      ),
    [disposals, report.year],
  );
  const complete = !report.review.length && !report.unresolvedSats;
  // Other private sales are optional: none entered counts as 0.
  const noOther = !other.trim();
  const assessment = section23Result(report, otherAmount(other));
  const provisional = !!report.provisional;
  const unknownPeriodSats = report.slices.reduce(
    (sum, slice) => sum + (slice.period === 'Unknown' ? slice.sats : 0),
    0,
  );
  const missingGainSats = report.unresolvedSats - unknownPeriodSats;
  const lotDate = (id: string | undefined, at: string | undefined) => {
    if (!at) return t('Unknown');
    const date = displayDay(at, locale);
    return (id && renderReference?.(id, date)) || date;
  };
  return (
    <>
      {unknownPeriodSats > 0 && (
        <p>
          {t('Holding period unknown for {amount} BTC.', {
            amount: btc(unknownPeriodSats, locale),
          })}
        </p>
      )}
      {missingGainSats > 0 && (
        <p>
          {t('Holding period known, EUR gain unknown for {amount} BTC.', {
            amount: btc(missingGainSats, locale),
          })}
        </p>
      )}
      {rows && (
        <GermanFifoSales
          sales={sales}
          year={report.year}
          location={location}
          day={(at) => displayDay(at, locale)}
          renderReference={renderReference}
          marketPriced={marketPriced}
          showStep={showStep}
        />
      )}
      {olderSats > 0 && (
        <details>
          <summary>{t('BTC sold after one year')}</summary>
          <p>
            {t('{amount} BTC came from purchases made more than one year before the sale.', {
              amount: btc(olderSats, locale),
            })}
          </p>
        </details>
      )}
      {otherSlices.length > 0 ? (
        // Open when the year has no sales, so a withdrawal sent to someone else is not missed.
        <details open={!!rows && sales.length === 0}>
          <summary>
            {t(
              !rows
                ? 'Sale lots ({count})'
                : otherSlices.length === 1
                  ? 'Other disposals (1 lot)'
                  : 'Other disposals ({count} lots)',
              { count: otherSlices.length },
            )}
          </summary>
          <div className="trade-table-scroll">
            <table className="trade-table">
              <thead>
                <tr>
                  {[
                    'Sale date',
                    'Purchase date',
                    'BTC',
                    'Holding period',
                    'Proceeds',
                    'Cost',
                    'Profit or loss',
                  ].map((label) => (
                    <th key={label}>{t(label)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {otherSlices.map((s, i) => (
                  <tr key={i}>
                    <td>{lotDate(s.sale, s.sold)}</td>
                    <td>{lotDate(s.acquisition, s.acquired)}</td>
                    <td>{btc(s.sats, locale)}</td>
                    <td>{t(s.period)}</td>
                    <td>{fiat(s.proceeds, 'EUR', 2, locale) || t('Unknown')}</td>
                    <td>
                      {fiat(s.cost, 'EUR', 2, locale) || t('Unknown')}
                      {s.assumedZeroCost && <small className="muted"> {t('cost 0 assumed')}</small>}
                    </td>
                    <td>{fiat(s.gain, 'EUR', 2, locale) || t('Unknown')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : (
        !rows && <p>{t('No recorded sale lots for {year}.', { year: report.year })}</p>
      )}
      {complete && (
        <details>
          <summary>
            {t('Annual calculation under §23')}
            {provisional && <span> · {t('Provisional')}</span>}
          </summary>
          {provisional && (
            <p>
              {t(
                'Provisional until you answer the open questions. Until then, market prices or purchase cost 0 stand in for the missing answers.',
              )}
            </p>
          )}
          <p>
            {report.slices.some((slice) => slice.period === 'Within one year')
              ? t('Sales and other BTC disposals within one year: {result}.', {
                  result: profitOrLoss(report.within),
                })
              : t('No BTC disposals within one year.')}
          </p>
          {assessment && (
            <>
              <p>
                <strong>
                  {assessment.loss < 0
                    ? t('Loss under §23 EStG: {amount}.', {
                        amount: fiat(assessment.loss, 'EUR', 2, locale),
                      })
                    : assessment.taxable > 0
                      ? t('Taxable gain under §23 EStG: {amount}.', {
                          amount: fiat(assessment.taxable, 'EUR', 2, locale),
                        })
                      : t('Tax-free, below the Freigrenze of {limit}: total gain {amount}.', {
                          limit: fiat(assessment.limit, 'EUR', 0, locale),
                          amount: fiat(assessment.total, 'EUR', 2, locale),
                        })}
                </strong>{' '}
                {noOther && t('No other private sales entered.')}{' '}
                {t(
                  'Assumes complete private-sale records, before any loss carryovers or personal income tax calculation.',
                )}
              </p>
              {assessment.loss < 0 && (
                <p>
                  {t(
                    'A §23 loss can only be offset against gains from private sales: in the same year, carried back to the previous year or forward to later years (§23 Abs. 3 S. 7 and 8, §10d EStG). To carry it back or forward, declare it in your tax return.',
                  )}
                </p>
              )}
            </>
          )}
          <p className="small muted">
            {t(
              'The Freigrenze is an exemption limit, not an allowance: once the total gain reaches it, the whole gain is taxable. It applies per person and covers all private sales together.',
            )}
          </p>
          <label className="fifo-other">
            {t('Other net §23 gains or losses for {year} (€), optional', { year: report.year })}{' '}
            <input
              inputMode="decimal"
              data-private-field
              value={other}
              placeholder="0"
              onChange={(event) => setOther(event.target.value)}
            />
          </label>
        </details>
      )}
    </>
  );
}

/** The rules the report applies, for the reader of the year and its CSV. */
function CalculationMethod({
  priceSource,
  lightningPayments,
  year,
}: {
  priceSource?: string;
  lightningPayments?: ReadonlyMap<number, LightningPaymentsOutsideFifo>;
  year?: number;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const { btc, fiat } = useTradesFormat();
  const left = year === undefined ? undefined : lightningPayments?.get(year);
  const rules = [
    t(
      'One FIFO pool across all exchanges and wallets, deliberately not per wallet as in the BMF letter of 06.03.2025 (Rz. 61): each disposal uses the oldest BTC still held.',
    ),
    t(
      "Only buys and sells from imported files count, plus purchases entered to answer a 'sold more than bought' question and trades you confirmed: Liquid swaps, outside payments matched to a transaction or Lightning payment, purchases and sales typed on a transaction that you chose to count, Lightning payments to someone else and round trips through another coin. A matched outside payment without its transaction does not count.",
    ),
    t(
      'Holding period by calendar day in German time (Europe/Berlin): the purchase day does not count, and a sale from the day after the first anniversary is outside the one-year period (§§187, 188 BGB).',
    ),
    t(
      'EUR values come from your bookings. Where one is missing, the market price from {source} under Market prices is used until you confirm it or enter the amount: interpolated between the neighbouring price points for a booking with a time; for a booking with only a date, the average of that day in German time, or the midday price when the day has too few price points.',
      { source: t(priceSource ?? 'the price history') },
    ),
    t(
      'Trading fees belong to their trade: they add to the purchase cost or reduce the sale proceeds. A fee paid in BTC also disposes of those BTC; a sale shows its own BTC fee in its result.',
    ),
    t('Transfers between your own wallets and accounts are not disposals.'),
    t(
      'Withdrawals marked as sent to someone else count as disposals at the market price, gifts included (the chosen reporting convention; a gift can produce a gain or a loss this way).',
    ),
    t(
      'A round trip through Monero or another coin counts, once you confirm it, as a sale at the market price when the bitcoin left and a purchase at the market price when it came back; the holding period starts again. Gains or losses while you held the other coin are not part of this report. A round trip through ecash or a custodial bitcoin service is no disposal.',
    ),
    ...(lightningPayments
      ? [
          t(
            'A Lightning payment you explained as sent to someone else counts, once you confirm it, as a sale at the market price. Payments ignored under the small-payment threshold and payments you have not answered are not counted; they stay in the balances.',
          ),
          year === undefined
            ? undefined
            : left?.count
              ? t(
                  'Not counted in {year}: {count} Lightning payments, {btc} BTC, {amount} at the market price ({unpriced} without a price); threshold {threshold}.',
                  {
                    year,
                    count: left.count,
                    btc: btc(left.sats, locale),
                    amount: fiat(left.eur, 'EUR', 2, locale),
                    unpriced: left.unpriced,
                    threshold: left.thresholdEur
                      ? fiat(left.thresholdEur, 'EUR', 0, locale)
                      : t('off'),
                  },
                )
              : t('No Lightning payments left out in {year}.', { year }),
        ]
      : []),
    t(
      'BTC sold without a matching earlier purchase count with purchase cost 0, within one year, until you enter the purchase.',
    ),
  ].filter((rule): rule is string => rule !== undefined);
  return (
    <details>
      <summary>{t('Calculation method')}</summary>
      <ul>
        {rules.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
    </details>
  );
}
