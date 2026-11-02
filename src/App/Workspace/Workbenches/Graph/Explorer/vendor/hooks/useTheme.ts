// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Replaces upstream's theme store. The app sets data-theme (light or dark) and data-accent-theme
// on <html>; the SVG reads both at render time, so components that call useTheme re-render when
// either changes.
import { useSyncExternalStore } from 'react';
import { paletteTheme } from '../lib/palette';

function subscribe(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-accent-theme', 'data-theme'],
  });
  return () => observer.disconnect();
}

const readAccentTheme = () =>
  typeof document === 'undefined' ? '' : (document.documentElement.dataset.accentTheme ?? '');

let cachedAccent: { key: string; color: string } | null = null;

/** Current app accent (--color-accent), or the fallback outside a styled document. */
export function readAccentColor(fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback;
  const key = `${paletteTheme()}:${readAccentTheme()}`;
  if (cachedAccent?.key !== key) {
    const value = getComputedStyle(document.documentElement).getPropertyValue('--color-accent');
    cachedAccent = { key, color: value.trim() };
  }
  return cachedAccent.color || fallback;
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, paletteTheme, () => 'light' as const);
  const accentTheme = useSyncExternalStore(subscribe, readAccentTheme, () => '');
  return { theme, accentTheme };
}
