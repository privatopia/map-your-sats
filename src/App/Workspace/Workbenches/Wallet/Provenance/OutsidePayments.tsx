import { useId, useMemo, useState } from 'react';
import { Check, ClipboardPaste, Pencil, Plus, Trash2, Undo2, Upload, X } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import {
  addFiatPayment,
  clearRejectedCandidates,
  dismissFiatPayment,
  fiatPaymentsOf,
  removeFiatPayment,
  reopenFiatPayment,
  updateFiatPayment,
  type FiatPaymentInput,
} from '../../../../../Core/Workspace/FiatPayments/fiatPaymentEdits';
import type { FiatPayment } from '../../../../../Core/Workspace/FiatPayments/fiatPayments';
import {
  checkDepositSplit,
  collectMatchCandidates,
  matchFiatPayments,
  type FiatPaymentMatches,
  type ScoredMatch,
} from '../../../../../Core/Workspace/FiatPayments/matching';
import { ownLightningEntries } from '../../../../../Core/Workspace/Trades/currentTaxSources';
import { lightningEntryKey } from '../../../../../Core/Workspace/Lightning/lightningRecords';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Amount } from '../../../../Controls/Display/Amount';
import { transactionFeeSats } from '../../../../Controls/Display/transactionFee';
import { useTranslation } from '../../../../i18n';
import { usePrivate } from '../../../../privacyMode';
import { btcInput, fiat, parseBtcAmount } from '../../Trades/tradesView';
import {
  addTickedFiatPayments,
  confirmFiatPaymentMatch,
  editFiatPayments,
  matchedTrade,
  rejectFiatPaymentMatch,
  undoFiatPaymentMatch,
} from './OutsidePaymentsEdits';
import { OutsidePaymentForm } from './OutsidePaymentsForm';
import { deviceTimeZone, OutsidePaymentsImport } from './OutsidePaymentsImport';
import { factorText, paymentDateText, readerMessage, signedPercent } from './OutsidePaymentsText';
import { counterpartyName, type ProvenanceEditing } from './provenanceView';
import './outside-payments.css';

type Translate = ReturnType<typeof useTranslation>;

/** Newest first; a timestamp sorts by its day like a date. */
const byDate = (a: FiatPayment, b: FiatPayment) =>
  b.date.slice(0, 10).localeCompare(a.date.slice(0, 10)) || b.date.localeCompare(a.date);

/** Open payments the matcher can work on, for the section's count. */
export function openFiatPaymentCount(workspace: Pick<Workspace, 'trades'>): number {
  return fiatPaymentsOf(workspace).filter((payment) => payment.status === 'open').length;
}

/** Scores every payment against the workspace's arrivals and payments, with local prices only. */
export function useOutsidePaymentMatches(
  editing: Pick<ProvenanceEditing, 'workspace' | 'result'>,
): ReadonlyMap<string, FiatPaymentMatches> {
  const { workspace, result } = editing;
  const candidates = useMemo(() => collectMatchCandidates(workspace, result), [workspace, result]);
  return useMemo(() => {
    const payments = fiatPaymentsOf(workspace);
    if (!payments.length) return new Map();
    const matches = matchFiatPayments(payments, candidates, {
      prices: workspace.view.prices?.series,
      counterparties: workspace.counterparties?.definitions,
      timeZone: deviceTimeZone(),
    });
    return new Map(matches.map((entry) => [entry.paymentId, entry]));
  }, [workspace, candidates]);
}

function statusText(t: Translate, payment: FiatPayment, matches?: FiatPaymentMatches) {
  if (payment.status === 'matched') return t('Matched');
  if (payment.status === 'dismissed') return t('Dismissed');
  if (!matches || matches.status === 'invalid') return t('Open');
  if (matches.status === 'no-price') return t('No price');
  if (!matches.candidateCount) return t('No candidate');
  return matches.candidateCount === 1
    ? t('1 candidate')
    : t('{count} candidates', { count: matches.candidateCount });
}

/**
 * Outside payments: fiat paid or received for bitcoin outside an exchange, matched with the
 * arrival (a purchase) or the payment (a sale) it paid for. The list sits left; the selected
 * payment's candidates sit right with their reasons. Nothing is matched without a click, and
 * each confirm, rejection or undo is one Undo step.
 */
export function OutsidePayments({ editing }: { editing: ProvenanceEditing }) {
  const t = useTranslation();
  const reveal = usePrivate();
  const headingId = useId();
  const { workspace } = editing;
  const payments = useMemo(() => [...fiatPaymentsOf(workspace)].sort(byDate), [workspace]);
  const matches = useOutsidePaymentMatches(editing);
  const [selectedId, setSelectedId] = useState<string>();
  const [dialog, setDialog] = useState<
    { kind: 'add' } | { kind: 'edit'; payment: FiatPayment } | { kind: 'file' | 'paste' }
  >();
  const disabled = !editing.active || editing.busy;
  const selected =
    payments.find((payment) => payment.id === selectedId) ??
    payments.find((payment) => payment.status === 'open') ??
    payments[0];
  const zone = deviceTimeZone();

  /** Runs `update` on the current state once to catch its error, then as the edit. */
  function apply(update: (workspace: Workspace) => Workspace, notice: string) {
    try {
      update(workspace);
    } catch (cause) {
      editing.onNotice(
        readerMessage(t, cause instanceof Error ? cause.message : 'The change could not be saved.'),
      );
      return false;
    }
    editing.onChange(update);
    editing.onNotice(notice);
    return true;
  }

  const addPayment = (input: FiatPaymentInput) => {
    const id = crypto.randomUUID();
    const update = (current: Workspace) =>
      editFiatPayments(current, (list) => addFiatPayment(list, input, () => id).list);
    // A form error stays in the form; `apply` would only show it as a notice.
    update(workspace);
    editing.onChange(update);
    editing.onNotice(t('Payment added.'));
    setSelectedId(id);
  };
  const changePayment = (paymentId: string, input: FiatPaymentInput) => {
    const update = (current: Workspace) =>
      editFiatPayments(current, (list) => updateFiatPayment(list, paymentId, input));
    update(workspace);
    editing.onChange(update);
    editing.onNotice(t('Payment changed.'));
  };
  const importPayments = (imported: FiatPayment[]) => {
    const preview = addTickedFiatPayments(workspace, imported);
    editing.onChange((current) => addTickedFiatPayments(current, imported).workspace);
    const added = preview.added.length;
    editing.onNotice(
      preview.alreadySaved
        ? t('{added} payments saved, {saved} were already saved.', {
            added,
            saved: preview.alreadySaved,
          })
        : added === 1
          ? t('1 payment saved.')
          : t('{added} payments saved.', { added }),
    );
    if (preview.added[0]) setSelectedId(preview.added[0].id);
  };

  return (
    <section className="outside-payments" aria-labelledby={headingId}>
      <div className="provenance-section-heading">
        <h2 id={headingId}>{t('Outside payments ({count})', { count: payments.length })}</h2>
        <div className="outside-payments-toolbar">
          <button
            type="button"
            disabled={disabled}
            data-testid="outside-payments-add"
            onClick={() => setDialog({ kind: 'add' })}
          >
            <Plus size={13} aria-hidden="true" /> {t('Add payment')}
          </button>
          <button type="button" disabled={disabled} onClick={() => setDialog({ kind: 'paste' })}>
            <ClipboardPaste size={13} aria-hidden="true" /> {t('Paste rows')}
          </button>
          <button type="button" disabled={disabled} onClick={() => setDialog({ kind: 'file' })}>
            <Upload size={13} aria-hidden="true" /> {t('Import bank file')}
          </button>
        </div>
      </div>
      <p className="small muted">
        {t(
          'Bank transfers and other fiat payments for bitcoin bought or sold outside an exchange, such as on Bisq, RoboSats or Peach. Each is matched with the bitcoin that arrived or left, using only the price history in this workspace.',
        )}
      </p>
      {!payments.length ? (
        <p className="provenance-empty">
          {t('No outside payments yet. Add one, paste rows or import a bank file.')}
        </p>
      ) : (
        <div className="outside-payments-layout">
          <ol className="provenance-list outside-payments-list" aria-label={t('Outside payments')}>
            {payments.map((payment) => {
              const amount = reveal(fiat(payment.amount, payment.currency));
              return (
                <li key={payment.id} className="provenance-row">
                  <button
                    type="button"
                    className="outside-payment-row"
                    aria-pressed={payment.id === selected?.id}
                    data-testid="outside-payment-row"
                    onClick={() => setSelectedId(payment.id)}
                  >
                    <span className="provenance-date">{paymentDateText(payment.date, zone)}</span>
                    <strong className="outside-payment-amount">
                      {payment.direction === 'paid' ? '−' : '+'}
                      {amount}
                    </strong>
                    <span className="small muted">
                      {payment.platform ??
                        (payment.counterpartyId
                          ? counterpartyName(workspace, payment.counterpartyId)
                          : t(payment.direction === 'paid' ? 'Paid' : 'Received'))}
                    </span>
                    <span
                      className={`provenance-badge outside-payment-status is-${payment.status}`}
                    >
                      {statusText(t, payment, matches.get(payment.id))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {selected && (
            <PaymentDetail
              key={selected.id}
              editing={editing}
              payment={selected}
              matches={matches.get(selected.id)}
              disabled={disabled}
              apply={apply}
              onEdit={() => setDialog({ kind: 'edit', payment: selected })}
            />
          )}
        </div>
      )}
      {dialog?.kind === 'add' && (
        <OutsidePaymentForm
          workspace={workspace}
          onSave={addPayment}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog?.kind === 'edit' && (
        <OutsidePaymentForm
          workspace={workspace}
          payment={dialog.payment}
          onSave={(input) => changePayment(dialog.payment.id, input)}
          onClose={() => setDialog(undefined)}
        />
      )}
      {(dialog?.kind === 'file' || dialog?.kind === 'paste') && (
        <OutsidePaymentsImport
          workspace={workspace}
          existing={payments}
          mode={dialog.kind}
          onConfirm={importPayments}
          onClose={() => setDialog(undefined)}
        />
      )}
    </section>
  );
}

function PaymentDetail({
  editing,
  payment,
  matches,
  disabled,
  apply,
  onEdit,
}: {
  editing: ProvenanceEditing;
  payment: FiatPayment;
  matches?: FiatPaymentMatches;
  disabled: boolean;
  apply: (update: (workspace: Workspace) => Workspace, notice: string) => boolean;
  onEdit: () => void;
}) {
  const t = useTranslation();
  const reveal = usePrivate();
  const headingId = useId();
  const { workspace, result } = editing;
  const amount = reveal(fiat(payment.amount, payment.currency));
  const trade = matchedTrade(workspace, payment);
  const title = t(
    payment.direction === 'paid' ? 'Paid {amount} on {date}' : 'Received {amount} on {date}',
    {
      amount,
      date: paymentDateText(payment.date, deviceTimeZone()),
    },
  );

  const undoMatch = () => {
    let senderRemoved = false;
    try {
      senderRemoved = undoFiatPaymentMatch(workspace, payment.id, result).senderRemoved;
    } catch (cause) {
      editing.onNotice(
        readerMessage(t, cause instanceof Error ? cause.message : 'Could not undo the match.'),
      );
      return;
    }
    editing.onChange((current) => undoFiatPaymentMatch(current, payment.id, result).workspace);
    editing.onNotice(
      senderRemoved && trade?.counterpartyId
        ? t('Match undone. The trade was removed and {name} is no longer the sender.', {
            name: counterpartyName(workspace, trade.counterpartyId),
          })
        : t('Match undone. The trade was removed.'),
    );
  };

  return (
    <article className="outside-payment-detail" aria-labelledby={headingId}>
      <header>
        <h3 id={headingId}>{title}</h3>
        <dl className="outside-payment-facts">
          {payment.platform && (
            <div>
              <dt>{t('Platform')}</dt>
              <dd>{payment.platform}</dd>
            </div>
          )}
          {payment.counterpartyId && (
            <div>
              <dt>{t('Counterparty')}</dt>
              <dd>{counterpartyName(workspace, payment.counterpartyId)}</dd>
            </div>
          )}
          {payment.note && (
            <div>
              <dt>{t('Note')}</dt>
              <dd>{reveal(payment.note)}</dd>
            </div>
          )}
        </dl>
        <div className="outside-payments-toolbar">
          <button type="button" className="text-button" disabled={disabled} onClick={onEdit}>
            <Pencil size={13} aria-hidden="true" /> {t('Edit')}
          </button>
          {payment.status === 'open' && (
            <button
              type="button"
              className="text-button"
              disabled={disabled}
              onClick={() =>
                apply(
                  (current) =>
                    editFiatPayments(current, (list) => dismissFiatPayment(list, payment.id)),
                  t('Dismissed. The payment stays in the list but is not matched.'),
                )
              }
            >
              <X size={13} aria-hidden="true" /> {t('Not a bitcoin trade')}
            </button>
          )}
          {payment.status === 'dismissed' && (
            <button
              type="button"
              className="text-button"
              disabled={disabled}
              onClick={() =>
                apply(
                  (current) =>
                    editFiatPayments(current, (list) => reopenFiatPayment(list, payment.id)),
                  t('Opened again.'),
                )
              }
            >
              <Undo2 size={13} aria-hidden="true" /> {t('Open again')}
            </button>
          )}
          {payment.status !== 'matched' && (
            <button
              type="button"
              className="text-button"
              disabled={disabled}
              onClick={() =>
                apply(
                  (current) =>
                    editFiatPayments(current, (list) => removeFiatPayment(list, payment.id)),
                  t('Payment removed.'),
                )
              }
            >
              <Trash2 size={13} aria-hidden="true" /> {t('Remove')}
            </button>
          )}
        </div>
      </header>
      {payment.status === 'matched' ? (
        <div className="outside-payment-match">
          <p className="small">
            {trade && !trade.source
              ? trade.lightningEntry &&
                ownLightningEntries(workspace).has(lightningEntryKey(trade.lightningEntry))
                ? t(
                    'This Lightning entry is a transfer between your accounts. The match does not count for tax.',
                  )
                : t('The linked payment no longer matches. It does not count for tax.')
              : trade?.txid
                ? t(
                    trade.kind === 'sell'
                      ? 'Matched with transaction {txid}. It counts for tax as a sale at this amount.'
                      : 'Matched with transaction {txid}. It counts for tax as a purchase at this amount.',
                    { txid: reveal(short(trade.txid)) },
                  )
                : trade?.liquidTxid
                  ? t('Matched with Liquid transaction {txid}.', {
                      txid: reveal(short(trade.liquidTxid)),
                    })
                  : trade?.lightningEntry
                    ? t('Matched with a Lightning entry of {account}.', {
                        account: counterpartyName(workspace, trade.lightningEntry.counterpartyId),
                      })
                    : t('Matched.')}
          </p>
          <div className="outside-payments-toolbar">
            {trade?.txid && (
              <button
                type="button"
                className="text-button"
                onClick={() => editing.onOpenRecord([`tx:${trade.txid}`], 'show')}
              >
                {t('Show transaction')}
              </button>
            )}
            <button type="button" disabled={disabled} onClick={undoMatch}>
              <Undo2 size={13} aria-hidden="true" /> {t('Undo match')}
            </button>
          </div>
        </div>
      ) : payment.status === 'dismissed' ? (
        <p className="small muted">{t('Dismissed: not a bitcoin trade, so it is not matched.')}</p>
      ) : (
        <Candidates
          editing={editing}
          payment={payment}
          matches={matches}
          disabled={disabled}
          apply={apply}
        />
      )}
    </article>
  );
}

function Candidates({
  editing,
  payment,
  matches,
  disabled,
  apply,
}: {
  editing: ProvenanceEditing;
  payment: FiatPayment;
  matches?: FiatPaymentMatches;
  disabled: boolean;
  apply: (update: (workspace: Workspace) => Workspace, notice: string) => boolean;
}) {
  const t = useTranslation();
  const rejected = payment.rejectedCandidates?.length ?? 0;
  const offerAgain = rejected > 0 && (
    <button
      type="button"
      className="text-button"
      disabled={disabled}
      onClick={() =>
        apply(
          (current) =>
            editFiatPayments(current, (list) => clearRejectedCandidates(list, payment.id)),
          t('Rejected candidates are offered again.'),
        )
      }
    >
      {t('Offer {count} rejected again', { count: rejected })}
    </button>
  );
  const recordOnly = (
    <p className="small muted">
      {t(
        'Until it is matched with a transaction, this payment is a record only and does not count for tax.',
      )}
    </p>
  );
  if (!matches || matches.status === 'invalid')
    return (
      <p className="small warning">{t('The date or amount of this payment cannot be read.')}</p>
    );
  if (matches.status === 'no-price')
    return (
      <div className="outside-payment-match">
        <p className="small warning" role="status">
          {payment.currency !== 'EUR'
            ? t(
                'Only EUR price history can be loaded so far, so candidates for a {currency} payment cannot be scored.',
                { currency: payment.currency },
              )
            : matches.noPrice === 'not-covered'
              ? t(
                  'The {currency} price history in this workspace has no price for this date. Load or import a newer price file under Buys & sells, then the candidates are scored.',
                  { currency: payment.currency },
                )
              : t(
                  'This workspace has no {currency} price history, so candidates cannot be scored. Load or import a price file under Buys & sells. Prices are never fetched for a single date.',
                  { currency: payment.currency },
                )}
        </p>
        {recordOnly}
      </div>
    );
  return (
    <div className="outside-payment-match">
      <h4>
        {t(
          payment.direction === 'paid'
            ? 'Bitcoin that may have arrived for this payment'
            : 'Bitcoin that may have left for this payment',
        )}
      </h4>
      {!matches.candidates.length ? (
        <p className="small muted">
          {t(
            'No candidate fits: nothing arrived or left in the platform’s time window at a plausible price.',
          )}
        </p>
      ) : (
        <ol className="outside-payment-candidates">
          {matches.candidates.map((match) => (
            <CandidateCard
              key={match.candidate.key}
              editing={editing}
              payment={payment}
              match={match}
              disabled={disabled}
              apply={apply}
            />
          ))}
        </ol>
      )}
      {matches.candidateCount > matches.candidates.length && (
        <p className="small muted">
          {t('{count} weaker candidates not shown.', {
            count: matches.candidateCount - matches.candidates.length,
          })}
        </p>
      )}
      {offerAgain}
      {recordOnly}
    </div>
  );
}

function readDepositSplit(text: string, match: ScoredMatch, editing: ProvenanceEditing) {
  const { ref, direction } = match.candidate;
  try {
    const sats = parseBtcAmount(text);
    if (sats === undefined) return undefined;
    if (
      direction === 'out' &&
      ref.kind === 'bitcoin' &&
      editing.result.transactions.get(ref.txid)?.kind === 'mixed'
    ) {
      const { workspace } = editing;
      return checkDepositSplit(match, sats, {
        transactionFeeSats: transactionFeeSats(
          workspace,
          workspace.chainData.transactions[ref.txid],
        ),
      });
    }
    return checkDepositSplit(match, sats);
  } catch {
    return undefined;
  }
}

function splitError(t: Translate, split: ReturnType<typeof checkDepositSplit>) {
  if (!split)
    return t('Enter a positive BTC amount below the transaction total, with up to eight decimals.');
  if (!split.depositFits)
    return t(
      'Check the trade amount. Bisq requires a deposit of {min} to {max} % of the trade, with a minimum of {floor} sats.',
      {
        min: split.deposit.minPercent,
        max: split.deposit.maxPercent,
        floor: split.deposit.minSats,
      },
    );
  if (!split.premiumFits)
    return t(
      'Check the trade amount. The premium must be between {min} and {max} % for this match.',
      {
        min: split.minPremium,
        max: split.maxPremium,
      },
    );
  return undefined;
}

function candidateKind(t: Translate, match: ScoredMatch) {
  const { ref } = match.candidate;
  if (ref.kind === 'lightning') return t('Lightning');
  if (ref.kind === 'liquid') return t('L-BTC');
  return t('On chain');
}

function CandidateCard({
  editing,
  payment,
  match,
  disabled,
  apply,
}: {
  editing: ProvenanceEditing;
  payment: FiatPayment;
  match: ScoredMatch;
  disabled: boolean;
  apply: (update: (workspace: Workspace) => Workspace, notice: string) => boolean;
}) {
  const t = useTranslation();
  const reveal = usePrivate();
  const { workspace, result } = editing;
  const { candidate } = match;
  const ref = candidate.ref;
  const percent = Math.round(match.score * 100);
  const when = paymentDateText(new Date(candidate.time).toISOString(), deviceTimeZone());
  const what =
    ref.kind === 'lightning'
      ? counterpartyName(workspace, ref.counterpartyId)
      : reveal(short(ref.txid));
  const label = t('{kind} {what} on {date}', { kind: candidateKind(t, match), what, date: when });
  // A security deposit travels with the trade amount (Bisq 1) and its size is only assumed: the
  // purchase or sale is recorded at the trade amount the user reads in Bisq, never the estimate.
  const [typedAmount, setTypedAmount] = useState('');
  const depositNote = useId();
  const depositAssumed = match.depositSats !== undefined;
  const split = depositAssumed ? readDepositSplit(typedAmount, match, editing) : undefined;
  const error = depositAssumed && typedAmount.trim() ? splitError(t, split) : undefined;
  const facts = split ?? match;
  const sellerDeposit = split?.depositFits && candidate.direction === 'out' ? split : undefined;
  const confirmed = depositAssumed
    ? split?.depositFits && split.premiumFits
      ? split
      : undefined
    : match;
  const confirm = () => {
    if (!confirmed) return;
    const tradeId = crypto.randomUUID();
    const { tradeSats, premiumPercent } = confirmed;
    apply(
      (current) =>
        confirmFiatPaymentMatch(
          current,
          payment.id,
          { candidate, tradeSats, premiumPercent },
          result,
          tradeId,
        ),
      t(
        payment.direction === 'paid'
          ? 'Matched. The purchase is recorded on this transaction.'
          : 'Matched. The sale is recorded on this transaction.',
      ),
    );
  };
  const reject = () =>
    apply(
      (current) => rejectFiatPaymentMatch(current, payment.id, ref),
      t('This candidate is no longer offered for the payment.'),
    );
  return (
    <li
      className="outside-payment-candidate"
      aria-label={label}
      data-testid="outside-payment-candidate"
      data-candidate={candidate.key}
    >
      <div className="provenance-row-summary">
        <span className="provenance-badge">{candidateKind(t, match)}</span>
        <span className="provenance-date">{when}</span>
        <Amount value={candidate.sats} as="strong" />
        <span className="small muted mono">{what}</span>
      </div>
      <div className="outside-payment-score">
        <meter min={0} max={100} value={percent} aria-label={t('Match score')} />
        <span>
          {depositAssumed
            ? t('{percent} % match (estimate)', { percent })
            : t('{percent} % match', { percent })}
        </span>
      </div>
      <dl className="outside-payment-facts" aria-live={depositAssumed ? 'polite' : undefined}>
        <div>
          <dt>{t('Premium')}</dt>
          <dd>{signedPercent(facts.premiumPercent, split ? 2 : 1)}</dd>
        </div>
        <div>
          <dt>{t('Difference to the market price')}</dt>
          <Amount value={facts.differenceSats} as="dd" signed />
        </div>
        {sellerDeposit ? (
          <div>
            <dt>{t('Possible security deposit after fees')}</dt>
            <dd>
              <Amount value={sellerDeposit.minDepositSats} />
              {sellerDeposit.minDepositSats !== sellerDeposit.maxDepositSats && (
                <>
                  {' '}
                  – <Amount value={sellerDeposit.maxDepositSats} />
                </>
              )}
            </dd>
          </div>
        ) : (
          facts.depositSats !== undefined && (
            <div>
              <dt>
                {!split
                  ? t('Estimated security deposit')
                  : candidate.direction === 'out'
                    ? t('Deposit and possible fees')
                    : t('Security deposit')}
              </dt>
              <Amount value={facts.depositSats} as="dd" />
            </div>
          )
        )}
      </dl>
      {depositAssumed && (
        <div className="outside-payment-trade-amount">
          <label>
            {t('Trade amount in BTC, as Bisq shows it')}
            <input
              inputMode="decimal"
              value={typedAmount}
              placeholder={btcInput(match.tradeSats)}
              disabled={disabled}
              aria-describedby={depositNote}
              aria-invalid={!!error}
              onChange={(event) => setTypedAmount(event.target.value)}
            />
          </label>
          <span
            id={depositNote}
            className={error ? 'small error-text' : 'small muted'}
            aria-live="polite"
          >
            {error ??
              t(
                'Enter the trade amount without the deposit. Only the trade amount counts for tax.',
              )}
          </span>
        </div>
      )}
      <ul className="outside-payment-reasons">
        {match.factors
          .filter(
            (factor) =>
              !split ||
              (factor.id !== 'premium-inside' &&
                factor.id !== 'premium-near' &&
                factor.id !== 'deposit-unusual'),
          )
          .map((factor) => (
            <li key={factor.id} className={factor.logOdds < 0 ? 'is-against' : undefined}>
              {factorText(t, factor, match, payment.direction)}
            </li>
          ))}
      </ul>
      <div className="outside-payments-toolbar">
        <button
          type="button"
          className="primary"
          disabled={disabled || !confirmed}
          onClick={confirm}
        >
          <Check size={13} aria-hidden="true" /> {t('This is it')}
        </button>
        <button type="button" disabled={disabled} onClick={reject}>
          <X size={13} aria-hidden="true" /> {t('Not this one')}
        </button>
        {ref.kind === 'bitcoin' && (
          <button
            type="button"
            className="text-button"
            onClick={() => editing.onOpenRecord([`tx:${ref.txid}`], 'show')}
          >
            {t('Show transaction')}
          </button>
        )}
      </div>
    </li>
  );
}
