export const BTC_CREDIT_KINDS = ['affiliate-credit', 'rebate-credit'] as const;
export const FIAT_MOVEMENT_KINDS = [
  'fiat-deposit',
  'fiat-withdrawal',
  'fiat-affiliate',
  'fiat-rebate',
] as const;
export const TRADE_KINDS = [
  'buy',
  'sell',
  'withdrawal',
  'deposit',
  'fee',
  ...BTC_CREDIT_KINDS,
  ...FIAT_MOVEMENT_KINDS,
] as const;
export type TradeKind = (typeof TRADE_KINDS)[number];
export function isBtcCredit(kind?: TradeKind): kind is (typeof BTC_CREDIT_KINDS)[number] {
  return kind === 'affiliate-credit' || kind === 'rebate-credit';
}
export function isFiatMovement(kind?: TradeKind): kind is (typeof FIAT_MOVEMENT_KINDS)[number] {
  return (
    kind === 'fiat-deposit' ||
    kind === 'fiat-withdrawal' ||
    kind === 'fiat-affiliate' ||
    kind === 'fiat-rebate'
  );
}
