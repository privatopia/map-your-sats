// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { describe, it, expect } from 'vitest';
import { txTypeOf } from '../tx-type';
import {
  makeTx,
  makeVin,
  makeVout,
  makeCoinbaseVin,
  makeOpReturnVout,
} from '../../../../test/tx-factory';

// Upstream also checks recorded mainnet transactions; those fixtures are not vendored.

describe('txTypeOf (graph node label)', () => {
  it('labels a coinbase of any shape as coinbase', () => {
    for (const n of [1, 2]) {
      expect(
        txTypeOf(
          makeTx({ vin: [makeCoinbaseVin()], vout: Array.from({ length: n }, () => makeVout()) }),
        ),
      ).toBe('coinbase');
    }
  });

  it('labels sweeps, consolidations and simple sends by shape', () => {
    expect(txTypeOf(makeTx({ vin: [makeVin()], vout: [makeVout()] }))).toBe('sweep');
    expect(txTypeOf(makeTx({ vin: [makeVin(), makeVin(), makeVin()], vout: [makeVout()] }))).toBe(
      'consolidation',
    );
    expect(txTypeOf(makeTx({ vin: [makeVin()], vout: [makeVout(), makeVout()] }))).toBe(
      'simpleSend',
    );
    expect(
      txTypeOf(makeTx({ vin: [makeVin(), makeVin()], vout: [makeVout(), makeVout()] })),
    ).toBeNull();
  });

  it('labels 1-in-3-out as batch (2 payments + change, or 3 payments)', () => {
    expect(txTypeOf(makeTx({ vin: [makeVin()], vout: [makeVout(), makeVout(), makeVout()] }))).toBe(
      'batch',
    );
  });

  it('counts spendable outputs only: 1 in, 1 out + OP_RETURN is a sweep', () => {
    expect(txTypeOf(makeTx({ vin: [makeVin()], vout: [makeOpReturnVout(), makeVout()] }))).toBe(
      'sweep',
    );
    expect(
      txTypeOf(makeTx({ vin: [makeVin()], vout: [makeOpReturnVout(), makeVout(), makeVout()] })),
    ).toBe('simpleSend');
  });
});
