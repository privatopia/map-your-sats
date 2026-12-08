import { PRIVATE_MASK, usePrivacyMode } from '../../../privacyMode';
import { btc, fiat, profitOrLoss } from './tradesView';

/** Names, notes and identifiers on screen; empty text stays empty so fallbacks still apply. */
interface PrivateText {
  (text: string): string;
  (text: string | undefined): string | undefined;
}

/** The display formatters of Buys & sells, masking amounts, prices and names in privacy mode. */
export interface TradesFormat {
  btc: typeof btc;
  fiat: typeof fiat;
  privateText: PrivateText;
  profitOrLoss: (value: number) => string;
}

const shown: TradesFormat = {
  btc,
  fiat,
  privateText: ((text: string | undefined) => text) as PrivateText,
  profitOrLoss: (value) => profitOrLoss(value),
};

const maskedFiat: typeof fiat = (value) => (value === undefined ? '' : PRIVATE_MASK);
const masked: TradesFormat = {
  btc: (sats) => (sats === undefined ? '' : PRIVATE_MASK),
  fiat: maskedFiat,
  privateText: ((text: string | undefined) => (text ? PRIVATE_MASK : text)) as PrivateText,
  profitOrLoss: (value) => profitOrLoss(value, maskedFiat),
};

/**
 * The formatters for the current privacy mode. Their identity changes with the mode, so a
 * component, and any memo that holds formatted text, renders again when the mode changes.
 */
export const useTradesFormat = (): TradesFormat => (usePrivacyMode() ? masked : shown);
