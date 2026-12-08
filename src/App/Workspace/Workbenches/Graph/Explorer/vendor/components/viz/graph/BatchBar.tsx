// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { MAX_LABEL_LENGTH } from '../../../lib/labels/bip329';

interface BatchBarProps {
  graphActionsOnly?: boolean;
  count: number;
  onLabel: (label: string) => void;
  onHide: () => void;
  onIsolate: (hops: 1 | 2) => void;
  onRemove: () => void;
  onSelectAll: () => void;
  onClear: () => void;
}

const btn = 'cgx-btn';

/** Floating actions for the multi-selection, at the bottom of the canvas. */
export function BatchBar({
  graphActionsOnly,
  count,
  onLabel,
  onHide,
  onIsolate,
  onRemove,
  onSelectAll,
  onClear,
}: BatchBarProps) {
  const { t } = useTranslation();
  const [labelText, setLabelText] = useState<string | null>(null);

  const applyLabel = (e: React.FormEvent) => {
    e.preventDefault();
    if (labelText === null) return;
    onLabel(labelText.trim());
    setLabelText(null);
  };

  return (
    <div
      role="group"
      aria-label={t('graph.batch.title', { defaultValue: 'Selection actions' })}
      data-testid="graph-batch-bar"
      className="cgx-batch"
    >
      <span className="cgx-strong cgx-text-sm" aria-live="polite">
        {t('graph.batch.count', { count, defaultValue: '{{count}} selected' })}
      </span>
      {labelText !== null ? (
        <form onSubmit={applyLabel} className="cgx-row cgx-batch__form">
          <input
            autoFocus
            value={labelText}
            onChange={(e) => setLabelText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setLabelText(null);
              }
            }}
            maxLength={MAX_LABEL_LENGTH}
            aria-label={t('graph.batch.labelInput', {
              defaultValue: 'Label for the selected nodes',
            })}
            placeholder={t('graph.batch.labelInput', {
              defaultValue: 'Label for the selected nodes',
            })}
            className="cgx-input"
          />
          <button type="submit" className={btn}>
            {t('graph.batch.apply', { defaultValue: 'Apply' })}
          </button>
          <button type="button" className={btn} onClick={() => setLabelText(null)}>
            {t('graph.batch.cancel', { defaultValue: 'Cancel' })}
          </button>
        </form>
      ) : (
        <>
          {!graphActionsOnly && (
            <button type="button" className={btn} onClick={() => setLabelText('')}>
              {t('graph.batch.label', { defaultValue: 'Label' })}
            </button>
          )}
          <button type="button" className={btn} onClick={onHide}>
            {t('graph.batch.hide', { defaultValue: 'Hide' })}
          </button>
          <button type="button" className={btn} onClick={() => onIsolate(1)}>
            {t('graph.batch.isolate1', { defaultValue: 'Isolate 1 hop' })}
          </button>
          <button type="button" className={btn} onClick={() => onIsolate(2)}>
            {t('graph.batch.isolate2', { defaultValue: 'Isolate 2 hops' })}
          </button>
          <button type="button" className={`${btn} cgx-btn--danger`} onClick={onRemove}>
            {t('graph.batch.remove', { defaultValue: 'Remove' })}
          </button>
          {!graphActionsOnly && (
            <>
              <button type="button" className={btn} onClick={onSelectAll}>
                {t('graph.batch.selectAll', { defaultValue: 'Select all visible' })}
              </button>
              <button type="button" className={btn} onClick={onClear}>
                {t('graph.batch.clear', { defaultValue: 'Clear' })}
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
