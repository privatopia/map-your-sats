import { describe, expect, it } from 'vitest';
import type { LiquidTransaction, LiquidTxOutput } from '../ChainData/liquidTransaction';
import { classifyLiquidAsset, EURX_ASSET_ID, LBTC_ASSET_ID, USDT_ASSET_ID } from './assets';
import { detectLiquidSwap } from './swaps';

const LBTC = LBTC_ASSET_ID.liquid;
const OWN = '0014' + '11'.repeat(20);
const OWN_CHANGE = '0014' + '22'.repeat(20);
const FOREIGN = '0014' + 'ff'.repeat(20);
const OTHER_ASSET = 'ab'.repeat(32);
const isOwn = (script: string) => script === OWN || script === OWN_CHANGE;

const previous: Record<string, LiquidTxOutput> = {
  [`${'1'.repeat(64)}:0`]: {
    n: 0,
    kind: 'unblinded',
    scriptPubKey: OWN,
    asset: LBTC,
    amount: 100_000,
  },
  [`${'2'.repeat(64)}:0`]: {
    n: 0,
    kind: 'unblinded',
    scriptPubKey: OWN,
    asset: EURX_ASSET_ID,
    amount: 9_000_000_000,
  },
  [`${'3'.repeat(64)}:1`]: { n: 1, kind: 'blinded', scriptPubKey: FOREIGN },
  [`${'4'.repeat(64)}:0`]: { n: 0, kind: 'blinded', scriptPubKey: OWN },
};
const lookup = (txid: string, vout: number) => previous[`${txid}:${vout}`];

const transaction = (vin: [string, number][], vout: LiquidTxOutput[]): LiquidTransaction => ({
  txid: 'a'.repeat(64),
  vin: vin.map(([txid, n]) => ({ txid, vout: n })),
  vout: vout.map((output, n) => ({ ...output, n })),
});
const fee: LiquidTxOutput = { n: 0, kind: 'fee', asset: LBTC, amount: 30 };

describe('Liquid assets', () => {
  it('matches known assets by ID only, per network', () => {
    expect(classifyLiquidAsset('liquid', LBTC)).toMatchObject({
      kind: 'known',
      asset: { ticker: 'L-BTC', role: 'bitcoin' },
    });
    expect(classifyLiquidAsset('liquid', USDT_ASSET_ID.toUpperCase())).toMatchObject({
      kind: 'known',
      asset: { ticker: 'USDt', role: 'fiat-stable', precision: 8 },
    });
    expect(classifyLiquidAsset('liquid', OTHER_ASSET)).toEqual({ kind: 'other', id: OTHER_ASSET });
    expect(classifyLiquidAsset('liquidtestnet', LBTC)).toEqual({ kind: 'other', id: LBTC });
  });
});

describe('Liquid swap rule', () => {
  it('finds a swap of L-BTC into EURx with both net amounts, fee included on the sent side', () => {
    const swap = detectLiquidSwap(
      'liquid',
      transaction(
        [
          ['1'.repeat(64), 0],
          ['3'.repeat(64), 1],
        ],
        [
          { n: 0, kind: 'unblinded', scriptPubKey: OWN_CHANGE, asset: LBTC, amount: 39_970 },
          {
            n: 0,
            kind: 'unblinded',
            scriptPubKey: OWN,
            asset: EURX_ASSET_ID,
            amount: 5_500_000_000,
          },
          { n: 0, kind: 'blinded', scriptPubKey: FOREIGN },
          fee,
        ],
      ),
      isOwn,
      lookup,
    );
    expect(swap).toMatchObject({
      direction: 'from-bitcoin',
      sent: { asset: { ticker: 'L-BTC' }, amount: 60_030 },
      received: { asset: { ticker: 'EURx' }, amount: 5_500_000_000 },
      fee: { amount: 30 },
    });
  });

  it('finds an atomic swap whose counterparty inputs come from transactions not loaded', () => {
    // The market maker's USDt input spends a transaction outside the wallet's histories.
    const swap = detectLiquidSwap(
      'liquid',
      transaction(
        [
          ['1'.repeat(64), 0],
          ['6'.repeat(64), 2],
        ],
        [
          { n: 0, kind: 'unblinded', scriptPubKey: OWN, asset: USDT_ASSET_ID, amount: 6_000_000 },
          { n: 0, kind: 'unblinded', scriptPubKey: OWN_CHANGE, asset: LBTC, amount: 39_970 },
          { n: 0, kind: 'blinded', scriptPubKey: FOREIGN },
          { n: 0, kind: 'blinded', scriptPubKey: FOREIGN },
          fee,
        ],
      ),
      isOwn,
      lookup,
    );
    expect(lookup('6'.repeat(64), 2)).toBeUndefined();
    expect(swap).toMatchObject({
      direction: 'from-bitcoin',
      sent: { asset: { ticker: 'L-BTC' }, amount: 60_030 },
      received: { asset: { ticker: 'USDt' }, amount: 6_000_000 },
      fee: { amount: 30 },
    });
  });

  it('finds the reverse swap into L-BTC', () => {
    const swap = detectLiquidSwap(
      'liquid',
      transaction(
        [['2'.repeat(64), 0]],
        [
          { n: 0, kind: 'unblinded', scriptPubKey: OWN, asset: LBTC, amount: 80_000 },
          { n: 0, kind: 'blinded', scriptPubKey: FOREIGN },
          fee,
        ],
      ),
      isOwn,
      lookup,
    );
    expect(swap).toMatchObject({ direction: 'to-bitcoin', sent: { amount: 9_000_000_000 } });
  });

  it('sees no swap in a plain payment, a receipt or with unknown own values', () => {
    const payment = transaction(
      [['1'.repeat(64), 0]],
      [
        { n: 0, kind: 'unblinded', scriptPubKey: OWN_CHANGE, asset: LBTC, amount: 50_000 },
        { n: 0, kind: 'blinded', scriptPubKey: FOREIGN },
        fee,
      ],
    );
    expect(detectLiquidSwap('liquid', payment, isOwn, lookup)).toBeUndefined();
    const receipt = transaction(
      [['3'.repeat(64), 1]],
      [{ n: 0, kind: 'unblinded', scriptPubKey: OWN, asset: EURX_ASSET_ID, amount: 1 }, fee],
    );
    expect(detectLiquidSwap('liquid', receipt, isOwn, lookup)).toBeUndefined();
    // An own output that could not be unblinded: undecided, not a swap of zero.
    const unopened = transaction(
      [['1'.repeat(64), 0]],
      [
        { n: 0, kind: 'blinded', scriptPubKey: OWN },
        { n: 0, kind: 'unblinded', scriptPubKey: OWN, asset: EURX_ASSET_ID, amount: 1 },
        fee,
      ],
    );
    expect(detectLiquidSwap('liquid', unopened, isOwn, lookup)).toBeUndefined();
    // An own input whose value is unknown; an input whose previous transaction is not loaded
    // is foreign, so the wallet gave nothing.
    for (const input of [
      ['4'.repeat(64), 0] as [string, number],
      ['5'.repeat(64), 0] as [string, number],
    ])
      expect(
        detectLiquidSwap(
          'liquid',
          transaction(
            [input],
            [{ n: 0, kind: 'unblinded', scriptPubKey: OWN, asset: EURX_ASSET_ID, amount: 1 }, fee],
          ),
          isOwn,
          lookup,
        ),
      ).toBeUndefined();
  });

  it('ignores swaps into assets it does not know', () => {
    const swap = transaction(
      [['1'.repeat(64), 0]],
      [
        { n: 0, kind: 'unblinded', scriptPubKey: OWN, asset: OTHER_ASSET, amount: 7 },
        { n: 0, kind: 'blinded', scriptPubKey: FOREIGN },
        fee,
      ],
    );
    expect(detectLiquidSwap('liquid', swap, isOwn, lookup)).toBeUndefined();
  });
});
