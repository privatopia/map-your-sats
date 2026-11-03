import { formatBitcoinAmount, formatSats } from '../../../../../Core/Formatting';

/** The unit Flow shows amounts in: edges, chips, open ends and lane balances. */
export type FlowAmountUnit = 'btc' | 'sats';

const UNIT_KEY = 'map-your-sats.flow-amount-unit';

/** BTC until the user picks sats in this browser; anything else stored reads as BTC. */
export function readFlowAmountUnit(): FlowAmountUnit {
  try {
    return globalThis.localStorage?.getItem(UNIT_KEY) === 'sats' ? 'sats' : 'btc';
  } catch {
    return 'btc';
  }
}

export function saveFlowAmountUnit(unit: FlowAmountUnit) {
  try {
    globalThis.localStorage?.setItem(UNIT_KEY, unit);
  } catch {
    // The choice then lasts only while Flow stays mounted.
  }
}

/** Amount text in the unit, with the app's thin-space grouping. */
export function flowAmountFormatter(unit: FlowAmountUnit): (sats: number) => string {
  return unit === 'sats' ? formatSats : formatBitcoinAmount;
}
