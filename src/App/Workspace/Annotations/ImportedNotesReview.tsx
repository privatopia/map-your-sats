import { X } from 'lucide-react';
import { Modal } from '../../Dialogs/Modal';
import { useTranslation } from '../../i18n';
import type { ImportedNotesController } from './useImportedNotes';
import { ImportChanges } from './LabelTransferReview';
import './label-exchange.css';

const ORIGIN_NAMES = {
  trade: 'Exchange and trade exports',
  lightning: 'Lightning exports',
  'outside-payment': 'Outside payments',
} as const;

/** The one-click review: old and new values side by side, applied as one undoable edit. */
export function ImportedNotesReview({ notes }: { notes: ImportedNotesController }) {
  const t = useTranslation();
  const plan = notes.plan;
  if (!plan) return null;
  const count = plan.transactionCount;
  const origins = [...new Set(Object.values(plan.sources).flat())];
  return (
    <Modal
      title={t('Imported descriptions')}
      onClose={notes.closeReview}
      className="label-exchange compact-controls"
      fallbackFocusSelector='[aria-label="Workspace menu"]'
    >
      <div className="label-exchange-body">
        <p className="muted">
          {t(
            'Descriptions from imported files can become transaction labels. An empty label is filled; an existing label is never changed, and the text is added to the note instead when the note does not already contain it. Payment hashes, amounts and fee remarks are left out.',
          )}
        </p>
        <p className="label-summary" role="status">
          <strong>
            {count
              ? t(
                  count === 1
                    ? 'Descriptions for {count} transaction'
                    : 'Descriptions for {count} transactions',
                  { count },
                )
              : t('No descriptions to take over')}
          </strong>
          {!!origins.length && (
            <span className="muted">
              {' · '}
              {origins.map((origin) => t(ORIGIN_NAMES[origin])).join(', ')}
            </span>
          )}
        </p>
        {!!plan.issues.length && (
          <p className="muted">
            {t(
              plan.issues.length === 1
                ? '{count} note is too long to take more text; the description is not added to it.'
                : '{count} notes are too long to take more text; the description is not added to them.',
              { count: plan.issues.length },
            )}
          </p>
        )}
        <ImportChanges
          changes={plan.changes}
          afterHeading={t('After taking over')}
          showOriginal={false}
        />
      </div>
      <div className="button-row label-exchange-actions">
        <button type="button" onClick={notes.closeReview}>
          {t('Cancel')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!plan.changes.length}
          onClick={notes.apply}
        >
          {count === 1
            ? t('Take over 1 description')
            : t('Take over {count} descriptions', { count })}
        </button>
      </div>
    </Modal>
  );
}

/** Offered after an import brought new descriptions; dismissing keeps them for later. */
export function ImportedNotesOffer({ notes }: { notes: ImportedNotesController }) {
  const t = useTranslation();
  if (!notes.offer || notes.plan) return null;
  return (
    <div className="deep-link-banner imported-notes-offer" role="status">
      <span className="deep-link-banner-label">
        {t(
          notes.pending === 1
            ? 'Descriptions for {count} transaction can become labels.'
            : 'Descriptions for {count} transactions can become labels.',
          { count: notes.pending },
        )}
      </span>
      <button type="button" onClick={notes.openReview}>
        {t('Review')}
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label={t('Not now')}
        onClick={notes.dismissOffer}
      >
        <X size={15} />
      </button>
    </div>
  );
}
