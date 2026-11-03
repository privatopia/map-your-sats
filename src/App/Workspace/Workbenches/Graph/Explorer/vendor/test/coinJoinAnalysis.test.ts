// CoinJoin detection reaches the explorer through the analysis interface: node badges, the
// layout's CoinJoin flag, connection search stops and auto-trace stops all read it.
import { describe, expect, it } from 'vitest';
import { analysis } from '../analysisStubs';
import { layoutGraph } from '../components/viz/graph/layout';
import { makeTx, makeVin, makeVout } from './tx-factory';

const ALL = { showCoinJoin: true, showEntity: true, showStandard: true };
const distinctVins = (n: number, value: number) =>
  Array.from({ length: n }, (_, i) =>
    makeVin({ txid: String(i).padStart(64, 'a'), sequence: 0xffffffff }),
  ).map((vin) => ({ ...vin, prevout: { ...vin.prevout!, value } }));

const whirlpool = makeTx({
  txid: 'c'.repeat(64),
  vin: distinctVins(5, 1_000_000),
  vout: Array.from({ length: 5 }, () => makeVout({ value: 1_000_000 })),
});
const joinMarket = makeTx({
  txid: 'd'.repeat(64),
  vin: distinctVins(4, 1_000_000),
  vout: [
    makeVout({ value: 500_000 }),
    makeVout({ value: 500_000 }),
    makeVout({ value: 500_000 }),
    makeVout({ value: 300_000 }),
    makeVout({ value: 200_000 }),
  ],
});
const payment = makeTx({ txid: 'e'.repeat(64) });

describe('explorer CoinJoin analysis', () => {
  it('classifies CoinJoins by implementation and leaves payments alone', () => {
    expect(analysis.classifyTx(whirlpool)).toMatchObject({
      isCoinJoin: true,
      coinJoinType: 'Whirlpool',
    });
    expect(analysis.classifyTx(joinMarket).coinJoinType).toBe('JoinMarket');
    expect(analysis.isCoinJoinTx(joinMarket)).toBe(true);
    expect(analysis.classifyTx(payment).isCoinJoin).toBe(false);
    expect(analysis.isCoinJoinTx(payment)).toBe(false);
  });

  it('stops auto-trace at a CoinJoin', () => {
    expect(analysis.identifyChangeOutput(whirlpool)).toMatchObject({
      changeOutputIndex: null,
      reason: 'coinjoin',
    });
  });

  it('flags CoinJoin nodes in the layout so they get their badge', () => {
    const nodes = new Map([
      [whirlpool.txid, { txid: whirlpool.txid, tx: whirlpool, depth: 0 }],
      [payment.txid, { txid: payment.txid, tx: payment, depth: 1 }],
    ]);
    const { layoutNodes } = layoutGraph(nodes, { rootTxid: whirlpool.txid, filter: ALL });
    expect(layoutNodes.find((node) => node.txid === whirlpool.txid)).toMatchObject({
      isCoinJoin: true,
      coinJoinType: 'Whirlpool',
    });
    expect(layoutNodes.find((node) => node.txid === payment.txid)?.isCoinJoin).toBe(false);
  });
});
