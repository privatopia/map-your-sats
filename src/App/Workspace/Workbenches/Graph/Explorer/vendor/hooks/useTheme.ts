// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Replaces upstream's light/dark theme store. Chaingraph has one dark palette and an accent picked
// with data-accent-theme on <html>; the SVG reads the accent at render time, so components that
// call useTheme re-render when it changes (the same observation GraphView makes).
import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-accent-theme'],
  });
  return () => observer.disconnect();
}

const readAccentTheme = () =>
  typeof document === 'undefined' ? '' : (document.documentElement.dataset.accentTheme ?? '');

let cachedAccent: { theme: string; color: string } | null = null;

/** Current chaingraph accent (--color-accent), or the fallback outside a styled document. */
export function readAccentColor(fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback;
  const theme = readAccentTheme();
  if (cachedAccent?.theme !== theme) {
    const value = getComputedStyle(document.documentElement).getPropertyValue('--color-accent');
    cachedAccent = { theme, color: value.trim() };
  }
  return cachedAccent.color || fallback;
}

export function useTheme() {
  const accentTheme = useSyncExternalStore(subscribe, readAccentTheme, () => '');
  return { theme: 'dark' as const, accentTheme };
}
