// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
/**
 * OXT-style visual encoding for Bitcoin script types.
 *
 * Edge color encodes script type, dash pattern encodes script-hash wrapping,
 * and thickness encodes relative BTC amount (logarithmic scale).
 */

import { getSurfaceColors } from '../shared/svgConstants';
import { HUES, paletteTheme } from '../../../lib/palette';

// ─── Script type colors ─────────────────────────────────────────

/** Edge color by scriptpubkey_type (OXT conventions), as drawn on dark surfaces. */
const DARK_SCRIPT_TYPE_COLORS = {
  // Legacy
  p2pk: HUES.brandGreen, // green
  p2pkh: HUES.brandGreen, // green

  // Native SegWit
  v0_p2wpkh: HUES.blue400, // light blue
  v0_p2wsh: HUES.cyan500, // teal

  // Taproot
  v1_p2tr: HUES.violet400, // purple

  // Wrapped (P2SH)
  p2sh: HUES.orange500, // orange
  'p2sh-p2wpkh': HUES.orange500, // orange
  'p2sh-p2wsh': HUES.orange500, // orange

  // Multisig
  multisig: HUES.orange500, // orange

  // Special
  op_return: HUES.stone500, // warm gray (data-only, not a payment)
  nonstandard: HUES.pink500, // pink
  unknown: HUES.gray500, // gray
} satisfies Record<string, string>;

type ScriptTypeKey = keyof typeof DARK_SCRIPT_TYPE_COLORS;

/** The same hues, darkened to at least 3:1 on the light theme's white node surface. */
const LIGHT_SCRIPT_TYPE_COLORS: Record<ScriptTypeKey, string> = {
  p2pk: HUES.green600,
  p2pkh: HUES.green600,
  v0_p2wpkh: HUES.blue600,
  v0_p2wsh: '#0e7490',
  v1_p2tr: '#6d28d9',
  p2sh: HUES.orange600,
  'p2sh-p2wpkh': HUES.orange600,
  'p2sh-p2wsh': HUES.orange600,
  multisig: HUES.orange600,
  op_return: HUES.stone500,
  nonstandard: '#be185d',
  unknown: HUES.gray500,
};

/** Script type colors for the applied theme, resolved when read. */
export const SCRIPT_TYPE_COLORS = Object.defineProperties(
  {} as Readonly<Record<ScriptTypeKey, string>>,
  Object.fromEntries(
    (Object.keys(DARK_SCRIPT_TYPE_COLORS) as ScriptTypeKey[]).map((key) => [
      key,
      {
        enumerable: true,
        get: () =>
          (paletteTheme() === 'dark' ? DARK_SCRIPT_TYPE_COLORS : LIGHT_SCRIPT_TYPE_COLORS)[key],
      },
    ]),
  ),
);

export function getScriptTypeColor(scriptType: string): string {
  const byType: Partial<Record<string, string>> = SCRIPT_TYPE_COLORS;
  return byType[scriptType] ?? SCRIPT_TYPE_COLORS.unknown;
}

// ─── Script dash patterns ───────────────────────────────────────

/** Dash array by script type (encodes script-hash wrapping). */
export function getScriptTypeDash(scriptType: string): string | undefined {
  if (scriptType === 'p2sh' || scriptType === 'p2sh-p2wpkh' || scriptType === 'p2sh-p2wsh') {
    return '8 4'; // 1-gap dashed (P2SH wrapping)
  }
  if (scriptType === 'v0_p2wsh') {
    return '8 4 4 4'; // 2-gap dash (witness script hash)
  }
  // P2PKH, P2WPKH, P2TR, P2PK: solid (no wrapping)
  return undefined;
}

// ─── Edge thickness ─────────────────────────────────────────────

const MIN_THICKNESS = 1.5;
const MAX_THICKNESS = 8;

/** Calculate edge thickness on a logarithmic scale relative to the max value. */
export function getEdgeThickness(sats: number, maxSats: number): number {
  if (sats <= 0 || maxSats <= 0) return MIN_THICKNESS;
  const normalized = Math.log2(1 + sats) / Math.log2(1 + maxSats);
  return MIN_THICKNESS + normalized * (MAX_THICKNESS - MIN_THICKNESS);
}

// ─── Fingerprint mode node encoding ─────────────────────────────

/** Node border radius by version (encodes tx version). */
export function getLockTimeRx(version: number): number {
  return version >= 2 ? 8 : 0; // rounded = v2, angular = v1
}

/** Node fill color by locktime (fingerprint mode). Theme-aware.
 *  Light = locktime 0 (stands out), dark = locktime != 0 (common/subdued). */
export function getVersionFill(locktime: number): string {
  const s = getSurfaceColors();
  return locktime === 0 ? s.cardBorder : s.surfaceInset;
}

// ─── Script type legend data ────────────────────────────────────

const LEGEND_TYPES: Array<{ type: ScriptTypeKey; label: string; dash?: string }> = [
  { type: 'p2pkh', label: 'P2PKH' },
  { type: 'v0_p2wpkh', label: 'P2WPKH' },
  { type: 'v1_p2tr', label: 'P2TR' },
  { type: 'p2sh', label: 'P2SH', dash: '8 4' },
  { type: 'v0_p2wsh', label: 'P2WSH', dash: '8 4 4 4' },
  { type: 'op_return', label: 'OP_RETURN' },
];

/** Legend rows; each color resolves for the applied theme when read. */
export const SCRIPT_TYPE_LEGEND: ReadonlyArray<{
  type: string;
  label: string;
  readonly color: string;
  dash?: string;
}> = LEGEND_TYPES.map((entry) => ({
  ...entry,
  get color() {
    return SCRIPT_TYPE_COLORS[entry.type];
  },
}));
