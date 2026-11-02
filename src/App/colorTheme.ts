export const COLOR_THEMES = ['light', 'dark'] as const;

export type ColorTheme = (typeof COLOR_THEMES)[number];

const STORAGE_KEY = 'map-your-sats.color-theme';

function isColorTheme(value: string | null | undefined): value is ColorTheme {
  return COLOR_THEMES.some((theme) => theme === value);
}

/** The saved choice, or the light Privatopia theme. */
export function readColorTheme(): ColorTheme {
  try {
    const stored = globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
    return isColorTheme(stored) ? stored : 'light';
  } catch {
    return 'light';
  }
}

/** The theme applied to the document right now, for colours drawn outside CSS. */
export function currentColorTheme(): ColorTheme {
  if (typeof document === 'undefined') return 'light';
  const applied = document.documentElement.dataset.theme;
  return isColorTheme(applied) ? applied : 'light';
}

export function applyColorTheme(theme: ColorTheme, persist = true) {
  document.documentElement.dataset.theme = theme;
  if (!persist) return;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, theme);
  } catch {
    // The active theme still applies when storage is unavailable.
  }
}
