// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
/**
 * Single source of truth for color values needed in JS (SVG fills, canvas,
 * inline styles). HTML chrome uses explorer.css and chaingraph tokens instead.
 *
 * DARK_COLORS mirrors chaingraph's dark tokens over the brand and severity
 * values in COLORS.
 */

/** Brand and severity hues (shared by both themes and by rasterized images), plus the original dark neutrals. */
export const COLORS = {
  background: '#0c0c0e',
  foreground: '#f0f0f2',
  muted: '#d4d4dc',
  cardBg: '#1c1c20',
  cardBorder: '#444450',
  surfaceInset: '#151518',
  surfaceElevated: '#222228',
  bitcoin: '#f7931a',
  bitcoinHover: '#e8850f',
  violet: '#8b5cf6',
  success: '#28d065',
  warning: '#eab308',
  danger: '#ef4444',
  info: '#60a5fa',
  severityCritical: '#ef4444',
  severityHigh: '#f97316',
  severityMedium: '#eab308',
  severityLow: '#60a5fa',
  severityGood: '#28d065',
} as const;

/**
 * Dark neutrals. Chaingraph has a single dark palette, so upstream's light theme is dropped and
 * these values mirror chaingraph's tokens.css (--color-paper, --color-surface, --color-raised,
 * --color-ink, --color-muted, --color-faint, --color-rule) for SVG drawing that cannot read CSS.
 */
export const DARK_COLORS = {
  background: '#14191b',
  foreground: '#edf0e9',
  muted: '#a1adb0',
  faint: '#859298',
  surface1: '#1c2225',
  surface2: '#242c2f',
  cardBg: '#1c2225',
  cardBorder: '#303a3e',
  surfaceInset: '#14191b',
  surfaceElevated: '#242c2f',
  bitcoinText: '#f7931a',
  bitcoinDisplay: '#f7931a',
  surfaceFloat: '#1c2225',
} as const;

type Palette = Readonly<
  Record<keyof typeof COLORS | keyof typeof DARK_COLORS | keyof typeof DARK_FILLS, string>
>;

/** Dark marks use the severity hues themselves. */
const DARK_FILLS = {
  fillCritical: COLORS.severityCritical,
  fillHigh: COLORS.severityHigh,
  fillMedium: COLORS.severityMedium,
  fillLow: COLORS.severityLow,
  fillGood: COLORS.severityGood,
} as const;

/** Full resolved palette for JS-drawn surfaces (SVG, inline styles). */
export const DARK_PALETTE: Palette = { ...COLORS, ...DARK_COLORS, ...DARK_FILLS };

/**
 * Fixed chart hues (Tailwind default-scale values plus the brand green), used
 * by SVG gradients and graph encodings. Independent of the semantic tokens, so
 * a severity palette change never recolors a data encoding.
 */
export const HUES = {
  brandGreen: '#28d065',
  red300: '#fca5a5',
  red400: '#f87171',
  red600: '#dc2626',
  red800: '#991b1b',
  orange400: '#fb923c',
  orange500: '#f97316',
  orange600: '#ea580c',
  amber300: '#fcd34d',
  amber400: '#fbbf24',
  amber500: '#f59e0b',
  amber600: '#d97706',
  yellow400: '#facc15',
  yellow600: '#ca8a04',
  green400: '#4ade80',
  green600: '#16a34a',
  emerald400: '#34d399',
  emerald600: '#059669',
  emerald800: '#065f46',
  cyan500: '#06b6d4',
  blue300: '#93c5fd',
  blue400: '#60a5fa',
  blue500: '#3b82f6',
  blue600: '#2563eb',
  violet400: '#a78bfa',
  violet500: '#8b5cf6',
  fuchsia400: '#e879f9',
  fuchsia600: '#c026d3',
  pink500: '#ec4899',
  slate300: '#cbd5e1',
  gray400: '#9ca3af',
  gray500: '#6b7280',
  gray600: '#4b5563',
  gray900: '#111827',
  stone500: '#78716c',
  neutral200: '#e5e5e5',
} as const;

/** Graph annotation accent (labels, shapes, selection). */
export const ANNOTATION_COLOR = HUES.amber500;

/** Edge/legend color for outputs the user marked as change. */
export const CHANGE_MARKED_COLOR = HUES.amber600;

/** Parse "#rrggbb" into an [r, g, b] tuple. */
export function hexToRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

/** Convert "#rrggbb" to an rgba() string with the given opacity. */
export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
