// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
//
// Added here: the host's attention markers (GraphStyleProvider.nodeAttention). Not in upstream.
import type { KeyboardEvent, MouseEvent } from 'react';
import type { GraphAttention } from '../../../../explorerContract';

/** Marker radius in graph units: a 26px badge at zoom 1. */
export const ATTENTION_R = 13;
const GAP = 6;

interface NodeAttentionProps {
  /** Top-right corner of the node card. */
  x: number;
  y: number;
  items: readonly GraphAttention[] | undefined;
  /** Called when a marker is clicked or activated with Enter or Space. */
  onActivate?: (kind: GraphAttention['kind']) => void;
}

/**
 * Round "?" and "!" markers centred on the node's top-right corner: the question on the corner,
 * a warning beside it. Several items of one kind share a marker and its accessible name.
 */
export function NodeAttention({ x, y, items, onActivate }: NodeAttentionProps) {
  if (!items?.length) return null;
  const kinds = (['question', 'warning'] as const).flatMap((kind) => {
    const labels = items.filter((item) => item.kind === kind).map((item) => item.label);
    return labels.length ? [{ kind, label: labels.join('. ') }] : [];
  });
  return (
    <g className="cgx-attention-group">
      {kinds.map(({ kind, label }, index) => {
        const cx = x - index * (2 * ATTENTION_R + GAP);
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
            transform={`translate(${cx}, ${y})`}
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
