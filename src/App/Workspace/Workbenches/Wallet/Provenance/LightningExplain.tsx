import { useId, useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  clearLightningExplanations,
  explainLightningEntries,
  type LightningAnswer,
} from '../../../../../Core/Workspace/Lightning/explanations';
import {
  SMALL_PAYMENT_THRESHOLDS_EUR,
  lightningEntryKey,
  type LightningEntryRef,
  type SmallPaymentThresholdEur,
} from '../../../../../Core/Workspace/Lightning/lightningRecords';
import {
  SMALL_RECEIPT_GUARD_SHARE,
  setSmallPaymentThreshold,
  type SmallPaymentSummary,
} from '../../../../../Core/Workspace/Lightning/smallPayments';
import {
  lightningEntriesToExplain,
  type LightningEntryToExplain,
  type LightningExplainWorklist,
} from '../../../../../Core/Workspace/Provenance/lightningPools';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Amount } from '../../../../Controls/Display/Amount';
import { Private } from '../../../../Controls/Display/Private';
import { useTranslation } from '../../../../i18n';
import { usePrivacyMode, usePrivate } from '../../../../privacyMode';
import { counterpartyName, type ProvenanceEditing } from './provenanceView';

/**
 * The Lightning worklist (version 11): receipts and payments of an account that still need an
 * answer, the threshold under which small ones are ignored, and the line that sums up what the
 * threshold leaves out. Every answer is one undoable edit through the Core helpers, which keep
 * the tax sources of answered payments current.
 */

const PAGE = 25;
const dayOf = (time: number) =>
  Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : '';

/** The worklist of every account, derived once for the black box list. */
export function useLightningWorklist(workspace: Workspace): LightningExplainWorklist | undefined {
  const { lightning, counterparties, annotations, trades, view } = workspace;
  const bridges = annotations.bridges;
  const prices = view?.prices;
  return useMemo(
    () =>
      lightning?.ledgers.length
        ? lightningEntriesToExplain({
            lightning,
            counterparties,
            annotations: { bridges },
            ...(trades && { trades }),
            ...(prices && { view: { prices } }),
          })
        : undefined,
    [lightning, counterparties, bridges, trades, prices],
  );
}

type Translate = ReturnType<typeof useTranslation>;

const thresholdName = (value: number, t: Translate) =>
  value ? t('{amount} EUR', { amount: value.toLocaleString('en-US') }) : t('Off');

/** "Ignore Lightning payments under: off, 1, 10, 100, 1000 EUR" for the whole workspace. */
export function SmallPaymentThreshold({
  editing,
  worklist,
}: {
  editing: ProvenanceEditing;
  worklist: LightningExplainWorklist;
}) {
  const t = useTranslation();
  const labelId = useId();
  const chosen = editing.workspace.lightning?.settings?.ignoreBelowEur;
  const disabled = !editing.active || editing.busy;
  return (
    <div className="lightning-threshold">
      <span id={labelId} className="small">
        {t('Ignore Lightning payments under')}
      </span>
      <div className="segmented-buttons" role="group" aria-labelledby={labelId}>
        {SMALL_PAYMENT_THRESHOLDS_EUR.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={(chosen ?? 0) === value}
            disabled={disabled}
            onClick={() => {
              if (chosen === value) return;
              editing.onChange((current) =>
                setSmallPaymentThreshold(current, value as SmallPaymentThresholdEur),
              );
              editing.onNotice(
                value
                  ? t('Lightning payments under {amount} are ignored.', {
                      amount: thresholdName(value, t),
                    })
                  : t('No Lightning payment is ignored.'),
              );
            }}
          >
            {thresholdName(value, t)}
          </button>
        ))}
      </div>
      <p className="small muted">
        {chosen === undefined
          ? t('Not chosen yet, so no payment is ignored.')
          : t(
              'Ignored payments ask nothing and add no source or class, but count in every balance in full. The value is the market price at the payment’s time; a payment without a price is never ignored.',
            )}
      </p>
      {worklist.missingPrices && (
        <p className="small black-box-issue">
          {t(
            'No EUR prices are loaded, so no payment is ignored yet. Refresh or import prices in Buys & sells.',
          )}
        </p>
      )}
    </div>
  );
}

/** "37 small payments, 41,200 sats in, 12,900 out, not classified", and the guard marker. */
export function SmallPaymentsLine({ summary }: { summary: SmallPaymentSummary | undefined }) {
  const t = useTranslation();
  if (!summary?.count) return null;
  return (
    <div className="lightning-small-payments">
      <p className="small muted" data-testid="lightning-small-payments">
        {t(
          summary.count === 1
            ? '1 small payment under the threshold:'
            : '{count} small payments under the threshold:',
          { count: summary.count.toLocaleString() },
        )}{' '}
        <Amount value={summary.inSats} /> {t('in')}, <Amount value={summary.outSats} /> {t('out')},{' '}
        {t('not classified.')}
      </p>
      {summary.guard && (
        <p className="small black-box-issue" data-testid="lightning-small-guard">
          <span className="provenance-badge warning">{t('+ small unclassified receipts')}</span>{' '}
          {t(
            'Small receipts are more than {share}% of what entered this account, so withdrawals carry them as an unclassified source.',
            { share: Math.round(SMALL_RECEIPT_GUARD_SHARE * 100) },
          )}
        </p>
      )}
    </div>
  );
}

/** One choice of the answer menu, encoded in a select value. */
type Choice =
  | { kind: 'sender'; id: string }
  | { kind: 'own'; id: string }
  | { kind: 'someone-else'; id?: string }
  | { kind: 'ignore' };

const encode = (choice: Choice) =>
  choice.kind === 'ignore' ? 'ignore' : `${choice.kind}:${'id' in choice ? (choice.id ?? '') : ''}`;
function decode(value: string): Choice | undefined {
  if (value === 'ignore') return { kind: 'ignore' };
  const [kind, id] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)];
  if (kind === 'sender' && id) return { kind, id };
  if (kind === 'own' && id) return { kind, id };
  if (kind === 'someone-else') return id ? { kind, id } : { kind };
  return undefined;
}

/** The stored answer for a choice; a sender or recipient that is an own account is a transfer. */
export function lightningAnswerOf(
  choice: Choice,
  direction: 'receipt' | 'payment',
): LightningAnswer {
  if (direction === 'receipt') {
    if (choice.kind === 'sender' || choice.kind === 'own') return { senderId: choice.id };
    throw new Error('A receipt names who sent it.');
  }
  switch (choice.kind) {
    case 'own':
      return { recipientId: choice.id };
    case 'someone-else':
      return choice.id
        ? { recipientId: choice.id, sentToSomeoneElse: true }
        : { sentToSomeoneElse: true };
    case 'ignore':
      return { sentToSomeoneElse: false };
    case 'sender':
      throw new Error('A payment names where it went.');
  }
}

/** The answer menu of a receipt or a payment. */
function AnswerSelect({
  editing,
  accountId,
  direction,
  label,
  disabled,
  onAnswer,
}: {
  editing: ProvenanceEditing;
  accountId: string;
  direction: 'receipt' | 'payment';
  label: string;
  disabled: boolean;
  onAnswer: (choice: Choice) => void;
}) {
  const t = useTranslation();
  const privacy = usePrivacyMode();
  const { workspace } = editing;
  const parties = workspace.counterparties?.definitions ?? [];
  const own = parties.filter((party) => party.rampKind === 'own-account' && party.id !== accountId);
  const others = parties.filter((party) => party.rampKind !== 'own-account');
  const name = (id: string, index: number, fallback: string) =>
    privacy ? `${fallback} ${index + 1}` : counterpartyName(workspace, id);
  return (
    <select
      aria-label={label}
      value=""
      disabled={disabled}
      onChange={(event) => {
        const choice = decode(event.target.value);
        if (choice) onAnswer(choice);
      }}
    >
      <option value="">{direction === 'receipt' ? t('From whom?') : t('Where did it go?')}</option>
      {own.length > 0 && (
        <optgroup label={t('Own account (a transfer)')}>
          {own.map((party, index) => (
            <option key={party.id} value={encode({ kind: 'own', id: party.id })}>
              {name(party.id, index, t('Own account'))}
            </option>
          ))}
        </optgroup>
      )}
      {direction === 'receipt' ? (
        others.length > 0 && (
          <optgroup label={t('Sender')}>
            {others.map((party, index) => (
              <option key={party.id} value={encode({ kind: 'sender', id: party.id })}>
                {name(party.id, index, t('Counterparty'))}
              </option>
            ))}
          </optgroup>
        )
      ) : (
        <>
          <optgroup label={t('Someone else')}>
            <option value={encode({ kind: 'someone-else' })}>{t('Someone else')}</option>
            {others.map((party, index) => (
              <option key={party.id} value={encode({ kind: 'someone-else', id: party.id })}>
                {name(party.id, index, t('Counterparty'))}
              </option>
            ))}
          </optgroup>
          <option value="ignore">{t('Ignore (still mine, no recipient)')}</option>
        </>
      )}
    </select>
  );
}

/**
 * "Lightning payments to explain" of one account: each open receipt asks who sent it, each open
 * payment where it went. Several rows of one direction can be answered at once. Below, the
 * payments answered "ignore" can be asked again.
 */
export function LightningExplainList({
  accountId,
  accountName,
  editing,
  entries,
}: {
  accountId: string;
  accountName: string;
  editing: ProvenanceEditing;
  entries: readonly LightningEntryToExplain[];
}) {
  const t = useTranslation();
  const reveal = usePrivate();
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const disabled = !editing.active || editing.busy;
  const ignored = (editing.workspace.lightning?.explanations ?? []).filter(
    (answer) =>
      answer.counterpartyId === accountId &&
      answer.sentToSomeoneElse === false &&
      answer.recipientId === undefined,
  );
  const byKey = new Map(entries.map((entry) => [lightningEntryKey(entry), entry]));
  const chosen = [...selected].flatMap((key) => byKey.get(key) ?? []);
  const directions = new Set(chosen.map((entry) => entry.direction));
  const answer = (refs: readonly LightningEntryToExplain[], choice: Choice) => {
    const direction = refs[0]?.direction;
    if (!direction) return;
    let update: (current: Workspace) => Workspace;
    try {
      const value = lightningAnswerOf(choice, direction);
      const list: LightningEntryRef[] = refs.map(({ counterpartyId, entryId }) => ({
        counterpartyId,
        entryId,
      }));
      update = (current) => explainLightningEntries(current, list, value);
      update(editing.workspace);
    } catch (cause) {
      editing.onNotice(t(cause instanceof Error ? cause.message : 'Could not save the answer.'));
      return;
    }
    editing.onChange(update);
    editing.onNotice(
      t(refs.length === 1 ? 'Answer saved.' : '{count} answers saved.', {
        count: refs.length.toLocaleString(),
      }),
    );
    setSelected(new Set());
  };
  if (!entries.length && !ignored.length) return null;
  const shown = entries.slice(0, limit);
  return (
    <section
      className="lightning-explain"
      aria-label={t('Lightning payments to explain in {name}', { name: reveal(accountName) })}
    >
      {entries.length > 0 && (
        <>
          <h4 className="small">
            {t('Lightning payments to explain ({count})', {
              count: entries.length.toLocaleString(),
            })}
          </h4>
          <ol className="black-box-movements">
            {shown.map((entry) => {
              const key = lightningEntryKey(entry);
              const kind = entry.direction === 'receipt' ? t('Receipt') : t('Payment');
              const label = `${kind} ${dayOf(entry.time)}`;
              return (
                <li key={key} data-testid="lightning-explain-row">
                  <input
                    type="checkbox"
                    aria-label={t('Select {label}', { label })}
                    checked={selected.has(key)}
                    disabled={disabled}
                    onChange={() =>
                      setSelected((current) => {
                        const next = new Set(current);
                        if (!next.delete(key)) next.add(key);
                        return next;
                      })
                    }
                  />
                  <span className="provenance-date">{dayOf(entry.time)}</span>
                  <span className="black-box-movement-kind">{kind}</span>
                  <Amount value={entry.direction === 'receipt' ? entry.sats : -entry.sats} signed />
                  {entry.eurCents !== undefined && (
                    <span className="small muted">
                      <Private>
                        {t('{amount} EUR', {
                          amount: (entry.eurCents / 100).toLocaleString('en-US', {
                            maximumFractionDigits: 2,
                          }),
                        })}
                      </Private>
                    </span>
                  )}
                  {entry.note && (
                    <span className="small lightning-note" title={reveal(entry.note)}>
                      <Private>{entry.note}</Private>
                    </span>
                  )}
                  <span className="provenance-actions">
                    <AnswerSelect
                      editing={editing}
                      accountId={accountId}
                      direction={entry.direction}
                      label={t('Answer for {label}', { label })}
                      disabled={disabled}
                      onAnswer={(choice) => answer([entry], choice)}
                    />
                  </span>
                </li>
              );
            })}
          </ol>
          {entries.length > limit && (
            <button
              className="provenance-more"
              onClick={() => setLimit((current) => current + PAGE)}
            >
              {t('Show more ({count} remaining)', {
                count: (entries.length - limit).toLocaleString(),
              })}
            </button>
          )}
          {chosen.length > 0 && (
            <div className="black-box-form lightning-explain-bulk">
              <span className="small">
                {t('{count} selected', { count: chosen.length.toLocaleString() })}
              </span>
              {directions.size === 1 ? (
                <AnswerSelect
                  editing={editing}
                  accountId={accountId}
                  direction={chosen[0].direction}
                  label={t('Answer for the selected entries')}
                  disabled={disabled}
                  onAnswer={(choice) => answer(chosen, choice)}
                />
              ) : (
                <span className="small muted">
                  {t('Select only receipts or only payments to answer them together.')}
                </span>
              )}
              <button type="button" className="text-button" onClick={() => setSelected(new Set())}>
                {t('Clear selection')}
              </button>
            </div>
          )}
        </>
      )}
      {ignored.length > 0 && (
        <p className="small muted lightning-ignored" data-testid="lightning-ignored">
          {t(
            ignored.length === 1
              ? '1 payment answered as ignored: still yours, no recipient.'
              : '{count} payments answered as ignored: still yours, no recipient.',
            { count: ignored.length.toLocaleString() },
          )}{' '}
          <button
            className="text-button"
            disabled={disabled}
            onClick={() => {
              editing.onChange((current) => clearLightningExplanations(current, ignored));
              editing.onNotice(t('The ignored payments ask again.'));
            }}
          >
            <RotateCcw size={13} aria-hidden="true" /> {t('Ask again')}
          </button>
        </p>
      )}
    </section>
  );
}
