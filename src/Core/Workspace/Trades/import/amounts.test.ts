import { describe, expect, it } from 'vitest';
import { currencyInAmount, parseCents, parseSats, plainDecimal, satsTimesPrice } from './amounts';

describe('amounts', () => {
  it('converts bitcoin amounts to integer sats without float error', () => {
    expect(parseSats('0.00297BTC')).toBe(297_000);
    expect(parseSats('-0.0005')).toBe(-50_000);
    expect(parseSats('0.1')! + parseSats('0.2')!).toBe(30_000_000);
    expect(parseSats('0.123456789')).toBe(12_345_679);
    expect(parseSats('')).toBeUndefined();
    expect(() => parseSats('21000001')).toThrow();
  });

  it('reads localized fiat amounts as cents', () => {
    expect(parseCents('$1,252.41')).toBe(125_241);
    expect(parseCents('-$0.41')).toBe(-41);
    expect(parseCents('44 500,00$', 'auto')).toBe(4_450_000);
    expect(parseCents('1.234,56 €', 'auto')).toBe(123_456);
    expect(parseCents('12,345', 'auto')).toBe(1_234_500);
    expect(parseCents('0,99', 'auto')).toBe(99);
    expect(parseCents('1,5', ',')).toBe(150);
    expect(plainDecimal('(12.50)')).toBe('-12.50');
  });

  it('finds the currency of an amount and prices sats exactly', () => {
    expect(currencyInAmount('0,00 PLN')).toBe('PLN');
    expect(currencyInAmount('4,99$')).toBe('USD');
    expect(satsTimesPrice(70_000, 7_142_857)).toBe(5_000);
  });
});
