import { useId, useMemo, useState } from 'react';
import type { LedgerRow } from '../../../../Core/Workspace/Trades/ledger';
import type { computeLedgerLots } from '../../../../Core/Workspace/Trades/ledgerLots';
import { germanDate, type LotDisposal } from '../../../../Core/Workspace/Trades/lots';
import { InfoButton } from '../../../Controls/Display/InfoButton';
import { useLocale, useTranslation } from '../../../i18n';
import { useTradesFormat } from './useTradesFormat';

type Fifo = ReturnType<typeof computeLedgerLots>;
type Period = {
  key: string;
  cents: number;
  missing: number;
  sales: number;
  reasons: Set<string>;
  unresolved: { sale: LedgerRow; sources: LedgerRow[]; reasons: string[] }[];
};

function unresolvedReasons(
  sale: LedgerRow,
  disposal: LotDisposal | undefined,
  fees: readonly LotDisposal[],
): string[] {
  const reasons: string[] = [];
  if (sale.sats === undefined) reasons.push('Enter the BTC amount sold.');
  if (sale.fiatCurrency !== 'EUR' || sale.fiatAmount === undefined)
    reasons.push('Enter the sale proceeds in EUR.');
  else if (
    (disposal && disposal.proceeds === undefined && sale.feeSats) ||
    fees.some((fee) => fee.proceeds === undefined)
  )
    reasons.push('The EUR value of the BTC sale fee is missing.');
  const slices = [disposal, ...fees].flatMap((entry) => entry?.slices ?? []);
  if (slices.some((s) => s.cost === undefined && !s.lotId && !s.originId))
    reasons.push('Some BTC have no matching earlier purchase.');
  if (slices.some((s) => s.cost === undefined && (s.lotId || s.originId)))
    reasons.push('The purchase cost in EUR is missing for some BTC sold.');
  if (!reasons.length)
    reasons.push('The sale could not be valued from the available FIFO records.');
  return reasons;
}

function newPeriod(key: string): Period {
  return { key, cents: 0, missing: 0, sales: 0, reasons: new Set(), unresolved: [] };
}
function saleResults(
  rows: readonly LedgerRow[],
  fifo: Fifo | undefined,
  allRows: readonly LedgerRow[],
) {
  const ledger = new Map(allRows.map((row) => [row.id, row]));
  const bySale = new Map(fifo?.disposals.map((d) => [d.eventId, d]));
  // BTC fees by the trade they belong to, on the trade or booked separately.
  const feesOf = new Map<string, LotDisposal[]>();
  for (const disposal of fifo?.disposals ?? []) {
    if (disposal.movement !== 'btc-fee' || !disposal.feeOf) continue;
    const list = feesOf.get(disposal.feeOf);
    if (list) list.push(disposal);
    else feesOf.set(disposal.feeOf, [disposal]);
  }
  const sales = rows.filter((r) => r.kind === 'sell');
  const years = new Map<string, { annual: Period; months: Map<string, Period> }>();
  let undated = 0;
  for (const sale of sales) {
    if (!sale.occurredAt || sale.time === undefined) {
      undated++;
      continue;
    }
    const month = germanDate(sale.occurredAt).slice(0, 7);
    const year = month.slice(0, 4);
    let bucket = years.get(year);
    if (!bucket) {
      bucket = { annual: newPeriod(year), months: new Map() };
      years.set(year, bucket);
    }
    const entry = bucket.months.get(month) ?? newPeriod(month);
    bucket.months.set(month, entry);
    const disposal = bySale.get(sale.id);
    // The sale's result includes the BTC its fees disposed of.
    const fees = feesOf.get(sale.id) ?? [];
    const gain =
      disposal?.gain === undefined || fees.some((fee) => fee.gain === undefined)
        ? undefined
        : fees.reduce((sum, fee) => sum + (fee.gain ?? 0), disposal.gain);
    const reasons = gain === undefined ? unresolvedReasons(sale, disposal, fees) : [];
    for (const period of [entry, bucket.annual]) {
      if (gain === undefined) {
        period.missing++;
        const sourceIds = new Set(
          [disposal, ...fees].flatMap(
            (d) => d?.slices.flatMap((slice) => [slice.lotId, slice.originId]) ?? [],
          ),
        );
        const sources = [...sourceIds].flatMap((id) => (id && ledger.get(id)) || []);
        period.unresolved.push({ sale, sources, reasons });
        for (const reason of reasons) period.reasons.add(reason);
      } else period.cents += Math.round(gain * 100);
      period.sales++;
    }
  }
  return {
    years: [...years.values()].sort((a, b) => b.annual.key.localeCompare(a.annual.key)),
    undated,
  };
}

function ResultCells({
  period,
  largest,
  openBooking,
}: {
  period: Period;
  largest: number;
  openBooking: (id: string) => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
  // Results and places are masked while privacy mode is on.
  const { fiat, privateText } = useTradesFormat();
  const known = period.sales - period.missing;
  const amount = fiat(period.cents / 100, 'EUR', 2, locale);
  return (
    <>
      <td className="sale-profit-bars" aria-hidden="true">
        {period.missing === 0 && (
          <span
            className={period.cents < 0 ? 'is-loss' : period.cents > 0 ? 'is-profit' : 'is-even'}
            style={{
              width: period.cents ? (Math.abs(period.cents) / largest) * 50 + '%' : undefined,
            }}
          />
        )}
      </td>
      <td>
        {period.missing ? t('Result incomplete') : amount}
        {period.missing > 0 && (
          <>
            {known > 0 && <small>{t('Known subtotal: {amount}', { amount })}</small>}
            <small>
              {t('{count} of {total} sales unresolved', {
                count: period.missing,
                total: period.sales,
              })}
            </small>
            <details>
              <summary>{t('Show incomplete sales')}</summary>
              <ul>
                {period.unresolved.map(({ sale, sources, reasons }) => (
                  <li key={sale.id}>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => openBooking(sale.id)}
                    >
                      {privateText(sale.trade.externalRef) ||
                        sale.occurredAt ||
                        t('Open sale entry')}
                    </button>
                    {reasons.map((reason) => (
                      <small key={reason}>{t(reason)}</small>
                    ))}
                    {sources.map((source) => (
                      <button
                        type="button"
                        className="text-button"
                        key={source.id}
                        onClick={() => openBooking(source.id)}
                      >
                        {t('Open source booking')} ·{' '}
                        {privateText(source.trade.externalRef) ||
                          source.occurredAt ||
                          privateText(source.id)}
                      </button>
                    ))}
                  </li>
                ))}
              </ul>
            </details>
            {[...period.reasons].map((reason) => (
              <small key={reason}>{t(reason)}</small>
            ))}
          </>
        )}
      </td>
    </>
  );
}

function YearRows({
  annual,
  months,
  largest,
  openBooking,
}: {
  annual: Period;
  months: Map<string, Period>;
  largest: number;
  openBooking: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const locale = useLocale();
  const monthName = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  return (
    <tbody>
      <tr>
        <th scope="row">
          <button
            type="button"
            className="text-button"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
            {annual.key}
          </button>
        </th>
        <ResultCells period={annual} largest={largest} openBooking={openBooking} />
      </tr>
      {expanded &&
        [...months.values()]
          .sort((a, b) => a.key.localeCompare(b.key))
          .map((month) => (
            <tr key={month.key} className="sale-profit-month">
              <th scope="row">{monthName.format(new Date(month.key + '-01T00:00:00Z'))}</th>
              <ResultCells period={month} largest={largest} openBooking={openBooking} />
            </tr>
          ))}
    </tbody>
  );
}

export function SaleProfitChart({
  rows,
  allRows,
  fifo,
  openBooking,
}: {
  rows: readonly LedgerRow[];
  allRows: readonly LedgerRow[];
  fifo?: Fifo;
  openBooking: (id: string) => void;
}) {
  const t = useTranslation();
  const id = useId();
  const { years, undated } = useMemo(() => saleResults(rows, fifo, allRows), [rows, fifo, allRows]);
  let largest = 1;
  for (const { annual, months } of years)
    for (const period of [annual, ...months.values()])
      if (!period.missing) largest = Math.max(largest, Math.abs(period.cents));
  const title = t('Profit or loss on BTC sales');
  return (
    <figure className="sale-profit-chart" aria-labelledby={id}>
      <figcaption>
        <strong id={id}>{title}</strong>
        <InfoButton label={t('About {label}', { label: title })} title={title}>
          <p>
            {t(
              'Open a year to see the months with sales. Each result adds up EUR proceeds minus FIFO purchase costs for the visible sales, including both holding periods and the BTC each sale spent on its fee. Earlier purchases count even when hidden by a filter.',
            )}
          </p>
          <p>{t('A known subtotal includes only sales with complete amounts.')}</p>
        </InfoButton>
      </figcaption>
      {years.length > 0 ? (
        <div className="sale-profit-scroll" role="region" aria-label={title} tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t('Year')}</th>
                <th scope="col" className="sale-profit-bars" aria-hidden="true"></th>
                <th scope="col">{t('Profit or loss')}</th>
              </tr>
            </thead>
            {years.map(({ annual, months }) => (
              <YearRows
                key={annual.key}
                annual={annual}
                months={months}
                largest={largest}
                openBooking={openBooking}
              />
            ))}
          </table>
        </div>
      ) : (
        !undated && <p>{t('No BTC sales in the current selection.')}</p>
      )}
      {undated > 0 && (
        <p>{t('Sales without a date, outside the chart: {count}', { count: undated })}</p>
      )}
    </figure>
  );
}
