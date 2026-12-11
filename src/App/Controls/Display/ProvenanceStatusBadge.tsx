import type { CSSProperties } from 'react';
import type { ProvenanceStatus } from '../../../Core/Workspace/Provenance/provenance';
import {
  PROVENANCE_GROUP_DESCRIPTIONS,
  PROVENANCE_STATUS_LABELS,
  provenanceMarkShape,
  provenanceStatusCssColor,
  provenanceStatusGroup,
  type ProvenanceStatusGroup,
} from './provenanceStatus';
import './provenance-status.css';
import { useTranslation } from '../../i18n';

/** Small shape in the current colour: filled for a single class, hollow for a partial one. */
export function ProvenanceMark({ status }: { status: ProvenanceStatus | ProvenanceStatusGroup }) {
  const shape = provenanceMarkShape(status);
  return (
    <svg
      className="provenance-mark"
      viewBox="0 0 10 10"
      width="10"
      height="10"
      aria-hidden="true"
      focusable="false"
    >
      {shape === 'circle' && <circle cx="5" cy="5" r="4" fill="currentColor" />}
      {shape === 'diamond' && <path d="M5 0.5 9.5 5 5 9.5 0.5 5Z" fill="currentColor" />}
      {shape === 'half' && (
        <>
          <circle cx="5" cy="5" r="3.9" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M5 1.1A3.9 3.9 0 0 0 5 8.9Z" fill="currentColor" />
        </>
      )}
      {shape === 'ring' && (
        <circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
      )}
      {shape === 'hollow-diamond' && (
        <path d="M5 1.2 8.8 5 5 8.8 1.2 5Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
      )}
      {shape === 'square' && (
        <rect
          x="1.5"
          y="1.5"
          width="7"
          height="7"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

/** Provenance class of a coin or transaction, in its status colour with a matching shape. */
export function ProvenanceStatusBadge({
  status,
  title,
}: {
  status: ProvenanceStatus;
  /** Replaces the default explanation of the class. */
  title?: string;
}) {
  const t = useTranslation();
  const group = provenanceStatusGroup(status);
  return (
    <span
      className={`provenance-status${group === 'partial' ? ' is-partial' : ''}`}
      title={title ?? t(PROVENANCE_GROUP_DESCRIPTIONS[group])}
      style={{ '--provenance-status-color': provenanceStatusCssColor(status) } as CSSProperties}
    >
      <ProvenanceMark status={status} />
      {t(PROVENANCE_STATUS_LABELS[status])}
    </span>
  );
}
