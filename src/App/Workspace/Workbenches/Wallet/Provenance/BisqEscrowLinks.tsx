import { useId, useMemo } from 'react';
import { Link2 } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import { linkInflowToOutflows } from '../../../../../Core/Workspace/Annotations/bridges';
import {
  bisqEscrowNote,
  suggestBisqEscrowLinks,
  type BisqEscrowSuggestion,
} from '../../../../../Core/Workspace/Trades/import/bisq';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Amount } from '../../../../Controls/Display/Amount';
import { useTranslation } from '../../../../i18n';
import { usePrivate } from '../../../../privacyMode';
import { transactionDate, type ProvenanceEditing } from './provenanceView';

/** Confirm suggested escrow links, one link per trade. */
function linkEscrows(workspace: Workspace, suggestions: readonly BisqEscrowSuggestion[]) {
  let next = workspace;
  for (const suggestion of suggestions)
    next = linkInflowToOutflows(next, {
      id: crypto.randomUUID(),
      inflowTransactionId: suggestion.inflowTransactionId,
      outflowOutputIds: suggestion.outflowOutputIds,
      provider: 'other',
      note: bisqEscrowNote(suggestion.externalRef),
    });
  return next;
}

/**
 * Imported Bisq trades whose escrow deposit and payout are both loaded. Linking the deposit output
 * to the payout keeps the provenance of the security deposit that comes back with the payout; the
 * bitcoin bought keeps the platform as its source. Nothing is linked until the user confirms one
 * or all, each confirmation one Undo step.
 */
export function BisqEscrowLinks({ editing }: { editing: ProvenanceEditing }) {
  const t = useTranslation();
  const reveal = usePrivate();
  const headingId = useId();
  const { result, workspace } = editing;
  const suggestions = useMemo(
    () =>
      suggestBisqEscrowLinks(
        result,
        workspace.chainData.transactions,
        workspace.trades?.entries ?? [],
      ),
    [result, workspace.chainData.transactions, workspace.trades],
  );
  if (!suggestions.length) return null;
  const disabled = !editing.active || editing.busy;
  const confirm = (chosen: readonly BisqEscrowSuggestion[]) => {
    try {
      linkEscrows(workspace, chosen);
    } catch (cause) {
      editing.onNotice(
        t(cause instanceof Error ? cause.message : 'Could not link the escrow payouts.'),
      );
      return;
    }
    editing.onChange((current) => linkEscrows(current, chosen));
    editing.onNotice(
      t(
        chosen.length === 1
          ? 'Linked. The payout now carries the provenance of your deposit.'
          : 'Linked {count} payouts. Each carries the provenance of your deposit.',
        { count: chosen.length },
      ),
    );
  };
  return (
    <section className="provenance-pegins" aria-labelledby={headingId}>
      <div className="provenance-section-heading">
        <h2 id={headingId}>{t('Bisq escrows to link ({count})', { count: suggestions.length })}</h2>
        {suggestions.length > 1 && (
          <button type="button" disabled={disabled} onClick={() => confirm(suggestions)}>
            <Link2 size={13} aria-hidden="true" />{' '}
            {t('Link all ({count})', { count: suggestions.length })}
          </button>
        )}
      </div>
      <p className="small muted">
        {t(
          'Each Bisq payout returns your security deposit from the escrow you paid into. A link keeps that deposit’s provenance.',
        )}
      </p>
      <ol className="provenance-list">
        {suggestions.map((suggestion) => {
          const inflow = result.transactions.get(suggestion.inflowTransactionId);
          const valueSats = (inflow?.ownOutputIds ?? []).reduce(
            (sum, id) => sum + (result.outputs.get(id)?.valueSats ?? 0),
            0,
          );
          const label = t('Bisq payout {txid}', {
            txid: reveal(short(suggestion.inflowTransactionId)),
          });
          return (
            <li key={suggestion.inflowTransactionId} className="provenance-row" aria-label={label}>
              <div className="provenance-row-summary">
                <span className="provenance-date">
                  {transactionDate(workspace, suggestion.inflowTransactionId)}
                </span>
                <Amount value={valueSats} as="strong" />
                <span className="provenance-badge">
                  {t(suggestion.kind === 'buy' ? 'Buy' : 'Sell')}
                </span>
                <span className="small muted">
                  {t('trade {reference}, deposit {txid}', {
                    reference: reveal(suggestion.externalRef ?? ''),
                    txid: reveal(short(suggestion.outflowOutputIds[0].split(':')[1] ?? '')),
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
