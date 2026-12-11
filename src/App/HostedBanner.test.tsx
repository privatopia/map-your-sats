// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { HOSTED_BANNER_STORAGE_KEY, HostedBanner } from './HostedBanner';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('shows the reworded banner once more to visitors who dismissed the old one', () => {
  localStorage.setItem('map-your-sats.hosted-banner-dismissed', '1');
  render(<HostedBanner />);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss privacy notice' }));
  expect(screen.queryByTestId('hosted-banner')).toBeNull();
  expect(localStorage.getItem(HOSTED_BANNER_STORAGE_KEY)).toBe('1');
  cleanup();
  render(<HostedBanner />);
  expect(screen.queryByTestId('hosted-banner')).toBeNull();
});
