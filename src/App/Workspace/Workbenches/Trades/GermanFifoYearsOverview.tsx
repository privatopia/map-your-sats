import { Info, ListOrdered, TriangleAlert } from 'lucide-react';
import { InfoButton } from '../../../Controls/Display/InfoButton';
import { useMemo, useState, type ReactNode } from 'react';
import {
  fifoYearStatus,
  germanFifoYears,
  periodGain,
  uncoveredBooking,
} from '../../../../Core/Workspace/Trades/germanFifo';
import type { LedgerRow } from '../../../../Core/Workspace/Trades/ledger';
import type { computeLedgerLots } from '../../../../Core/Workspace/Trades/ledgerLots';
import { germanDate } from '../../../../Core/Workspace/Trades/lots';
import {
  taxPoolRows,
  uncoveredSales,
  type EurValueQuestion,
  type PooledFifoNote,
} from '../../../../Core/Workspace/Trades/pooledFifo';
import type { EurValueAnswer } from '../../../../Core/Workspace/Trades/tradeEdits';
import type { LightningPaymentsOutsideFifo } from '../../../../Core/Workspace/Trades/lightningPaymentTrades';
import { taxConfirmationBlock } from '../../../../Core/Workspace/Trades/taxSources';
import { EurValueQuestions } from './EurValueQuestions';
import { GermanFifoReport } from './GermanFifoReport';
import { UncoveredSaleWarnings, type UncoveredSaleActions } from './UncoveredSaleWarnings';
import { useTradesFormat } from './useTradesFormat';
import { saleDisposalIds } from './taxYearResult';
import { useTranslation, useLocale } from '../../../i18n';

/** The tax area's answers; without them questions and warnings are shown read-only. */
export interface TaxQuestionActions extends Partial<UncoveredSaleActions> {
  answerEurValues?: (answers: EurValueAnswer[]) => void;
  /** Counts a purchase or sale typed on a transaction for tax (`countTradeForTax`). */
  countForTax?: (row: LedgerRow) => void;
}

export function GermanFifoYearsOverview({
  rows,
  lots,
  location,
  priceSource,
  lightningPayments,
  selectedYear,
  selectYear,
  renderReference,
  questions = [],
  swapReceipts,
  actions = {},
  showSteps,
}: {
  /** Open FIFO step by step, at a sale when given its ID, from the button that asked for it. */
  showSteps?: (saleId: string | undefined, launcher: HTMLButtonElement) => void;
  /** Bookings without a EUR value (`eurValueQuestions`). */
  questions?: readonly EurValueQuestion[];
  /** What a sale confirmed from a Liquid swap received, by trade ID. */
  swapReceipts?: ReadonlyMap<string, string>;
  actions?: TaxQuestionActions;
  selectedYear?: number;
  selectYear: (year: number) => void;
  renderReference?: (id: string, date?: string) => ReactNode;
  /** The ledger rows in the order German FIFO receives them (`fifoInputRows`). */
  rows: readonly LedgerRow[];
  lots: ReturnType<typeof computeLedgerLots>;
  location: (id: string) => string;
  /** The configured price source by name, for the CSV export. */
  priceSource?: string;
  /** Lightning payments left out of FIFO per tax year; absent without Lightning ledgers. */
  lightningPayments?: ReadonlyMap<number, LightningPaymentsOutsideFifo>;
}) {
  const t = useTranslation();
  const locale = useLocale();
  // Amounts are masked while privacy mode is on.
  const { btc, profitOrLoss } = useTradesFormat();
  const marketPriced = useMemo(() => new Set(lots.marketPriced), [lots.marketPriced]);
  // Trades entered by hand stay out of the tax figures; the notes list them.
  const pooled = useMemo(() => taxPoolRows(rows), [rows]);
  const uncovered = useMemo(() => uncoveredSales(lots.notes, pooled), [lots.notes, pooled]);
  // Bookings whose cost 0 the user accepted.
  const acknowledged = useMemo(
    () => new Set(uncovered.flatMap((sale) => (sale.acknowledged ? [sale.id] : []))),
    [uncovered],
  );
  const reports = useMemo(
    () =>
      germanFifoYears(
        lots.disposals,
        lots.review,
        [
          ...pooled.flatMap((row) =>
            row.time !== undefined && row.occurredAt ? [row.occurredAt] : [],
          ),
          // A year with only Lightning payments left out still gets its report and method line.
          ...[...(lightningPayments?.keys() ?? [])].map((year) => `${year}-01-01`),
        ],
        { marketPriced, acknowledged },
      ),
    [lots, pooled, marketPriced, acknowledged, lightningPayments],
  );
  const report = reports.find((entry) => entry.year === selectedYear) ?? reports[0];
  const sellIds = useMemo(
    () => new Set(pooled.filter((row) => row.kind === 'sell').map((row) => row.id)),
    [pooled],
  );
  const day = (at: string) => civilDay(at, locale);
  const { enterPurchase, acknowledge } = actions;
  const answerable = !!enterPurchase && !!acknowledge;
  const openUncovered = useMemo(() => uncovered.filter((sale) => !sale.acknowledged), [uncovered]);
  const warnedYears = new Set(openUncovered.map((sale) => germanDate(sale.at).slice(0, 4)));
  const openUncoveredIds = useMemo(
    () => new Set(openUncovered.map((sale) => sale.id)),
    [openUncovered],
  );
  // Unanswered uncovered sales are warnings above; the notes keep only acknowledged ones.
  const notes = useMemo(() => {
    if (!answerable) return lots.notes;
    return lots.notes.filter(
      (note) => note.kind !== 'uncovered-sale' || !openUncoveredIds.has(uncoveredBooking(note.id)),
    );
  }, [answerable, lots.notes, openUncoveredIds]);
  // Trades typed on a transaction that one click counts for tax (decision T2).
  const countable = useMemo(
    () =>
      new Map(
        rows.flatMap((row) =>
          taxConfirmationBlock(row.trade, row.kind) === undefined ? [[row.id, row] as const] : [],
        ),
      ),
    [rows],
  );
  return (
    <>
      <section className="trades-section" aria-label={t('Tax years')}>
        <div className="fifo-heading compact-controls">
          <h2 className="fifo-info-heading">
            {t('Tax years')}
            <InfoButton label={t('How to read this report')}>
              {' '}
              <p>
                {t(
                  'FIFO matches each sale to your oldest purchases across all imported exchanges and wallets. Moving bitcoin between your own wallets does not change the result.',
                )}
              </p>
              <p>
                {t(
                  'The table shows sale proceeds minus the cost of the BTC sold within one year, including the BTC each sale spent on its fee. A loss means you received less than those BTC cost. Other disposals, such as BTC fees of purchases and BTC sent to someone else, are shown below the sales and count in the annual calculation.',
                )}
              </p>
              <p>
                {t(
                  'For privately held BTC, a sale after the first anniversary of purchase falls outside the one-year period under §23 EStG. Gains and losses within that period enter the annual assessment.',
                )}
              </p>
              <p>
                {t(
                  "Buys, sales and BTC credits from imported files count, together with the fees of those trades, plus purchases you entered to answer a 'sold more than bought' question and trades you confirmed: Liquid swaps, outside payments matched to a transaction, Lightning payments to someone else and round trips through another coin. Other trades entered by hand are listed in the notes but not counted; one typed on a transaction can be counted there with one click. Deposits and withdrawals do not change the result: a withdrawal stays yours unless you mark it as sent to someone else; then it counts as a sale at the market price. A withdrawal's network fee is not a disposal, but it uses up the oldest BTC, which can change the gain of later sales. Fee bookings that belong to no buy, sale or BTC credit are left out.",
                )}
              </p>
            </InfoButton>
          </h2>
          {showSteps && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={(event) => showSteps(undefined, event.currentTarget)}
            >
              <ListOrdered size={14} aria-hidden="true" />
              {' ' + t('Show FIFO step by step')}
            </button>
          )}
        </div>
        {enterPurchase && acknowledge && (
          <UncoveredSaleWarnings
            sales={openUncovered}
            day={day}
            actions={{ ...actions, enterPurchase, acknowledge }}
            renderReference={renderReference}
          />
        )}
        {reports.length > 0 && (
          <div className="trade-table-scroll">
            <table className="trade-table fifo-years-table">
              <thead>
                <tr>
                  <th scope="col">{t('Year')}</th>
                  <th scope="col">{t('Profit or loss on BTC sold within one year of purchase')}</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((year) => {
                  // A sale's result includes the BTC its fees disposed of.
                  const saleIds = saleDisposalIds(year, sellIds);
                  const short = periodGain(year, 'Within one year', saleIds);
                  // The quantity counts the BTC sold, without the BTC their fees used.
                  const sold = periodGain(year, 'Within one year', sellIds);
                  // Withdrawals sent to someone else and BTC fees, apart from the sales.
                  const otherIds = new Set(
                    year.slices.flatMap((slice) => (saleIds.has(slice.sale) ? [] : [slice.sale])),
                  );
                  const other = otherIds.size
                    ? periodGain(year, 'Within one year', otherIds)
                    : undefined;
                  const warned = warnedYears.has(String(year.year));
                  const estimated =
                    fifoYearStatus(year, marketPriced, acknowledged).marketPricedSlices > 0;
                  return (
                    <tr key={year.year} className={year === report ? 'is-selected' : undefined}>
                      <th scope="row">
                        <button
                          type="button"
                          className="text-button"
                          aria-pressed={year === report}
                          aria-label={t('View tax year {year}', { year: year.year })}
                          onClick={() => selectYear(year.year)}
                        >
                          {year.year}
                        </button>
                        {warned && (
                          <span
                            className="fifo-year-warning"
                            role="img"
                            aria-label={t('Sold more than bought')}
                            title={t('Sold more than bought')}
                          >
                            <TriangleAlert size={14} aria-hidden="true" />
                          </span>
                        )}
                      </th>
                      <td>
                        <strong>
                          {short.gain !== undefined
                            ? profitOrLoss(short.gain)
                            : short.sats
                              ? t('Amount unknown')
                              : short.partial
                                ? t('Result incomplete')
                                : t('No sales within one year')}
                        </strong>
                        {short.partial && short.gain !== undefined && (
                          <small className="fifo-gain-quantity">{t('Result incomplete')}</small>
                        )}
                        {sold.sats > 0 && (
                          <small className="fifo-gain-quantity">
                            {sold.pricedSats === sold.sats
                              ? t('{amount} BTC sold', { amount: btc(sold.sats, locale) })
                              : t('Calculated for {priced} of {total} BTC sold', {
                                  priced: btc(sold.pricedSats, locale),
                                  total: btc(sold.sats, locale),
                                })}
                          </small>
                        )}
                        {other && other.sats > 0 && (
                          <small className="fifo-gain-quantity">
                            {t('Other disposals: {result}', {
                              result:
                                other.gain !== undefined
                                  ? profitOrLoss(other.gain)
                                  : t('Amount unknown'),
                            })}
                            {other.gain !== undefined &&
                              (other.pricedSats < other.sats
                                ? ' · ' +
                                  t('Calculated for {priced} of {total} BTC sold', {
                                    priced: btc(other.pricedSats, locale),
                                    total: btc(other.sats, locale),
                                  })
                                : other.partial
                                  ? ' · ' + t('Result incomplete')
                                  : '')}
                          </small>
                        )}
                        {estimated && (
                          <small className="fifo-market-price">
                            {t('Market price used, please confirm')}
                          </small>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <EurValueQuestions
          questions={questions}
          swapReceipts={swapReceipts}
          day={day}
          disabled={!actions.answerEurValues || actions.disabled}
          onAnswer={(answers) => actions.answerEurValues?.(answers)}
          renderReference={renderReference}
        />
        <FifoNotes
          notes={notes}
          day={day}
          renderReference={renderReference}
          countable={countable}
          countForTax={actions.disabled ? undefined : actions.countForTax}
        />
      </section>
      <GermanFifoReport
        rows={pooled}
        reports={reports}
        report={report}
        selectYear={selectYear}
        disposals={lots.disposals}
        location={location}
        renderReference={renderReference}
        marketPriced={marketPriced}
        acknowledged={acknowledged}
        priceSource={priceSource}
        lightningPayments={lightningPayments}
        showStep={showSteps}
      />
    </>
  );
}

const NOTE_TEXT: Record<PooledFifoNote['kind'], string> = {
  'uncovered-sale':
    'Sold without a matching earlier purchase. Calculated with purchase cost 0 and within one year. Import the missing CSV or enter the purchase to correct this.',
  'missing-eur': 'No EUR value and no market price. The result for these bookings is incomplete.',
  'missing-date-or-amount': 'Date or BTC amount missing. These bookings are not included.',
  'unlinked-fee': 'Fee not linked to a buy, sale or BTC credit. These bookings are not included.',
  'credit-fee':
    'Fiat fee on a BTC credit. The credit counts at its EUR value; this fee is not included.',
  'entered-by-hand':
    "Entered by hand, not counted for tax. Only buys and sells from imported files count, plus purchases entered to answer a 'sold more than bought' question and trades you confirmed. A purchase or sale typed on a transaction counts once you choose 'Count for tax'.",
  'entered-by-hand-fee': 'Fee of a trade entered by hand. Not counted for tax, like that trade.',
};
const NOTE_ORDER = Object.keys(NOTE_TEXT) as PooledFifoNote['kind'][];
/** Entries listed per kind of note; the rest are counted. */
const NOTES_SHOWN = 100;

/** The German civil day of a booking, as `YYYY-MM-DD` or `DD.MM.YYYY`. */
function civilDay(at: string, locale: string) {
  const date = germanDate(at);
  if (locale === 'en') return date;
  const [year, month, dayOfMonth] = date.split('-');
  return dayOfMonth + '.' + month + '.' + year;
}

function FifoNotes({
  notes,
  day,
  renderReference,
  countable,
  countForTax,
}: {
  notes: readonly PooledFifoNote[];
  day: (at: string) => string;
  renderReference?: (id: string, date?: string) => ReactNode;
  /** Trades entered by hand that `countForTax` accepts, by ID. */
  countable?: ReadonlyMap<string, LedgerRow>;
  countForTax?: (row: LedgerRow) => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const { btc, fiat, privateText } = useTradesFormat();
  // The lists mount only while open, each with its first entries.
  const [open, setOpen] = useState(false);
  if (!notes.length) return null;
  return (
    <details className="fifo-notes" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <Info size={14} aria-hidden="true" />
        {t('Notes on the calculation ({count})', { count: notes.length })}
      </summary>
      {open &&
        NOTE_ORDER.map((kind) => {
          const items = notes
            .filter((note) => note.kind === kind)
            .sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
          if (!items.length) return null;
          return (
            <div key={kind}>
              <p>{t(NOTE_TEXT[kind])}</p>
              <ul>
                {items.slice(0, NOTES_SHOWN).map((note, i) => (
                  <li key={note.id + ':' + i}>
                    {note.at ? day(note.at) : t('Undated')}
                    {note.sats !== undefined && ' · ' + btc(note.sats, locale) + ' BTC'}
                    {note.fiat && ' · ' + fiat(note.fiat.amount, note.fiat.currency, 2, locale)}
                    {' · '}
                    {renderReference?.(note.id) ?? <code>{privateText(note.id)}</code>}
                    {note.kind === 'entered-by-hand' && countForTax && countable?.has(note.id) && (
                      <>
                        {' '}
                        <button
                          type="button"
                          aria-label={t('Count the trade of {date} for tax', {
                            date: note.at ? day(note.at) : t('Undated'),
                          })}
                          onClick={() => countForTax(countable.get(note.id)!)}
                        >
                          {t('Count for tax')}
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {items.length > NOTES_SHOWN && (
                <p>{t('and {count} more', { count: items.length - NOTES_SHOWN })}</p>
              )}
            </div>
          );
        })}
    </details>
  );
}
