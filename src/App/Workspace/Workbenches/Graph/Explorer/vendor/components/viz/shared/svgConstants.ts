// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Single dark palette: upstream's light-theme branches and grade bands are removed. The accent
// follows chaingraph's data-accent-theme through readAccentColor.
import { COLORS, DARK_PALETTE } from '../../../lib/palette';
import { readAccentColor } from '../../../hooks/useTheme';

const SURFACE_KEY_LIST = [
  'background',
  'foreground',
  'muted',
  'cardBg',
  'cardBorder',
  'surfaceInset',
  'surfaceElevated',
] as const;
type SurfaceKey = (typeof SURFACE_KEY_LIST)[number];
type SurfaceColors = Readonly<Record<SurfaceKey, string>>;

export const DARK_SURFACES: SurfaceColors = Object.fromEntries(
  SURFACE_KEY_LIST.map((k) => [k, DARK_PALETTE[k]]),
) as SurfaceColors;

/** Returns the surface colors. Safe to call at render time. */
export function getSurfaceColors(): SurfaceColors {
  return DARK_SURFACES;
}

/** Text drawn in a mark color. Dark surfaces take the mark color itself. */
export function svgTextColor(color: string): string {
  return color;
}

type SvgColorMap = {
  readonly critical: string;
  readonly high: string;
  readonly medium: string;
  readonly low: string;
  readonly good: string;
  readonly bitcoin: string;
  readonly bitcoinHover: string;
  readonly background: string;
  readonly foreground: string;
  readonly muted: string;
  readonly cardBg: string;
  readonly cardBorder: string;
  readonly surfaceInset: string;
  readonly surfaceElevated: string;
};

const STATIC_COLORS = {
  critical: COLORS.severityCritical,
  high: COLORS.severityHigh,
  medium: COLORS.severityMedium,
  low: COLORS.severityLow,
  good: COLORS.severityGood,
  bitcoinHover: COLORS.bitcoinHover,
  ...DARK_SURFACES,
};

/**
 * Hex colors for SVG fills and strokes. `bitcoin` resolves to chaingraph's current accent at read
 * time; everything else is static.
 */
export const SVG_COLORS: SvgColorMap = {
  ...STATIC_COLORS,
  get bitcoin() {
    return readAccentColor(COLORS.bitcoin);
  },
};
