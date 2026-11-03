// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { Text } from '@visx/text';

interface SvgCircleButtonProps {
  cx: number;
  cy: number;
  r: number;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  /** Accessible name (the glyph alone says nothing to a screen reader). */
  label: string;
  glyph: string;
  glyphColor: string;
  fontSize: number;
  onActivate: () => void;
  /** Shown on hover; defaults to the label. */
  title?: string;
  /** Drawn dimmed, announced as unavailable and never activated. */
  disabled?: boolean;
}

/** Smallest hit radius: a 24px target at zoom 1 even when the drawn glyph is smaller. */
const MIN_HIT_R = 12;

/** Round SVG button (graph "+" expand, "x" collapse/delete): clickable and keyboard-activatable. */
export function SvgCircleButton({
  cx,
  cy,
  r,
  fill,
  stroke,
  strokeWidth,
  label,
  glyph,
  glyphColor,
  fontSize,
  onActivate,
  title,
  disabled = false,
}: SvgCircleButtonProps) {
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={`graph-btn${disabled ? ' is-disabled' : ''}`}
      style={{ cursor: disabled ? 'not-allowed' : 'pointer' }}
      opacity={disabled ? 0.45 : undefined}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onActivate();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        if (!disabled) onActivate();
      }}
    >
      <title>{title ?? label}</title>
      <circle cx={cx} cy={cy} r={Math.max(r, MIN_HIT_R)} fill="transparent" />
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={fill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={disabled ? '2 2' : undefined}
      />
      <Text
        x={cx}
        y={cy + Math.round(fontSize / 3)}
        fontSize={fontSize}
        fontWeight={700}
        textAnchor="middle"
        fill={glyphColor}
        style={{ pointerEvents: 'none' }}
      >
        {glyph}
      </Text>
    </g>
  );
}
