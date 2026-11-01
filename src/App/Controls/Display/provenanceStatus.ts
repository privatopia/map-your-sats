import type { ProvenanceStatus } from '../../../Core/Workspace/Provenance/provenance';
import type { ProvenanceClass } from '../../../Core/Workspace/Provenance/provenanceTags';
import { TAG_COLOR } from '../Metadata/tagColors';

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

/** Status colors reuse the tag presets so they read like tags on the canvas. A partially
 * classified coin keeps its class hue; the badge text names the unknown part. */
export function provenanceStatusColor(status: ProvenanceStatus): string {
  if (status === 'mixed') return TAG_COLOR.red;
  if (status === 'kyc' || status === 'kyc+unknown') return TAG_COLOR.blue;
  if (status === 'nokyc' || status === 'nokyc+unknown') return TAG_COLOR.lime;
  return TAG_COLOR.slate;
}

/** Colors for KYC / noKYC tags created from the Provenance view. */
export const PROVENANCE_CLASS_COLORS: Record<ProvenanceClass, string> = {
  kyc: TAG_COLOR.blue,
  noKyc: TAG_COLOR.lime,
};
