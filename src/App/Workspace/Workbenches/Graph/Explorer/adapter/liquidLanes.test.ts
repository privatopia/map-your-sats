import { describe, expect, it } from 'vitest';
import {
  liquidPegSwapWorkspace,
  PEG_IN_SATS,
  PEG_IN_TXID,
  PEG_PAYMENT_OUTPUT,
  PEG_PAYMENT_TXID,
  SWAP_CHANGE_SATS,
  SWAP_EURX,
  SWAP_TXID,
} from '../../../../../../../tests/fixtures/liquidPegSwapWorkspace';
import { EURX_ASSET_ID } from '../../../../../../Core/Liquid/assets';
import { linkInflowToOutflows } from '../../../../../../Core/Workspace/Annotations/bridges';
import { formatAssetAmount, formatLiquidAmount } from '../../../../Wallets/liquidFormat';
import { liquidGraphLane, liquidLaneId, liquidLanes } from './liquidLanes';

const names = {
  kind: 'Liquid wallet',
  stable: (amount: bigint, ticker: string, precision: number) =>
    `${formatLiquidAmount(amount, precision, 'en')} ${ticker}`,
};

describe('Liquid wallets as Flow lanes', () => {
  it('moves L-BTC in and out over time and names the stablecoin balance', () => {
    const [lane] = liquidLanes(liquidPegSwapWorkspace());
    expect(lane.movements.map((movement) => [movement.txid, movement.lbtcSats])).toEqual([
      [PEG_IN_TXID, PEG_IN_SATS],
      [SWAP_TXID, SWAP_CHANGE_SATS - PEG_IN_SATS],
    ]);
    expect(lane.movements[1].assets).toEqual([{ asset: EURX_ASSET_ID, amount: BigInt(SWAP_EURX) }]);
    const graph = liquidGraphLane(lane, 'liquid', names);
    expect(graph.id).toBe(liquidLaneId(lane.walletId));
    expect(graph.label).toBe('Liquid savings · 5,400.00 EURx');
    expect(graph.box?.events.map((event) => [event.direction, event.balanceSats])).toEqual([
      ['in', PEG_IN_SATS],
      ['out', SWAP_CHANGE_SATS],
    ]);
  });

  it('joins a linked peg-in to the Bitcoin transaction it claims', () => {
    const workspace = linkInflowToOutflows(liquidPegSwapWorkspace(), {
      id: '72000000-0000-4000-8000-000000000020',
      inflowTransactionId: PEG_IN_TXID,
      outflowOutputIds: [PEG_PAYMENT_OUTPUT],
      provider: 'peg',
      outflowChain: 'bitcoin',
      inflowChain: 'liquid',
    });
    const [lane] = liquidLanes(workspace);
    expect(lane.movements[0].bitcoinTxid).toBe(PEG_PAYMENT_TXID);
    const graph = liquidGraphLane(lane, 'liquid', names);
    expect(graph.box?.events[0].txid).toBe(PEG_PAYMENT_TXID);
    expect(graph.box?.events[1].txid).toBeUndefined();
  });

  it('adds no lane for a workspace without Liquid wallets', () => {
    const workspace = liquidPegSwapWorkspace();
    expect(
      liquidLanes({ ...workspace, wallets: { ...workspace.wallets, liquid: undefined } }),
    ).toEqual([]);
  });
});

describe('Liquid amounts', () => {
  it('formats base units exactly with the locale separators', () => {
    expect(formatLiquidAmount(540_000_000_000n, 8, 'en')).toBe('5,400.00');
    expect(formatLiquidAmount(540_012_345_678n, 8, 'de')).toBe('5.400,12345678');
    expect(formatLiquidAmount(-5n, 8, 'en')).toBe('−0.00000005');
    expect(formatAssetAmount(49_990_000n, { ticker: 'L-BTC', precision: 8 }, 'en')).toBe(
      '0.49990000 L-BTC',
    );
  });
});
