// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PrivacyModeButton } from './Controls/PrivacyModeButton';
import { Private } from './Controls/Display/Private';
import { maskIdentifyingText } from './Controls/Display/usePrivateText';
import { getPrivacyMode, PRIVATE_MASK, setPrivacyMode } from './privacyMode';

const STORAGE_KEY = 'map-your-sats.privacy-mode';

afterEach(() => {
  cleanup();
  setPrivacyMode(false);
  localStorage.clear();
});

it('toggles from the button and the shortcut, remembers the choice and marks the document', () => {
  render(
    <>
      <PrivacyModeButton />
      <Private>Cold storage</Private>
    </>,
  );
  const button = screen.getByRole('button', { name: 'Privacy mode' });
  expect(button.getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByText('Cold storage')).toBeTruthy();

  fireEvent.click(button);
  expect(getPrivacyMode()).toBe(true);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(document.documentElement.dataset.privacy).toBe('on');
  expect(localStorage.getItem(STORAGE_KEY)).toBe('on');
  expect(screen.queryByText('Cold storage')).toBeNull();

  fireEvent.keyDown(window, { code: 'KeyP', altKey: true, shiftKey: true });
  expect(getPrivacyMode()).toBe(false);
  expect(button.getAttribute('aria-pressed')).toBe('false');
  expect(document.documentElement.dataset.privacy).toBeUndefined();
  expect(localStorage.getItem(STORAGE_KEY)).toBe('off');
  expect(screen.getByText('Cold storage')).toBeTruthy();

  // Holding the shortcut toggles once; its key repeats leave the mode unchanged.
  fireEvent.keyDown(window, { code: 'KeyP', altKey: true, shiftKey: true });
  fireEvent.keyDown(window, { code: 'KeyP', altKey: true, shiftKey: true, repeat: true });
  fireEvent.keyDown(window, { code: 'KeyP', altKey: true, shiftKey: true, repeat: true });
  expect(getPrivacyMode()).toBe(true);
  fireEvent.keyDown(window, { code: 'KeyP', altKey: true, shiftKey: true });
  expect(getPrivacyMode()).toBe(false);

  // Other modifier combinations leave the mode unchanged.
  fireEvent.keyDown(window, { code: 'KeyP', altKey: true, shiftKey: true, ctrlKey: true });
  fireEvent.keyDown(window, { code: 'KeyP', shiftKey: true });
  expect(getPrivacyMode()).toBe(false);
});

it('masks identifiers, amounts and given names inside assembled text', () => {
  const txid = 'ab'.repeat(32);
  const address = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
  const masked = maskIdentifyingText(
    `Sent 0.25000000 BTC and 1 200 sats at 2.00 sat/vB from Cold storage to ${address} in ${txid}:1 (abababab...abababab) · €3,000.00`,
    ['Cold storage'],
  );
  for (const hidden of [txid, address, 'abababab', 'Cold storage', 'BTC', 'sats', '3,000'])
    expect(masked).not.toContain(hidden);
  expect(masked).toContain(PRIVATE_MASK);
  expect(masked).toContain('2.00 sat/vB');
  expect(masked.startsWith('Sent ')).toBe(true);
});

it('masks a whole amount even when a workspace name equals its unit', () => {
  const masked = maskIdentifyingText('Received 0.5 BTC from BTC on 2025-03-14 in 3 transactions', [
    'BTC',
  ]);
  expect(masked).not.toContain('0.5');
  expect(masked).not.toContain('BTC');
  // Dates and plain counts identify nothing and stay readable.
  expect(masked).toContain('2025-03-14');
  expect(masked).toContain('3 transactions');
});

it('masks an output descriptor with its key origin and checksum as one value', () => {
  const xpub = `xpub${'6'.repeat(107)}`;
  const masked = maskIdentifyingText(
    `Imported wpkh([d34db33f/84'/0'/0']${xpub}/0/*)#qwer1234 for Savings`,
  );
  expect(masked).toBe(`Imported ${PRIVATE_MASK} for Savings`);
});

it('masks a shortened outpoint including its output index', () => {
  const masked = maskIdentifyingText(`Output abababab...cdcdcdcd:3: Unspent at this check.`);
  expect(masked).toBe(`Output ${PRIVATE_MASK}: Unspent at this check.`);
});
