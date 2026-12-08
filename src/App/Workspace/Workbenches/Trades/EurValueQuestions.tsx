import { useId, useState, type ReactNode } from 'react';
import { parseFiatAmount } from '../../../../Core/Workspace/Annotations/fiat';
import type { EurValueQuestion } from '../../../../Core/Workspace/Trades/pooledFifo';
import type { EurValueAnswer } from '../../../../Core/Workspace/Trades/tradeEdits';
import { InfoButton } from '../../../Controls/Display/InfoButton';
import { useLocale, useTranslation } from '../../../i18n';
import { KIND_NAMES } from './tradesView';
import { useTradesFormat } from './useTradesFormat';

/**
 * Bookings without a EUR value. The calculation uses the market price of the day until the
 * user confirms it or enters the actual amount; each answer is one undoable edit.
 */
export function EurValueQuestions({
  questions,
  day,
  disabled,
  onAnswer,
  renderReference,
}: {
  questions: readonly EurValueQuestion[];
  day: (at: string) => string;
  disabled?: boolean;
  onAnswer: (answers: EurValueAnswer[]) => void;
  renderReference?: (id: string, date?: string) => ReactNode;
}) {
  const t = useTranslation();
  const headingId = useId();
  if (!questions.length) return null;
  const priced = questions.filter((question) => question.proposed !== undefined);
  const imported = questions.filter((question) => question.imported).length;
  const origin =
    imported === questions.length
      ? 'The CSV has no EUR value for these bookings.'
      : imported === 0
        ? 'These bookings were entered without a EUR value.'
        : 'These bookings have no EUR value, neither from the CSV nor entered.';
  return (
    <section className="fifo-questions compact-controls" aria-labelledby={headingId}>
      <div className="fifo-questions-heading">
        <h3 id={headingId}>{t('Questions ({count})', { count: questions.length })}</h3>
        <InfoButton label={t('About missing EUR values')}>
          <p>
            {t(origin)}{' '}
            {questions.some((question) => question.recorded) &&
              t('An amount in another currency stays recorded; tax needs its EUR value.')}{' '}
            {t(
              'The market price on that day is a reasonable value; enter the actual amount if you know it.',
            )}
          </p>
        </InfoButton>
        {priced.length > 1 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onAnswer(
                priced.map((question) => ({
                  tradeId: question.id,
                  eur: question.proposed!,
                  source: 'market-price',
                  sats: question.sats,
                })),
              )
            }
          >
            {t('Use market price for all ({count})', { count: priced.length })}
          </button>
        )}
      </div>
      <ul>
        {questions.map((question) => (
          <Question
            key={question.id}
            question={question}
            day={day}
            disabled={disabled}
            onAnswer={onAnswer}
            renderReference={renderReference}
          />
        ))}
      </ul>
    </section>
  );
}

function Question({
  question,
  day,
  disabled,
  onAnswer,
  renderReference,
}: {
  question: EurValueQuestion;
  day: (at: string) => string;
  disabled?: boolean;
  onAnswer: (answers: EurValueAnswer[]) => void;
  renderReference?: (id: string, date?: string) => ReactNode;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const errorId = useId();
  // Amounts and prices are masked while privacy mode is on.
  const { btc, fiat } = useTradesFormat();
  const { proposed, price } = question;
  const [entering, setEntering] = useState(proposed === undefined);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const date = day(question.at);
  const save = () => {
    let eur: number | undefined;
    try {
      eur = parseFiatAmount(text);
    } catch (cause) {
      setError(t(cause instanceof Error ? cause.message : 'Check this value.'));
      return;
    }
    if (eur === undefined) {
      setError(t('Enter an amount in EUR.'));
      return;
    }
    setError('');
    onAnswer([{ tradeId: question.id, eur, source: 'entered', sats: question.sats }]);
  };
  return (
    <li className="fifo-question">
      <span className="fifo-question-booking">
        {renderReference?.(question.id, date) ?? date}
        {' · '}
        {t(KIND_NAMES[question.kind])}
        {' · '}
        {btc(question.sats, locale)} BTC
        {question.recorded &&
          ' · ' + fiat(question.recorded.amount, question.recorded.currency, 2, locale)}
      </span>
      <span className="fifo-question-value">
        {proposed !== undefined && price !== undefined
          ? t('{amount} at {price} per BTC', {
              amount: fiat(proposed, 'EUR', 2, locale),
              price: fiat(price, 'EUR', 0, locale),
            })
          : t('No market price for this day')}
      </span>
      <span className="fifo-question-actions">
        {proposed !== undefined && (
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() =>
              onAnswer([
                {
                  tradeId: question.id,
                  eur: proposed,
                  source: 'market-price',
                  sats: question.sats,
                },
              ])
            }
          >
            {t('Use market price')}
          </button>
        )}
        {entering ? (
          <>
            <input
              aria-label={t('Amount in EUR for {booking}', { booking: date })}
              inputMode="decimal"
              data-private-field
              placeholder={t('EUR')}
              disabled={disabled}
              value={text}
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
              autoFocus={proposed !== undefined}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  save();
                } else if (event.key === 'Escape' && proposed !== undefined) {
                  setEntering(false);
                  setText('');
                  setError('');
                }
              }}
            />
            <button type="button" disabled={disabled} onClick={save}>
              {t('Save')}
            </button>
          </>
        ) : (
          <button type="button" disabled={disabled} onClick={() => setEntering(true)}>
            {t('Enter amount')}
          </button>
        )}
      </span>
      {error && (
        <small id={errorId} className="fifo-question-error" role="alert">
          {error}
        </small>
      )}
    </li>
  );
}
