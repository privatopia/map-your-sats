// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyAccentTheme, readAccentTheme } from './accentTheme';
import { useTour } from './Help/useTour';

// The product was renamed to Map Your Sats. Preferences that browsers already hold keep their
// original chaingraph keys, so earlier choices still apply.
function stubStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  return values;
}

afterEach(() => vi.unstubAllGlobals());

describe('browser preferences saved before the rename', () => {
  it('reads and saves the accent theme under its original key', () => {
    const values = stubStorage({ 'chaingraph.accent-theme': 'green' });
    expect(readAccentTheme()).toBe('green');
    applyAccentTheme('purple');
    expect(values.get('chaingraph.accent-theme')).toBe('purple');
    expect([...values.keys()]).toEqual(['chaingraph.accent-theme']);
  });

  it('does not offer the tour again when the original seen key is present', () => {
    stubStorage({ 'chaingraph.tour.seen': '1' });
    const seen = renderHook(() =>
      useTour({ workspaceId: 'workspace', hasSelection: false, hasTransactions: false }),
    );
    expect(seen.result.current.step).toBeUndefined();
    seen.unmount();

    const values = stubStorage();
    const first = renderHook(() =>
      useTour({ workspaceId: 'workspace', hasSelection: false, hasTransactions: false }),
    );
    expect(first.result.current.step).toBeDefined();
    expect(values.get('chaingraph.tour.seen')).toBe('1');
  });
});
