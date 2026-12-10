import { useId, useMemo } from 'react';
import { Link2 } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import { linkInflowToOutflows } from '../../../../../Core/Workspace/Annotations/bridges';
import {
  suggestPegInLinks,
  type PegInSuggestion,
} from '../../../../../Core/Workspace/Provenance/bridgeCandidates';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Amount } from '../../../../Controls/Display/Amount';
import { useTranslation } from '../../../../i18n';
import { usePrivate } from '../../../../privacyMode';
import { transactionDate, type ProvenanceEditing } from './provenanceView';

/** Confirm suggested peg-in links. A suggestion whose subjects changed meanwhile is skipped. */
function linkPegIns(workspace: Workspace, suggestions: readonly PegInSuggestion[]): Workspace {
  let next = workspace;
  for (const suggestion of suggestions)
    next = linkInflowToOutflows(next, {
      id: crypto.randomUUID(),
      inflowTransactionId: suggestion.inflowTransactionId,
      outflowOutputIds: suggestion.outflowOutputIds,
      provider: 'peg',
      outflowChain: 'bitcoin',
      inflowChain: 'liquid',
    });
  return next;
}

/**
 * Liquid peg-ins whose peg-in inputs claim payments of the user's own Bitcoin wallets. The claim
 * is on-chain proof, so each is an exact match; still nothing is linked until the user confirms
 * one or all of them, each confirmation one Undo step.
 */
export function LiquidPegIns({ editing }: { editing: ProvenanceEditing }) {
  const t = useTranslation();
  const reveal = usePrivate();
  const headingId = useId();
  const { result, workspace } = editing;
  const suggestions = useMemo(() => suggestPegInLinks(result), [result]);
  if (!suggestions.length) return null;
  const disabled = !editing.active || editing.busy;
  const confirm = (chosen: readonly PegInSuggestion[]) => {
    try {
      linkPegIns(workspace, chosen);
    } catch (cause) {
      editing.onNotice(t(cause instanceof Error ? cause.message : 'Could not link the peg-ins.'));
      return;
    }
    editing.onChange((current) => linkPegIns(current, chosen));
    editing.onNotice(
      t(
        chosen.length === 1
          ? 'Linked. The peg-in now inherits the provenance of the Bitcoin it claims.'
          : 'Linked {count} peg-ins. Each inherits the provenance of the Bitcoin it claims.',
        { count: chosen.length },
      ),
    );
  };
  return (
    <section className="provenance-pegins" aria-labelledby={headingId}>
      <div className="provenance-section-heading">
        <h2 id={headingId}>{t('Peg-ins to link ({count})', { count: suggestions.length })}</h2>
        {suggestions.length > 1 && (
          <button type="button" disabled={disabled} onClick={() => confirm(suggestions)}>
            <Link2 size={13} aria-hidden="true" />{' '}
            {t('Link all ({count})', { count: suggestions.length })}
          </button>
        )}
      </div>
      <p className="small muted">
        {t('Each of these Liquid peg-ins claims a payment from your Bitcoin wallets on chain.')}
      </p>
      <ol className="provenance-list">
        {suggestions.map((suggestion) => {
          const inflow = result.transactions.get(suggestion.inflowTransactionId);
          const valueSats = (inflow?.ownOutputIds ?? []).reduce(
            (sum, id) => sum + (result.outputs.get(id)?.valueSats ?? 0),
            0,
          );
          const sources = [
            ...new Set(suggestion.outflowOutputIds.map((id) => id.split(':')[1] ?? id)),
          ];
          const label = t('peg-in {txid}', {
            txid: reveal(short(suggestion.inflowTransactionId)),
          });
          return (
            <li key={suggestion.inflowTransactionId} className="provenance-row" aria-label={label}>
              <div className="provenance-row-summary">
                <span className="provenance-date">
                  {transactionDate(workspace, suggestion.inflowTransactionId)}
                </span>
                <Amount value={valueSats} as="strong" />
                <span className="provenance-badge">{t('Exact')}</span>
                <span className="small muted">
                  {t('claims {outputs}', {
                    outputs: sources.map((txid) => reveal(short(txid))).join(', '),
                  })}
                </span>
                <button
                  type="button"
                  className="text-button"
                  disabled={disabled}
                  aria-label={t('Link {label}', { label })}
                  onClick={() => confirm([suggestion])}
                >
                  <Link2 size={13} aria-hidden="true" /> {t('Link')}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
