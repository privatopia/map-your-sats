// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { setPrivacyMode } from '../../../../../../../../../privacyMode';
import { GraphTooltipContent } from '../GraphTooltipContent';
import type { TooltipData } from '../types';

afterEach(() => {
  cleanup();
  setPrivacyMode(false);
});

it('hides an edge title composed before privacy mode was switched on', () => {
  const tooltip = {
    tooltipOpen: true,
    tooltipData: { txid: 'ab'.repeat(32), edgeTitle: 'noKYC: Alice' } as TooltipData,
    tooltipLeft: 0,
    tooltipTop: 0,
    showTooltip: () => {},
    hideTooltip: () => {},
    handleTouch: () => {},
  };
  render(<GraphTooltipContent tooltip={tooltip} scrollRef={{ current: null }} />);
  expect(screen.getByText('noKYC: Alice')).toBeTruthy();
  act(() => setPrivacyMode(true));
  expect(screen.queryByText(/Alice/)).toBeNull();
});
