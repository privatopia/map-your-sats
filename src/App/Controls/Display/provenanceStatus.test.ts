import { describe, expect, it } from 'vitest';
import { COLOR_THEMES } from '../../colorTheme';
import {
  PROVENANCE_STATUS_COLORS,
  provenanceStatusColor,
  provenanceStatusCssColor,
} from './provenanceStatus';

describe('provenance status colours', () => {
  it.each(COLOR_THEMES)(
    'maps statuses to distinct %s colors with partial classes keeping their hue',
    (theme) => {
      const colors = (['kyc', 'nokyc', 'mixed', 'unknown'] as const).map((status) =>
        provenanceStatusColor(status, theme),
      );
      expect(new Set(colors).size).toBe(4);
      expect(provenanceStatusColor('kyc+unknown', theme)).toBe(provenanceStatusColor('kyc', theme));
      expect(provenanceStatusColor('nokyc+unknown', theme)).toBe(
        provenanceStatusColor('nokyc', theme),
      );
    },
  );

  it('differs between the light and dark themes', () => {
    expect(PROVENANCE_STATUS_COLORS.light.kyc).not.toBe(PROVENANCE_STATUS_COLORS.dark.kyc);
  });

  it('names the matching CSS token for styled elements', () => {
    expect(provenanceStatusCssColor('nokyc+unknown')).toBe('var(--color-provenance-nokyc)');
    expect(provenanceStatusCssColor('mixed')).toBe('var(--color-provenance-mixed)');
  });
});
