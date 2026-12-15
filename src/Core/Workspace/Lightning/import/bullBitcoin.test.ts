// Synthetic rows; the layout follows the Bull Bitcoin wallet's source code (see VENDOR.md), not a
// real export.
import { describe, expect, it } from 'vitest';
import { lightningSteps } from '../ledger';
import type { LightningEntry } from '../lightningRecords';
import { bullBitcoinImporter } from './bullBitcoin';
import { detectLightningImporter } from './registry';
import { BULL_BITCOIN_SAMPLE } from './walletSamples.fixture';

const H1 = '02d449a31fbb267c8f352e9968a79e3e5fc95c1bbeaa502fd6454ebde5a4bedc';
const HEADER = BULL_BITCOIN_SAMPLE.split('\n')[0];
const LOCKUP = '2222222222222222222222222222222222222222222222222222222222222220';

describe('Bull Bitcoin wallet CSV', () => {
  it('is detected by its columns', () => {
    expect(detectLightningImporter(BULL_BITCOIN_SAMPLE)).toBe(bullBitcoinImporter);
  });

  it('books a Lightning send as the lockup in and the payment out, hash from the preimage', () => {
    const result = bullBitcoinImporter.parse(BULL_BITCOIN_SAMPLE);
    expect(result.entries).toEqual([
      {
        id: 'bull:fakeSwap01:lockup',
        time: '2026-05-03T10:14:40.000Z',
        msat: 21_180_000,
        feeMsat: 0,
        kind: 'swap-in',
        txid: LOCKUP,
        source: 'bull-bitcoin-csv',
      },
      {
        id: 'bull:fakeSwap01:payment',
        time: '2026-05-03T10:14:40.000Z',
        msat: -21_000_000,
        feeMsat: 180_000,
        kind: 'payment',
        paymentHash: H1,
        source: 'bull-bitcoin-csv',
      },
    ]);
    expect(result.rows).toEqual([2, 2]);
    // The Liquid row is the wallet's own transaction.
    expect(result.problems).toEqual([{ row: 3, reason: expect.any(String), ignored: true }]);
    expect(JSON.stringify(result)).not.toContain('1'.repeat(64));
  });

  it('books a Lightning receipt without hash, then the claim out; both sides cancel out', () => {
    const claim = 'ab'.repeat(32);
    const text = [
      HEADER,
      `2026-05-04T10:00:00Z,lightning_receive,incoming,9900,0.00009900,0,completed,${claim},lightning,,fakeSwap02,${'55'.repeat(32)},100,,,,`,
      `2026-05-04T11:00:00Z,lightning_send,outgoing,5000,0.00005000,0,failed,,lightning,,fakeSwap03,,50,,,,`,
      `2026-05-04T12:00:00Z,lightning_send,outgoing,5000,0.00005000,0,pending,,lightning,,fakeSwap04,,50,,,,`,
      `2026-05-04T13:00:00Z,lightning_send,incoming,5000,0.00005000,0,completed,,lightning,,fakeSwap05,,50,,,,`,
      `2026-05-04T14:00:00Z,lightning_send,outgoing,5000,0.00005000,0,completed,,lightning,,fakeSwap06,xyz,50,,,,`,
      `2026-05-04T15:00:00Z,lightning_send,outgoing,50,0.00000050,0,completed,,lightning,,fakeSwap07,,50,,,,`,
    ].join('\n');
    const result = bullBitcoinImporter.parse(text);
    expect(
      result.entries.map((e) => [e.id, e.kind, e.msat, e.feeMsat, e.paymentHash, e.txid]),
    ).toEqual([
      ['bull:fakeSwap02:payment', 'receipt', 10_000_000, 100_000, undefined, undefined],
      ['bull:fakeSwap02:swap', 'swap-out', -9_900_000, 0, undefined, claim],
    ]);
    expect(result.entries.reduce((sum, e) => sum + e.msat - e.feeMsat, 0)).toBe(0);
    expect(result.problems.map((p) => [p.row, !!p.ignored])).toEqual([
      [3, true],
      [4, true],
      [5, false],
      [6, false],
      [7, false],
    ]);
  });

  it('orders the funding leg first, so an empty account never looks overdrawn', () => {
    const text = [
      HEADER,
      `2026-05-04T10:00:00Z,lightning_receive,incoming,9900,0.00009900,0,completed,${'ab'.repeat(32)},lightning,,fakeSwap08,${'55'.repeat(32)},100,,,,`,
      `2026-05-04T11:00:00Z,lightning_send,outgoing,5000,0.00005000,0,completed,${'cd'.repeat(32)},lightning,,fakeSwap09,,50,,,,`,
    ].join('\n');
    const entries = bullBitcoinImporter.parse(text).entries as LightningEntry[];
    expect(entries).toHaveLength(4);
    let balance = 0;
    for (const step of lightningSteps(entries)) {
      balance += step.sats;
      expect(balance).toBeGreaterThanOrEqual(0);
    }
    expect(balance).toBe(0);
  });
});
