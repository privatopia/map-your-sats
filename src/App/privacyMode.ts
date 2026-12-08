import { useSyncExternalStore } from 'react';

/**
 * Privacy mode hides identifying values on screen so a screenshot can be shared. It is a browser
 * display preference only: exports, copies and saved workspaces keep the real values.
 */
const storageKey = 'map-your-sats.privacy-mode';

/** What privacy mode shows in place of a hidden value. */
export const PRIVATE_MASK = '•••';

function readPrivacyMode(): boolean {
  try {
    return globalThis.localStorage?.getItem(storageKey) === 'on';
  } catch {
    return false;
  }
}

function applyToDocument(on: boolean) {
  if (typeof document === 'undefined') return;
  if (on) document.documentElement.dataset.privacy = 'on';
  else delete document.documentElement.dataset.privacy;
}

let privacyMode = readPrivacyMode();
applyToDocument(privacyMode);
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getPrivacyMode = () => privacyMode;
export const usePrivacyMode = () => useSyncExternalStore(subscribe, getPrivacyMode, () => false);

export function setPrivacyMode(on: boolean) {
  if (on === privacyMode) return;
  privacyMode = on;
  applyToDocument(on);
  try {
    globalThis.localStorage?.setItem(storageKey, on ? 'on' : 'off');
  } catch {
    // The mode still applies for this page when storage is unavailable.
  }
  for (const listener of listeners) listener();
}

export const togglePrivacyMode = () => setPrivacyMode(!privacyMode);

/** Alt+Shift+P, matched by physical key so keyboard layouts and macOS Option characters agree. */
export function isPrivacyModeShortcut(
  event: Pick<KeyboardEvent, 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'code'>,
) {
  return (
    event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyP'
  );
}

/**
 * Returns a function that replaces a displayed value with the mask while privacy mode is on.
 * Use it for text that reaches the DOM outside the shared display components: SVG labels, tooltips,
 * `title`/`aria-label` attributes and composed sentences.
 */
export function usePrivate(): (text: string) => string {
  const on = usePrivacyMode();
  return on ? maskText : showText;
}
const maskText = (_text: string) => PRIVATE_MASK;
const showText = (text: string) => text;
