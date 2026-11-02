// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Light and dark palettes follow data-theme on <html>; the accent follows data-accent-theme
// through readAccentColor. Every value resolves when read, so a render after a theme change
// draws in the new colours.
import { COLORS, themePalette, type PaletteTheme, paletteTheme } from '../../../lib/palette';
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

function surfacesFor(theme: PaletteTheme): SurfaceColors {
  const palette = themePalette(theme);
  return Object.fromEntries(SURFACE_KEY_LIST.map((k) => [k, palette[k]])) as SurfaceColors;
}

const SURFACES: Record<PaletteTheme, SurfaceColors> = {
  light: surfacesFor('light'),
  dark: surfacesFor('dark'),
};

/** Returns the surface colors of the applied theme. Safe to call at render time. */
export function getSurfaceColors(): SurfaceColors {
  return SURFACES[paletteTheme()];
}

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Text drawn in a mark color. Dark surfaces take the mark color itself; light surfaces darken it
 * until it reaches 4.5:1 against the node surface, keeping its hue.
 */
export function svgTextColor(color: string): string {
  if (paletteTheme() === 'dark' || !/^#[0-9a-f]{6}$/i.test(color)) return color;
  const surface = luminance(getSurfaceColors().surfaceElevated);
  const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  for (let factor = 1; factor > 0; factor -= 0.05) {
    const hex = `#${rgb
      .map((c) =>
        Math.round(c * factor)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
    if ((surface + 0.05) / (luminance(hex) + 0.05) >= 4.5) return hex;
  }
  return '#000000';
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

const palette = () => themePalette();

/**
 * Hex colors for SVG fills and strokes, resolved for the applied theme at read time. `bitcoin`
 * resolves to the current accent.
 */
export const SVG_COLORS: SvgColorMap = {
  get critical() {
    return palette().severityCritical;
  },
  get high() {
    return palette().severityHigh;
  },
  get medium() {
    return palette().severityMedium;
  },
  get low() {
    return palette().severityLow;
  },
  get good() {
    return palette().severityGood;
  },
  get bitcoinHover() {
    return palette().bitcoinHover;
  },
  get background() {
    return getSurfaceColors().background;
  },
  get foreground() {
    return getSurfaceColors().foreground;
  },
  get muted() {
    return getSurfaceColors().muted;
  },
  get cardBg() {
    return getSurfaceColors().cardBg;
  },
  get cardBorder() {
    return getSurfaceColors().cardBorder;
  },
  get surfaceInset() {
    return getSurfaceColors().surfaceInset;
  },
  get surfaceElevated() {
    return getSurfaceColors().surfaceElevated;
  },
  get bitcoin() {
    return readAccentColor(COLORS.bitcoin);
  },
};
