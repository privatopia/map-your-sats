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
  mixed: 'Mixed',
  partial: 'Partly unknown',
  unknown: 'Unknown',
};

/** What each group means, for tooltips and accessible descriptions. */
export const PROVENANCE_GROUP_DESCRIPTIONS: Record<ProvenanceStatusGroup, string> = {
  kyc: 'Only from sources you marked KYC',
  nokyc: 'Only from sources you marked noKYC',
  mixed: 'KYC and noKYC coins combined',
  partial: 'KYC or noKYC coins combined with unclassified coins from outside your wallets',
  unknown: 'Only from sources you have not marked KYC or noKYC',
};

/** Status names in the app. Exported labels keep `PROVENANCE_STATUS_NAMES`. */
export const PROVENANCE_STATUS_LABELS: Record<ProvenanceStatus, string> = {
  kyc: 'KYC',
  nokyc: 'noKYC',
  mixed: 'Mixed',
  'kyc+unknown': 'KYC + outside coins',
  'nokyc+unknown': 'noKYC + outside coins',
  unknown: 'Unknown',
};

/** Shape drawn beside a status, so the class never depends on colour alone. */
export type ProvenanceMarkShape =
  'circle' | 'diamond' | 'half' | 'ring' | 'hollow-diamond' | 'square';

export function provenanceMarkShape(
  status: ProvenanceStatus | ProvenanceStatusGroup,
): ProvenanceMarkShape {
  switch (status) {
    case 'kyc':
      return 'circle';
    case 'nokyc':
      return 'diamond';
    case 'mixed':
      return 'half';
    case 'nokyc+unknown':
      return 'hollow-diamond';
    case 'unknown':
      return 'square';
    default:
      return 'ring';
  }
}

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

/** Colour of a group: the partial group mixes both classes, so it takes the unknown hue as the
 * Graph legend does. */
export function provenanceGroupCssColor(group: ProvenanceStatusGroup): string {
  return provenanceStatusCssColor(group === 'partial' ? 'unknown' : group);
}

/** Colors for KYC / noKYC tags created from the Provenance view. */
export const PROVENANCE_CLASS_COLORS: Record<ProvenanceClass, string> = {
  kyc: TAG_COLOR.blue,
  noKyc: TAG_COLOR.lime,
};
