// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
//
// Added here: the host's attention markers (GraphStyleProvider.nodeAttention). Not in upstream.
import type { KeyboardEvent, MouseEvent } from 'react';
import type { GraphAttention } from '../../../../explorerContract';
import { useTranslation } from '../../../lib/i18n';

/** Marker radius in graph units: a 26px badge at zoom 1. */
export const ATTENTION_R = 13;
const GAP = 6;
/** Distance of a marker from the card's top and right edges. */
const INSET = 4;

function attentionKinds(items: readonly GraphAttention[] | undefined) {
  return (['question', 'warning'] as const).flatMap((kind) => {
    const labels = (items ?? []).filter((item) => item.kind === kind).map((item) => item.label);
    return labels.length ? [{ kind, label: labels.join('. ') }] : [];
  });
}

/** Width the markers take from the card's top row, so its headline can stop short of them. */
export function attentionWidth(items: readonly GraphAttention[] | undefined): number {
  const count = attentionKinds(items).length;
  return count ? INSET + count * (2 * ATTENTION_R + GAP) : 0;
}

interface NodeAttentionProps {
  /** Top-right corner of the node card. */
  x: number;
  y: number;
  items: readonly GraphAttention[] | undefined;
  /** Called when a marker is clicked or activated with Enter or Space. */
  onActivate?: (kind: GraphAttention['kind']) => void;
}

/**
 * Round "?" and "!" markers inside the card's top-right corner: the question in the corner, a
 * warning beside it. Kept inside the card so lane names, the time header and edges never cover
 * them. Several items of one kind share a marker and its accessible name.
 */
export function NodeAttention({ x, y, items, onActivate }: NodeAttentionProps) {
  const { t } = useTranslation();
  if (!items?.length) return null;
  // The host's labels are English copy, translated here.
  const kinds = attentionKinds(items.map((item) => ({ ...item, label: t(item.label) })));
  return (
    <g className="cgx-attention-group">
      {kinds.map(({ kind, label }, index) => {
        const cx = x - INSET - ATTENTION_R - index * (2 * ATTENTION_R + GAP);
        const cy = y + INSET + ATTENTION_R;
        const activate = (event: MouseEvent | KeyboardEvent) => {
          event.stopPropagation();
          event.preventDefault();
          onActivate?.(kind);
        };
        return (
          <g
            key={kind}
            className={`cgx-attention cgx-attention--${kind}`}
            data-testid="node-attention"
            data-kind={kind}
            role={onActivate ? 'button' : 'img'}
            tabIndex={onActivate ? 0 : undefined}
            aria-label={label}
            transform={`translate(${cx}, ${cy})`}
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onClick={onActivate ? activate : undefined}
            onKeyDown={(event) => {
              if (onActivate && (event.key === 'Enter' || event.key === ' ')) activate(event);
            }}
          >
            <title>{label}</title>
            {/* A larger transparent hit area keeps the marker easy to click when zoomed out */}
            <circle r={ATTENTION_R + 4} fill="transparent" />
            <circle className="cgx-attention__disc" r={ATTENTION_R} />
            <text
              className="cgx-attention__glyph"
              textAnchor="middle"
              dominantBaseline="central"
              y={1}
              fontSize={17}
              fontWeight={800}
              aria-hidden
            >
              {kind === 'question' ? '?' : '!'}
            </text>
          </g>
        );
      })}
    </g>
  );
}
