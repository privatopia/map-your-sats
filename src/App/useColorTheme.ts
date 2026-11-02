import { useSyncExternalStore } from 'react';
import { currentColorTheme } from './colorTheme';

function subscribe(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

/** The applied light or dark theme; re-renders when it changes. */
export function useColorTheme() {
  return useSyncExternalStore(subscribe, currentColorTheme, () => 'light' as const);
}
