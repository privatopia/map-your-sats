import { describe, expect, it } from 'vitest';
import { liquidTransactionSchema, observedLiquidAmount } from './liquidTransaction';

const ASSET = 'ab'.repeat(32);
const valid = {
  txid: 'a'.repeat(64),
  vin: [{ txid: 'b'.repeat(64), vout: 0, pegin: { txid: 'c'.repeat(64), vout: 2 } }],
  vout: [
    { n: 0, kind: 'unblinded', scriptPubKey: '0014' + '11'.repeat(20), asset: ASSET, amount: 5 },
    { n: 1, kind: 'blinded', scriptPubKey: '0014' + '22'.repeat(20) },
    { n: 2, kind: 'explicit', scriptPubKey: '6a', asset: ASSET },
    { n: 3, kind: 'fee', asset: ASSET, amount: 30 },
  ],
  status: { kind: 'confirmed', blockHeight: 10 },
};

describe('Liquid transaction observation', () => {
  it('accepts own unblinded, foreign blinded, explicit and fee outputs', () => {
    expect(liquidTransactionSchema.parse(valid)).toEqual(valid);
  });

  it('drops anything beyond the observation, such as raw hex or proofs', () => {
    const parsed = liquidTransactionSchema.parse({
      ...valid,
      hex: '00',
      vout: valid.vout.map((output) => ({ ...output, rangeproof: 'ff', blinder: '01' })),
    });
    expect(parsed).toEqual(valid);
  });

  it.each([
    ['a blinded output with an amount', { n: 1, kind: 'blinded', scriptPubKey: '00', amount: 0 }],
    ['a blinded output with an asset', { n: 1, kind: 'blinded', scriptPubKey: '00', asset: ASSET }],
    [
      'an unblinded output without asset',
      { n: 1, kind: 'unblinded', scriptPubKey: '00', amount: 1 },
    ],
    ['a fee without amount', { n: 1, kind: 'fee', asset: ASSET }],
    ['a fee with a script', { n: 1, kind: 'fee', asset: ASSET, amount: 1, scriptPubKey: '00' }],
    [
      'a negative amount',
      { n: 1, kind: 'unblinded', scriptPubKey: '00', asset: ASSET, amount: -1 },
    ],
    [
      'an unsafe amount',
      { n: 1, kind: 'unblinded', scriptPubKey: '00', asset: ASSET, amount: 2 ** 53 },
    ],
  ])('rejects %s', (_name, output) => {
    expect(() =>
      liquidTransactionSchema.parse({ ...valid, vout: [valid.vout[0], output] }),
    ).toThrow();
  });

  it('keeps exact amounts and leaves amounts a number cannot hold unknown', () => {
    expect(observedLiquidAmount(2_100_000_000_000_000n)).toBe(2_100_000_000_000_000);
    expect(observedLiquidAmount(BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toBeUndefined();
    expect(observedLiquidAmount(-1n)).toBeUndefined();
  });
});
