const LEGEND_KEY = 'map-your-sats.flow-legend-open';

/** On a narrow screen the open legend would cover the board and its instructions. */
function narrowScreen(): boolean {
  try {
    return !!globalThis.matchMedia?.('(max-width: 639px)').matches;
  } catch {
    return false;
  }
}

/**
 * Whether Flow's legend starts open: the user's last choice in this browser, otherwise open
 * except on a narrow screen.
 */
export function readLegendOpen(): boolean {
  let stored: string | null | undefined;
  try {
    stored = globalThis.localStorage?.getItem(LEGEND_KEY);
  } catch {
    stored = undefined;
  }
  if (stored === '0' || stored === '1') return stored === '1';
  return !narrowScreen();
}

export function saveLegendOpen(open: boolean) {
  try {
    globalThis.localStorage?.setItem(LEGEND_KEY, open ? '1' : '0');
  } catch {
    // The choice then lasts only while the legend stays mounted.
  }
}
