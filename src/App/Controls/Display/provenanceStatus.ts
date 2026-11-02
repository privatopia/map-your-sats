import type { ProvenanceStatus } from '../../../Core/Workspace/Provenance/provenance';
import type { ProvenanceClass } from '../../../Core/Workspace/Provenance/provenanceTags';
import { TAG_COLOR } from '../Metadata/tagColors';
import { currentColorTheme, type ColorTheme } from '../../colorTheme';

/** The five groups users filter and total coins by. `partial` is KYC or noKYC plus unknown. */
export type ProvenanceStatusGroup = 'kyc' | 'nokyc' | 'mixed' | 'partial' | 'unknown';
export const PROVENANCE_STATUS_GROUPS: readonly ProvenanceStatusGroup[] = [
  'kyc',
  'nokyc',
  'mixed',
  'partial',
  'unknown',
];
export const PROVENANCE_GROUP_NAMES: Record<ProvenanceStatusGroup, string> = {
  kyc: 'KYC',
  nokyc: 'noKYC',
  mixed: 'MIXED',
  partial: '+unknown',
  unknown: 'UNKNOWN',
};

export function provenanceStatusGroup(status: ProvenanceStatus): ProvenanceStatusGroup {
  return status === 'kyc+unknown' || status === 'nokyc+unknown' ? 'partial' : status;
}

type StatusColorKey = 'kyc' | 'nokyc' | 'mixed' | 'unknown';

/** Per-theme status colours, mirrored by the --color-provenance-* tokens in tokens.css. Each is
 * at least 4.5:1 on its theme's surfaces and stays distinguishable under protanopia, deuteranopia
 * and tritanopia (blue / amber / crimson / slate). */
export const PROVENANCE_STATUS_COLORS: Record<ColorTheme, Record<StatusColorKey, string>> = {
  light: { kyc: '#1a56a8', nokyc: '#875900', mixed: '#9f1239', unknown: '#56697e' },
  dark: { kyc: '#5cb8ff', nokyc: '#f5c542', mixed: '#ff8a94', unknown: '#a9bbd0' },
};

function statusColorKey(status: ProvenanceStatus): StatusColorKey {
  if (status === 'mixed') return 'mixed';
  if (status === 'kyc' || status === 'kyc+unknown') return 'kyc';
  if (status === 'nokyc' || status === 'nokyc+unknown') return 'nokyc';
  return 'unknown';
}

/** Status colour for drawing in the given theme. A partially classified coin keeps its class
 * hue; the badge text names the unknown part. */
export function provenanceStatusColor(
  status: ProvenanceStatus,
  theme: ColorTheme = currentColorTheme(),
): string {
  return PROVENANCE_STATUS_COLORS[theme][statusColorKey(status)];
}

/** The same colour as a CSS custom property, so styled elements follow theme changes. */
export function provenanceStatusCssColor(status: ProvenanceStatus): string {
  return `var(--color-provenance-${statusColorKey(status)})`;
}

/** Colors for KYC / noKYC tags created from the Provenance view. */
export const PROVENANCE_CLASS_COLORS: Record<ProvenanceClass, string> = {
  kyc: TAG_COLOR.blue,
  noKyc: TAG_COLOR.lime,
};
