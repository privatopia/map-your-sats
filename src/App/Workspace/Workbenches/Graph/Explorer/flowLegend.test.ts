// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readLegendOpen, saveLegendOpen } from './flowLegend';

function screenWidth(narrow: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: narrow && query === '(max-width: 639px)', media: query })),
  );
}

describe('Flow legend default', () => {
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('starts open on a wide screen without a stored choice', () => {
    screenWidth(false);
    expect(readLegendOpen()).toBe(true);
  });

  it('starts closed on a narrow screen without a stored choice', () => {
    screenWidth(true);
    expect(readLegendOpen()).toBe(false);
  });

  it('keeps the user’s choice on any screen', () => {
    screenWidth(true);
    saveLegendOpen(true);
    expect(readLegendOpen()).toBe(true);
    screenWidth(false);
    saveLegendOpen(false);
    expect(readLegendOpen()).toBe(false);
  });
});
