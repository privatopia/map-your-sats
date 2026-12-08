import { useId, useState, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { parseFiatAmount } from '../../../../Core/Workspace/Annotations/fiat';
import { germanDate } from '../../../../Core/Workspace/Trades/lots';
import type { UncoveredSale } from '../../../../Core/Workspace/Trades/pooledFifo';
import { useLocale, useTranslation } from '../../../i18n';
import { useTradesFormat } from './useTradesFormat';

export interface UncoveredSaleActions {
  disabled?: boolean;
  /** Opens the CSV import; nothing is stored. */
  importCsv?: () => void;
  /** Stores a manual purchase for the uncovered BTC; throws with a message when invalid. */
  enterPurchase: (sale: UncoveredSale, occurredAt: string, eur: number) => void;
  acknowledge: (sale: UncoveredSale) => void;
}

/** Sales that needed more BTC than the purchases before them, each with its question. */
export function UncoveredSaleWarnings({
  sales,
  day,
  actions,
  renderReference,
}: {
  sales: readonly UncoveredSale[];
  day: (at: string) => string;
  actions: UncoveredSaleActions;
  renderReference?: (id: string, date?: string) => ReactNode;
}) {
  const t = useTranslation();
  const headingId = useId();
  if (!sales.length) return null;
  return (
    <section className="fifo-uncovered compact-controls" aria-labelledby={headingId}>
      <h3 id={headingId}>
        <TriangleAlert size={14} aria-hidden="true" />
        {t('Sold more than bought ({count})', { count: sales.length })}
      </h3>
      <ul>
        {sales.map((sale) => (
          <UncoveredSaleItem
            key={sale.id}
            sale={sale}
            day={day}
            actions={actions}
            renderReference={renderReference}
          />
        ))}
      </ul>
    </section>
  );
}

function UncoveredSaleItem({
  sale,
  day,
  actions,
  renderReference,
}: {
  sale: UncoveredSale;
  day: (at: string) => string;
  actions: UncoveredSaleActions;
  renderReference?: (id: string, date?: string) => ReactNode;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const questionId = useId();
  const errorId = useId();
  // The amount is masked while privacy mode is on.
  const { btc } = useTradesFormat();
  const [entering, setEntering] = useState(false);
  const [date, setDate] = useState('');
  const [cost, setCost] = useState('');
  const [error, setError] = useState('');
  const saleDay = germanDate(sale.at);
  const { disabled } = actions;
  const save = () => {
    try {
      if (!date) throw new Error('Enter the purchase date.');
      if (date > saleDay) throw new Error('The purchase must be on or before the sale date.');
      const eur = parseFiatAmount(cost);
      if (eur === undefined) throw new Error('Enter the total cost in EUR.');
      actions.enterPurchase(sale, date, eur);
      setError('');
    } catch (cause) {
      setError(t(cause instanceof Error ? cause.message : 'Check this value.'));
    }
  };
  return (
    <li className="fifo-uncovered-item">
      <p>
        {t('You sold {amount} BTC more than you bought before {date}.', {
          amount: btc(sale.sats, locale),
          date: day(sale.at),
        })}{' '}
        {renderReference?.(sale.id)}
      </p>
      <div role="group" aria-labelledby={questionId} className="fifo-uncovered-question">
        <span id={questionId}>{t('Where did these BTC come from?')}</span>
        <span className="fifo-question-actions">
          {actions.importCsv && (
            <button type="button" disabled={disabled} onClick={actions.importCsv}>
              {t('Import the missing CSV')}
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            aria-expanded={entering}
            onClick={() => setEntering(!entering)}
          >
            {t('Enter the purchase')}
          </button>
          <button type="button" disabled={disabled} onClick={() => actions.acknowledge(sale)}>
            {t('Count with purchase cost 0')}
          </button>
        </span>
      </div>
      {entering && (
        <form
          className="fifo-uncovered-purchase"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <label className="trade-field">
            <span>{t('Purchase date')}</span>
            <input
              type="date"
              max={saleDay}
              disabled={disabled}
              value={date}
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label className="trade-field">
            <span>{t('Total cost of {amount} BTC (EUR)', { amount: btc(sale.sats, locale) })}</span>
            <input
              inputMode="decimal"
              data-private-field
              disabled={disabled}
              value={cost}
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
              onChange={(event) => setCost(event.target.value)}
            />
          </label>
          <button type="submit" className="primary" disabled={disabled}>
            {t('Save purchase')}
          </button>
          {error && (
            <small id={errorId} className="fifo-question-error" role="alert">
              {error}
            </small>
          )}
        </form>
      )}
    </li>
  );
}
