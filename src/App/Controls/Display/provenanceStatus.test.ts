import { describe, expect, it } from 'vitest';
import { provenanceStatusColor } from './provenanceStatus';

describe('provenance status colours', () => {
  it('maps statuses to distinct colors with partial classes keeping their hue', () => {
    const colors = (['kyc', 'nokyc', 'mixed', 'unknown'] as const).map(provenanceStatusColor);
    expect(new Set(colors).size).toBe(4);
    expect(provenanceStatusColor('kyc+unknown')).toBe(provenanceStatusColor('kyc'));
    expect(provenanceStatusColor('nokyc+unknown')).toBe(provenanceStatusColor('nokyc'));
  });
});
