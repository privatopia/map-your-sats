import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BLACK_BOX_KIND_COLORS } from './Controls/Display/blackBoxKind';
import { PROVENANCE_STATUS_COLORS } from './Controls/Display/provenanceStatus';
import {
  DARK_COLORS,
  LIGHT_COLORS,
} from './Workspace/Workbenches/Graph/Explorer/vendor/lib/palette';

const tokens = readFileSync(new URL('../../tokens.css', import.meta.url), 'utf8');

function block(selector: string): Record<string, string> {
  const start = tokens.indexOf(`${selector} {`);
  const body = tokens.slice(start, tokens.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/gi)].map((match) => [
      match[1],
      match[2].toLowerCase(),
    ]),
  );
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const light = block(':root');
const themes = { light, dark: { ...light, ...block(":root[data-theme='dark']") } };
const backgrounds = ['color-paper', 'color-surface', 'color-raised', 'color-hover', 'color-tint'];
const text = [
  'color-heading',
  'color-ink',
  'color-muted',
  'color-faint',
  'color-accent',
  'color-tx',
  'color-output',
  'color-flow-output',
  'color-address',
  'color-error',
  'color-warning',
  'color-success',
  'color-provenance-kyc',
  'color-provenance-nokyc',
  'color-provenance-mixed',
  'color-provenance-unknown',
  'color-box-exchange',
  'color-box-lightning',
  'color-box-liquid',
  'color-box-ecash',
  'color-box-custodial',
  'color-box-other-asset',
  'color-chip-ink',
];

describe.each(Object.entries(themes))('%s theme tokens', (theme, values) => {
  it('keep text at WCAG AA contrast on every background', () => {
    for (const foreground of text)
      for (const background of backgrounds)
        expect(
          contrast(values[foreground], values[background]),
          `${foreground} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
  });

  it('keep the accent text readable on the accent', () => {
    expect(contrast(values['color-accent-ink'], values['color-accent'])).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  it('keep focus rings at 3:1 on every background', () => {
    for (const background of backgrounds)
      expect(
        contrast(values['color-focus'], values[background]),
        `color-focus on ${background}`,
      ).toBeGreaterThanOrEqual(3);
  });

  it('match the provenance colours drawn in Flow', () => {
    const drawn = PROVENANCE_STATUS_COLORS[theme as keyof typeof PROVENANCE_STATUS_COLORS];
    for (const status of ['kyc', 'nokyc', 'mixed', 'unknown'] as const)
      expect(values[`color-provenance-${status}`]).toBe(drawn[status]);
  });

  it('match the own-account kind colours handed to Flow', () => {
    const drawn = BLACK_BOX_KIND_COLORS[theme as keyof typeof BLACK_BOX_KIND_COLORS];
    for (const [kind, color] of Object.entries(drawn))
      expect(values[`color-box-${kind}`]).toBe(color);
  });

  it('match the neutrals drawn in Flow', () => {
    const drawn = theme === 'dark' ? DARK_COLORS : LIGHT_COLORS;
    expect(drawn.foreground).toBe(values['color-ink']);
    expect(drawn.muted).toBe(values['color-muted']);
    expect(drawn.faint).toBe(values['color-faint']);
  });

  it('keep a disabled primary action readable', () => {
    // button.primary:disabled draws faint text on the raised surface
    expect(contrast(values['color-faint'], values['color-raised'])).toBeGreaterThanOrEqual(4.5);
  });
});
