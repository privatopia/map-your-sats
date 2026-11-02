import type { AttentionKind } from '../../../Core/Workspace/Provenance/attention';
import './attention-mark.css';

/**
 * The round "?" (information the user can add) or "!" (warning) used wherever a transaction
 * needs attention: Flow's toolbar and quick-label panel, and Wallet rows. Flow's node markers
 * draw the same mark in SVG.
 */
export function AttentionMark({
  kind,
  label,
  size = 'md',
}: {
  kind: AttentionKind;
  /** Accessible name; omit when nearby text already says it. */
  label?: string;
  size?: 'md' | 'lg';
}) {
  return (
    <span
      className={`attention-mark is-${kind} is-${size}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      title={label}
    >
      {kind === 'question' ? '?' : '!'}
    </span>
  );
}
