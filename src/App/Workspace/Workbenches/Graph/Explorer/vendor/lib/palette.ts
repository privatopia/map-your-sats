// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
/**
 * Single source of truth for color values needed in JS (SVG fills, canvas,
 * inline styles). HTML chrome uses explorer.css and the app's design tokens instead.
 *
 * LIGHT_COLORS and DARK_COLORS mirror the light Privatopia and navy dark tokens in tokens.css;
 * themePalette() picks the set for the theme applied to the document (data-theme on <html>).
 */

/** Brand and severity hues (shared by both themes and by rasterized images), plus upstream's
 * original dark neutrals. */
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

/** Navy dark neutrals, mirroring tokens.css under data-theme="dark" (--color-paper,
 * --color-surface, --color-raised, --color-ink, --color-muted, --color-faint, --color-rule-strong). */
export const DARK_COLORS = {
  background: '#001a3a',
  foreground: '#e8f1fa',
  muted: '#b4c6da',
  faint: '#97aeca',
  surface1: '#002655',
  surface2: '#0b3366',
  cardBg: '#002655',
  cardBorder: '#2f5a92',
  surfaceInset: '#001a3a',
  surfaceElevated: '#0b3366',
  bitcoinText: '#f7931a',
  bitcoinDisplay: '#f7931a',
  surfaceFloat: '#002655',
} as const;

/** Light Privatopia neutrals, mirroring the default tokens in tokens.css. */
export const LIGHT_COLORS = {
  background: '#fafbfc',
  foreground: '#1d3349',
  muted: '#3a4f66',
  faint: '#56697e',
  surface1: '#ffffff',
  surface2: '#edf4fa',
  cardBg: '#ffffff',
  cardBorder: '#c9d6e3',
  surfaceInset: '#fafbfc',
  surfaceElevated: '#ffffff',
  bitcoinText: '#a84b07',
  bitcoinDisplay: '#a84b07',
  surfaceFloat: '#ffffff',
} satisfies Record<keyof typeof DARK_COLORS, string>;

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

/** Light marks darken the severity hues so they read on white (at least 3:1). */
const LIGHT_SEVERITY = {
  severityCritical: '#b42318',
  severityHigh: '#c2410c',
  severityMedium: '#a16207',
  severityLow: '#1d5fb4',
  severityGood: '#1e7a3e',
} as const;

const LIGHT_FILLS = {
  fillCritical: LIGHT_SEVERITY.severityCritical,
  fillHigh: LIGHT_SEVERITY.severityHigh,
  fillMedium: LIGHT_SEVERITY.severityMedium,
  fillLow: LIGHT_SEVERITY.severityLow,
  fillGood: LIGHT_SEVERITY.severityGood,
} satisfies Record<keyof typeof DARK_FILLS, string>;

/** Full resolved palettes for JS-drawn surfaces (SVG, inline styles). */
export const DARK_PALETTE: Palette = { ...COLORS, ...DARK_COLORS, ...DARK_FILLS };
export const LIGHT_PALETTE: Palette = {
  ...COLORS,
  ...LIGHT_SEVERITY,
  ...LIGHT_COLORS,
  ...LIGHT_FILLS,
};

export type PaletteTheme = 'light' | 'dark';

/** The theme applied to the document; light outside a styled document. */
export function paletteTheme(): PaletteTheme {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark'
    ? 'dark'
    : 'light';
}

/** Palette for the given theme, by default the one applied to the document. */
export function themePalette(theme: PaletteTheme = paletteTheme()): Palette {
  return theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
}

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

/** Graph annotation accent (labels, shapes, selection); darker amber on light surfaces. */
export function annotationColor(theme: PaletteTheme = paletteTheme()): string {
  return theme === 'dark' ? HUES.amber500 : '#a15c07';
}

/** Edge/legend color for outputs the user marked as change. */
export function changeMarkedColor(theme: PaletteTheme = paletteTheme()): string {
  return theme === 'dark' ? HUES.amber600 : '#b45309';
}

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
