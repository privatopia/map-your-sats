// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { HostedBanner } from '../HostedBanner';
import { setLocale } from '../i18n';
import { HelpMenu } from './HelpMenu';
import { AboutDialog } from './AboutDialog';
import { germanTour } from './germanTour';
import { WORKBENCH_TOUR } from './steps';

afterEach(() => {
  cleanup();
  setLocale('en');
});

it('changes open browser-only help and its menu without closing either', () => {
  render(
    <>
      <HostedBanner />
      <HelpMenu actions={[]} />
      <AboutDialog browserOnly initialTab="connection" onClose={vi.fn()} onReconnect={vi.fn()} />
    </>,
  );
  expect(screen.getByRole('heading', { name: 'Browser-only mode' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Help' }));
  act(() => setLocale('de'));
  expect(screen.getByRole('heading', { name: 'Browsermodus' })).toBeTruthy();
  expect(screen.getByRole('menu', { name: 'Hilfe' })).toBeTruthy();
  expect(screen.getAllByRole('link', { name: 'Projektseite' }).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: 'Anleitung' }));
  expect(screen.getByText('Eine Untersuchung beginnen')).toBeTruthy();
  act(() => setLocale('en'));
  expect(screen.getByText('Build an investigation')).toBeTruthy();
});

it('supplies German instructions for every built-in tour step and its empty-state hints', () => {
  for (const step of WORKBENCH_TOUR) {
    const translated = germanTour[step.id];
    expect(translated?.title).toBeTruthy();
    expect(translated?.text).toBeTruthy();
    expect(translated?.tip).toBeTruthy();
    if (step.missingTargetText) expect(translated?.missingTargetText).toBeTruthy();
  }
});
