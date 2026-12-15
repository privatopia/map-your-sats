// Added to the am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992 explorer. MIT License, Copyright (c) 2026 Copexit.
import { describe, it, expect } from 'vitest';
import { layoutGraph } from '../layout';
import {
  TIMELINE_AMOUNT_FONT,
  TIMELINE_AMOUNT_STEP,
  TIMELINE_LANE_HEAD,
  type TimelineLanes,
  type TimelineLayout,
} from '../timelineLayout';
import { COLLAPSED_PORTS, calcExpandedHeight, portView, type PortView } from '../portLayout';
import type { GraphNode } from '../../../../lib/graph/graph-reducer';
import type {
  GraphBoxEvent,
  GraphEndpoint,
  GraphEndpoints,
  GraphLane,
  GraphOpenEnd,
} from '../../../../../explorerContract';
import { makeTx, makeVin, makeVout } from '../../../../test/tx-factory';

const ALL = { showCoinJoin: true, showEntity: true, showStandard: true };
const LANES: GraphLane[] = [
  { id: 'w1', label: 'Savings', color: '#336699' },
  { id: 'w2', label: 'Spending', color: '#993366' },
];

function node(txid: string, height: number | null, funders: string[] = [], outputs = 2): GraphNode {
  const tx = makeTx({
    txid,
    vin: funders.length ? funders.map((f) => makeVin({ txid: f, vout: 0 })) : [makeVin()],
    vout: Array.from({ length: outputs }, (_, i) => makeVout({ value: 10_000 * (i + 1) })),
    status:
      height === null
        ? { confirmed: false }
        : { confirmed: true, block_height: height, block_time: 1_700_000_000 + height * 600 },
  });
  return { txid, tx, depth: 0 };
}

const graphOf = (...nodes: GraphNode[]) => new Map(nodes.map((n) => [n.txid, n]));

let next = 0;
function end(partial: Partial<GraphEndpoint> = {}): GraphEndpoint {
  return {
    id: `e${next++}`,
    label: 'Kraken',
    status: 'kyc',
    color: '#0b6e7a',
    amountSats: 100_000,
    unknown: false,
    ...partial,
  };
}

function lanesOf(
  laneOf: Record<string, string>,
  endpoints: Record<string, Partial<GraphEndpoints>> = {},
  opts: { lanes?: GraphLane[]; openEnds?: Record<string, GraphOpenEnd[]> } = {},
): TimelineLanes {
  return {
    lanes: opts.lanes ?? LANES,
    laneOf: new Map(Object.entries(laneOf)),
    endpoints: new Map(
      Object.entries(endpoints).map(([txid, e]) => [
        txid,
        { sources: e.sources ?? [], destinations: e.destinations ?? [] },
      ]),
    ),
    openEnds: new Map(Object.entries(opts.openEnds ?? {})),
  };
}

function layout(
  graph: Map<string, GraphNode>,
  lanes: TimelineLanes,
  opts: { expanded?: string; openPorts?: PortView } = {},
) {
  const result = layoutGraph(graph, {
    rootTxid: graph.keys().next().value!,
    filter: ALL,
    rootTxids: new Set(graph.keys()),
    expandedNodeTxid: opts.expanded ?? null,
    lanes,
    openPorts: opts.openPorts,
  });
  if (!result.timeline) throw new Error('Expected timeline layout');
  return { ...result, timeline: result.timeline };
}

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Every drawn box: transactions, chips, open ends and the amount labels' text boxes. */
function drawn(nodePositions: Map<string, Box>, t: TimelineLayout) {
  const amountW = '0.00 000 000 BTC'.length * TIMELINE_AMOUNT_FONT * 0.6;
  return [
    ...[...nodePositions].map(([id, box]) => ({ id: `tx ${id}`, box })),
    ...t.chips.map((chip) => ({ id: `chip ${chip.id}`, box: chip as Box })),
    ...t.openEnds.map((e) => ({ id: `open ${e.txid}`, box: e as Box })),
    ...t.edgeAmounts.map((a) => ({
      id: `amount ${a.key}`,
      box: { x: a.x - amountW, y: a.y - TIMELINE_AMOUNT_FONT, w: amountW, h: TIMELINE_AMOUNT_FONT },
    })),
  ];
}

function expectDisjoint(items: { id: string; box: Box }[]) {
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++)
      if (overlaps(items[i]!.box, items[j]!.box))
        throw new Error(`${items[i]!.id} overlaps ${items[j]!.id}`);
}

const within = (box: Box, band: { y: number; height: number }) =>
  box.y >= band.y && box.y + box.h <= band.y + band.height;

describe('In and Out bands', () => {
  it('orders the bands: In, its "?" row, lane groups, the "?" row of Out, Out', () => {
    const lanes: GraphLane[] = [
      { id: 'u1', label: 'Unknown wallet: Old phone', color: '#4f5b93', group: 'unknown-wallet' },
      { id: 'w1', label: 'Savings', color: '#336699', group: 'wallet' },
      { id: 'a1', label: 'Kraken account', color: '#999999', group: 'account' },
      { id: 'w2', label: 'Spending', color: '#993366' },
    ];
    const g = graphOf(
      node('A', 100),
      node('B', 101, ['A']),
      node('C', 102, ['B']),
      node('D', 103, ['C']),
      node('E', 104, ['D']),
    );
    const { timeline: t } = layout(
      g,
      lanesOf(
        { A: 'u1', B: 'w1', C: 'a1', D: 'w2', E: 'w1' },
        {
          A: { sources: [end()] },
          B: { sources: [end({ unknown: true })] },
          D: { destinations: [end({ unknown: true }), end({ label: 'Shop' })] },
        },
        { lanes },
      ),
    );
    expect(t.bands.map((band) => band.id)).toEqual([
      'in',
      'in-unknown',
      'a1',
      'w1',
      'w2',
      'u1',
      'out-unknown',
      'out',
    ]);
  });

  it('places each chip in its band at the time of its transaction, with a line to it', () => {
    const g = graphOf(node('A', 100), node('B', 200, ['A']), node('C', 300, ['B']));
    const { nodePositions, timeline: t } = layout(
      g,
      lanesOf(
        { A: 'w1', B: 'w1', C: 'w2' },
        {
          A: { sources: [end({ label: 'Kraken' })] },
          B: { destinations: [end({ unknown: true, amountSats: 5 })] },
          C: { sources: [end({ unknown: true })], destinations: [end({ label: 'Shop' })] },
        },
      ),
    );
    const band = (id: string) => t.bands.find((b) => b.id === id)!;
    for (const chip of t.chips) {
      expect(within(chip, band(chip.band))).toBe(true);
      // At its transaction's time: the same column, so the same x
      expect(chip.x).toBe(nodePositions.get(chip.txids[0]!)!.x);
    }
    expect(t.chips.map((chip) => [chip.band, chip.txids[0]]).sort()).toEqual(
      [
        ['in', 'A'],
        ['in-unknown', 'C'],
        ['out', 'C'],
        ['out-unknown', 'B'],
      ].sort(),
    );
    expect(t.chipEdges).toHaveLength(4);
    for (const edge of t.chipEdges) {
      const chip = t.chips.find((c) => c.id === edge.chipId)!;
      const box = nodePositions.get(edge.txid)!;
      const [first, last] = [edge.points[0]!, edge.points.at(-1)!];
      // Sources end on their box, destinations start on it
      const onBox = chip.band.startsWith('in') ? last : first;
      expect(onBox.x).toBeGreaterThanOrEqual(box.x);
      expect(onBox.x).toBeLessThanOrEqual(box.x + box.w);
      expect([box.y, box.y + box.h].some((y) => Math.abs(onBox.y - y) < 0.5)).toBe(
        edge.kind === 'drop',
      );
    }
  });

  it('groups one counterparty at one time as "×N", but never unknowns of different transactions', () => {
    const g = graphOf(node('A', 100), node('B', 100), node('C', 100), node('D', 100));
    const kraken = () => end({ label: 'Kraken', counterpartyId: 'k', amountSats: 1_000 });
    const { timeline: t } = layout(
      g,
      lanesOf(
        { A: 'w1', B: 'w1', C: 'w1', D: 'w1' },
        {
          A: { sources: [kraken(), kraken()] },
          B: { sources: [kraken(), end({ label: 'Joe', counterpartyId: 'j' })] },
          C: { sources: [end({ unknown: true })] },
          D: { sources: [end({ unknown: true })] },
        },
      ),
    );
    const krakenChip = t.chips.find((chip) => chip.label === 'Kraken')!;
    expect(krakenChip).toMatchObject({ count: 3, amountSats: 3_000 });
    expect(krakenChip.txids.sort()).toEqual(['A', 'B']);
    expect(t.chips.filter((chip) => chip.band === 'in-unknown')).toHaveLength(2);
    // A line from the grouped chip to each of its transactions
    expect(t.chipEdges.filter((edge) => edge.chipId === krakenChip.id)).toHaveLength(2);
  });

  it('grows a band to fit the chips stacked at one time', () => {
    const g = graphOf(node('A', 100));
    const height = (n: number) =>
      layout(
        g,
        lanesOf(
          { A: 'w1' },
          { A: { sources: Array.from({ length: n }, (_, i) => end({ label: `S${i}` })) } },
        ),
      ).timeline.bands.find((band) => band.id === 'in')!.height;
    expect(height(3)).toBeGreaterThan(height(1));
    expect(height(3) - height(2)).toBe(height(2) - height(1));
  });

  it('draws a swap with both ends shown as one link instead of two chips', () => {
    const link = { id: 'b1', kind: 'swap' as const, label: 'Boltz' };
    const g = graphOf(node('OUT', 100), node('IN', 110));
    const both = layout(
      g,
      lanesOf(
        { OUT: 'w1', IN: 'w2' },
        { OUT: { destinations: [end({ link })] }, IN: { sources: [end({ link })] } },
      ),
    );
    expect(both.timeline.chips).toEqual([]);
    expect(both.timeline.links).toHaveLength(1);
    const swap = both.timeline.links[0]!;
    expect([swap.fromTxid, swap.toTxid, swap.label]).toEqual(['OUT', 'IN', 'Boltz']);
    const out = both.nodePositions.get('OUT')!;
    expect(swap.from.x).toBe(out.x + out.w);
    expect(swap.to.x).toBe(both.nodePositions.get('IN')!.x);
    // With only the outflow shown, the swap is a labelled chip in Out
    const one = layout(
      graphOf(node('OUT', 100)),
      lanesOf({ OUT: 'w1' }, { OUT: { destinations: [end({ link })] } }),
    );
    expect(one.timeline.links).toEqual([]);
    expect(one.timeline.chips.map((chip) => [chip.band, chip.label])).toEqual([['out', '⇄ Boltz']]);
  });

  it('keeps both chips of a possible own wallet in the "?" rows and joins them', () => {
    const link = { id: 'own:x', kind: 'own-wallet' as const, label: 'Possibly your wallet' };
    const suggestion = { id: 'x', confidence: 'Very likely' };
    const g = graphOf(node('OUT', 100), node('IN', 110));
    const { timeline: t } = layout(
      g,
      lanesOf(
        { OUT: 'w1', IN: 'w2' },
        {
          OUT: { destinations: [end({ unknown: true, link, suggestion })] },
          IN: { sources: [end({ unknown: true, link, suggestion })] },
        },
      ),
    );
    expect(t.chips.map((chip) => chip.band).sort()).toEqual(['in-unknown', 'out-unknown']);
    expect(t.chips.every((chip) => chip.suggestion?.confidence === 'Very likely')).toBe(true);
    expect(t.links).toHaveLength(1);
    expect(t.links[0]).toMatchObject({ kind: 'own-wallet', fromTxid: 'OUT', toTxid: 'IN' });
  });

  it('draws no chips without lanes', () => {
    const lanes = lanesOf({}, { A: { sources: [end()] } }, { lanes: [] });
    const { timeline: t } = layout(graphOf(node('A', 100)), lanes);
    expect(t.chips).toEqual([]);
    expect(t.bands.map((band) => band.kind)).toEqual(['all']);
  });
});

describe('open box ports', () => {
  const big = node('BIG', 100, ['P1', 'P2', 'P3', 'P4', 'P5'], 7);

  it('lists the own ports first, then the largest, and folds the rest into "+N more"', () => {
    const view = portView(big.tx, { inputs: [4], outputs: [1] });
    expect(view.outputs.order).toEqual([1, 6, 5]);
    expect(view.outputs).toMatchObject({ hidden: 4, canShowMore: true });
    expect(view.inputs.order[0]).toBe(4);
    expect(view.inputs.order).toHaveLength(COLLAPSED_PORTS);
    // Three or fewer stay in their order, unfolded
    const small = portView(node('S', 1, [], 3).tx);
    expect(small.outputs).toEqual({ order: [0, 1, 2], hidden: 0, canShowMore: false });
    // All of them once asked
    const all = portView(big.tx, undefined, true);
    expect(all.outputs).toMatchObject({ hidden: 0, canShowMore: false });
    expect(all.outputs.order).toHaveLength(7);
  });

  it('reflows the lane when a box lists all its ports, without overlaps', () => {
    const g = graphOf(node('P1', 90), big, node('NEXT', 100), node('AFTER', 110, ['BIG']));
    const lanes = lanesOf(
      { P1: 'w1', BIG: 'w1', NEXT: 'w1', AFTER: 'w1' },
      { BIG: { destinations: [end({ unknown: true })] } },
    );
    const folded = layout(g, lanes, { expanded: 'BIG' });
    const open = layout(g, lanes, {
      expanded: 'BIG',
      openPorts: portView(big.tx, undefined, true),
    });
    const h = (r: typeof folded) => r.nodePositions.get('BIG')!.h;
    expect(h(folded)).toBe(calcExpandedHeight(big.tx));
    expect(h(open)).toBeGreaterThan(h(folded));
    const lane = (r: typeof folded) => r.timeline.bands.find((band) => band.id === 'w1')!;
    expect(lane(open).height).toBeGreaterThan(lane(folded).height);
    for (const r of [folded, open]) expectDisjoint(drawn(r.nodePositions, r.timeline));
  });
});

describe('amounts', () => {
  it('labels each edge with the sum of the outputs it spends', () => {
    const a = node('A', 100, [], 3);
    const b = makeTx({
      txid: 'B',
      vin: [makeVin({ txid: 'A', vout: 0 }), makeVin({ txid: 'A', vout: 2 })],
      status: { confirmed: true, block_height: 101 },
    });
    const g = graphOf(a, { txid: 'B', tx: b, depth: 1 });
    const { timeline: t, nodePositions } = layout(g, lanesOf({ A: 'w1', B: 'w1' }));
    expect(t.edgeAmounts).toHaveLength(1);
    expect(t.edgeAmounts[0]).toMatchObject({ key: 'e-A-B', sats: 10_000 + 30_000 });
    // Just left of the receiving box
    expect(t.edgeAmounts[0]!.x).toBeLessThan(nodePositions.get('B')!.x);
  });

  it('stacks the amounts of several edges into one box instead of overlapping them', () => {
    const g = graphOf(node('A', 100), node('B', 100), node('C', 101, ['A', 'B']));
    const { timeline: t } = layout(g, lanesOf({ A: 'w1', B: 'w1', C: 'w1' }));
    const ys = t.edgeAmounts.map((a) => a.y).sort((p, q) => p - q);
    expect(ys).toHaveLength(2);
    expect(ys[1]! - ys[0]!).toBe(TIMELINE_AMOUNT_STEP);
  });

  it('draws an open end right of its box for the coins the host reports unspent', () => {
    const g = graphOf(node('A', 100), node('B', 101));
    const { timeline: t, nodePositions } = layout(
      g,
      lanesOf(
        { A: 'w1', B: 'w1' },
        {},
        {
          openEnds: {
            A: [
              { vout: 0, amountSats: 1_000, color: '#111111' },
              { vout: 1, amountSats: 5_000, color: '#222222' },
            ],
          },
        },
      ),
    );
    expect(t.openEnds).toHaveLength(1);
    expect(t.openEnds[0]).toMatchObject({
      txid: 'A',
      amountSats: 6_000,
      count: 2,
      color: '#222222',
    });
    const a = nodePositions.get('A')!;
    expect(t.openEnds[0]!.x).toBeGreaterThan(a.x + a.w);
  });
});

/** Deterministic pseudo-random numbers (mulberry32). */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** n transactions over four lanes and outside, with chips, open ends and an open box. */
function randomGraph(n: number, seed: number) {
  const rnd = random(seed);
  const nodes: GraphNode[] = [];
  const laneOf: Record<string, string> = {};
  const endpoints: Record<string, Partial<GraphEndpoints>> = {};
  const openEnds: Record<string, GraphOpenEnd[]> = {};
  const names = ['Kraken', 'Joe', 'Shop', 'Anna'];
  let height = 100_000;
  for (let i = 0; i < n; i++) {
    const r = rnd();
    height += r < 0.25 ? 0 : r < 0.9 ? 1 + Math.floor(rnd() * 4) : 500 + Math.floor(rnd() * 3000);
    const txid = i.toString(16).padStart(64, '0');
    const funders = nodes.length
      ? [...new Set([0, 1].map(() => nodes[Math.floor(rnd() * nodes.length)]!.txid))].slice(
          0,
          1 + Math.floor(rnd() * 2),
        )
      : [];
    nodes.push(node(txid, i > n - 4 ? null : height, funders, 1 + Math.floor(rnd() * 6)));
    const lane = Math.floor(rnd() * 5);
    if (lane === 4) continue;
    laneOf[txid] = `w${lane}`;
    const pick = () =>
      rnd() < 0.3
        ? end({ unknown: true })
        : end({ label: names[Math.floor(rnd() * names.length)]!, counterpartyId: undefined });
    endpoints[txid] = {
      sources: rnd() < 0.4 ? Array.from({ length: 1 + Math.floor(rnd() * 3) }, pick) : [],
      destinations: rnd() < 0.4 ? Array.from({ length: 1 + Math.floor(rnd() * 3) }, pick) : [],
    };
    if (rnd() < 0.3) openEnds[txid] = [{ vout: 0, amountSats: 1_000, color: '#123456' }];
  }
  const lanes = [0, 1, 2, 3].map((i) => ({ id: `w${i}`, label: `Wallet ${i}`, color: '#336699' }));
  return { graph: graphOf(...nodes), lanes: lanesOf(laneOf, endpoints, { lanes, openEnds }) };
}

describe('no overlaps, ever', () => {
  it('keeps boxes, chips, open ends and edge amounts apart over many random graphs', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { graph, lanes } = randomGraph(60, seed);
      const expanded = [...graph.keys()][17]!;
      const all = seed % 2 === 0;
      const openPorts = all ? portView(graph.get(expanded)!.tx, undefined, true) : undefined;
      const { nodePositions, timeline: t } = layout(graph, lanes, { expanded, openPorts });
      expect(nodePositions.size).toBe(60);
      expectDisjoint(drawn(nodePositions, t));
      // Every chip sits inside its band, every box inside one band
      for (const chip of t.chips)
        expect(
          within(
            chip,
            t.bands.find((band) => band.id === chip.band)!,
          ),
        ).toBe(true);
      for (const box of nodePositions.values())
        expect(t.bands.filter((band) => within(box, band))).toHaveLength(1);
    }
  });

  it('routes chip lines that cannot drop straight around every box', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const { graph, lanes } = randomGraph(80, seed);
      const { nodePositions, timeline: t } = layout(graph, lanes);
      const boxes = [...nodePositions.values(), ...t.chips];
      for (const edge of t.chipEdges) {
        const chip = t.chips.find((c) => c.id === edge.chipId)!;
        const own = nodePositions.get(edge.txid)!;
        for (let i = 1; i < edge.points.length; i++) {
          const [a, b] = [edge.points[i - 1]!, edge.points[i]!];
          const seg = {
            x: Math.min(a.x, b.x) + 0.5,
            y: Math.min(a.y, b.y) + 0.5,
            w: Math.max(0, Math.abs(a.x - b.x) - 1),
            h: Math.max(0, Math.abs(a.y - b.y) - 1),
          };
          for (const box of boxes)
            if (box !== own && box !== chip && overlaps(seg, box))
              throw new Error(`chip line ${edge.id} crosses a box`);
        }
      }
    }
  });

  it('lays out 200 transactions with their chips within the time budget', () => {
    const { graph, lanes } = randomGraph(200, 42);
    layout(graph, lanes); // warm-up
    const runs = [0, 1, 2, 3, 4].map(() => {
      const start = performance.now();
      layout(graph, lanes, { expanded: [...graph.keys()][100] });
      return performance.now() - start;
    });
    const median = runs.sort((a, b) => a - b)[2]!;
    expect(median).toBeLessThan(50);
  });
});

describe('black box lanes', () => {
  const box = (events: GraphBoxEvent[]) => ({
    kind: 'lightning' as const,
    kindName: 'Lightning wallet',
    inSats: 100_000,
    outSats: 40_000,
    netSats: 60_000,
    spentInsideSats: 0,
    receivedInsideSats: 0,
    balanceSats: 60_000,
    incomplete: false,
    events,
  });
  const lanes: GraphLane[] = [
    { id: 'w1', label: 'Savings', color: '#336699', group: 'wallet' },
    {
      id: 'box:p',
      label: 'Phoenix',
      color: '#7342b8',
      group: 'account',
      box: box([
        {
          time: 1_700_000_000_000 + 101 * 600_000,
          direction: 'in',
          sats: 100_000,
          balanceSats: 100_000,
          txid: 'DEP',
        },
        {
          time: 1_700_000_000_000 + 103 * 600_000,
          direction: 'out',
          sats: -40_000,
          balanceSats: 60_000,
          txid: 'WD',
        },
      ]),
    },
    { id: 'box:q', label: 'Unused', color: '#3f51b5', group: 'account', box: box([]) },
  ];
  const g = graphOf(node('A', 100), node('DEP', 101, ['A']), node('B', 102), node('WD', 103));
  const layoutWith = () =>
    layout(
      g,
      lanesOf({ A: 'w1', DEP: 'w1', B: 'w1', WD: 'w1' }, { A: { sources: [end()] } }, { lanes }),
    );

  it('sits between the In band and the wallets, only when one of its movements is shown', () => {
    const { timeline: t } = layoutWith();
    expect(t.bands.map((band) => band.id)).toEqual(['in', 'box:p', 'w1']);
    const lane = t.bands.find((band) => band.id === 'box:p')!;
    expect(lane.box?.kindName).toBe('Lightning wallet');
  });

  it('keeps a Liquid wallet lane beside shown Bitcoin transactions, linked or not', () => {
    const liquid: GraphLane = {
      id: 'liquid:l',
      label: 'Liquid savings',
      color: '#17becf',
      group: 'account',
      box: {
        ...box([
          {
            time: 1_700_000_000_000 + 102 * 600_000,
            direction: 'in',
            sats: 50_000,
            balanceSats: 50_000,
          },
        ]),
        kind: 'liquid' as const,
        kindName: 'Liquid wallet',
      },
    };
    const { timeline: t } = layout(
      g,
      lanesOf(
        { A: 'w1', DEP: 'w1', B: 'w1', WD: 'w1' },
        { A: { sources: [end()] } },
        { lanes: [...lanes, liquid] },
      ),
    );
    expect(t.bands.map((band) => band.id)).toEqual(['in', 'box:p', 'liquid:l', 'w1']);
    // Its movement sits at its time, between the columns around it
    const mark = t.boxes.find((entry) => entry.laneId === 'liquid:l')!;
    expect(mark.events).toHaveLength(1);
    expect(mark.edges).toEqual([]);
  });

  it('joins deposits into the box and withdrawals out of it at their transactions', () => {
    const { timeline: t, nodePositions } = layoutWith();
    const mark = t.boxes.find((entry) => entry.laneId === 'box:p')!;
    const lane = t.bands.find((band) => band.id === 'box:p')!;
    expect(mark.edges.map((edge) => [edge.txid, edge.direction])).toEqual([
      ['DEP', 'in'],
      ['WD', 'out'],
    ]);
    for (const edge of mark.edges) {
      const tx = nodePositions.get(edge.txid)!;
      const [txEnd, boxEnd] = edge.direction === 'in' ? [edge.from, edge.to] : [edge.to, edge.from];
      expect(txEnd).toEqual({ x: tx.x + tx.w / 2, y: tx.y });
      expect(boxEnd.y).toBe(lane.y + lane.height);
    }
    // The balance steps up at the deposit and down at the withdrawal, inside the lane
    const ys = mark.events.map((event) => event.y);
    expect(ys[0]!).toBeLessThan(ys[1]!);
    for (const point of mark.points) {
      expect(point.y).toBeGreaterThanOrEqual(lane.y + TIMELINE_LANE_HEAD);
      expect(point.y).toBeLessThanOrEqual(lane.y + lane.height);
    }
  });

  it('holds no boxes and overlaps nothing', () => {
    const { timeline: t, nodePositions } = layoutWith();
    const lane = t.bands.find((band) => band.id === 'box:p')!;
    for (const item of drawn(nodePositions, t))
      expect(overlaps(item.box, { x: t.bounds.x, y: lane.y, w: t.bounds.w, h: lane.height })).toBe(
        false,
      );
  });

  it('draws a Lightning transfer between two account lanes and shows the paid lane with it', () => {
    const time = 1_700_000_000_000 + 102 * 600_000;
    const withTransfer: GraphLane[] = lanes.map((lane) =>
      lane.id === 'box:p'
        ? { ...lane, box: { ...lane.box!, transfers: [{ toLaneId: 'box:q', time, sats: 21_000 }] } }
        : lane,
    );
    const { timeline: t } = layout(
      g,
      lanesOf(
        { A: 'w1', DEP: 'w1', B: 'w1', WD: 'w1' },
        { A: { sources: [end()] } },
        { lanes: withTransfer },
      ),
    );
    expect(t.bands.map((band) => band.id)).toEqual(['in', 'box:p', 'box:q', 'w1']);
    const from = t.bands.find((band) => band.id === 'box:p')!;
    const to = t.bands.find((band) => band.id === 'box:q')!;
    expect(t.laneTransfers).toHaveLength(1);
    const [edge] = t.laneTransfers!;
    expect(edge).toMatchObject({ fromLaneId: 'box:p', toLaneId: 'box:q', sats: 21_000 });
    expect(edge!.from.y).toBe(from.y + from.height);
    expect(edge!.to.y).toBe(to.y);
    expect(edge!.from.x).toBe(edge!.to.x);
  });

  it('draws no transfer edge without both lanes', () => {
    const withTransfer: GraphLane[] = lanes
      .filter((lane) => lane.id !== 'box:q')
      .map((lane) =>
        lane.id === 'box:p'
          ? {
              ...lane,
              box: { ...lane.box!, transfers: [{ toLaneId: 'box:q', time: 1_700_000_000_000 }] },
            }
          : lane,
      );
    const { timeline: t } = layout(
      g,
      lanesOf(
        { A: 'w1', DEP: 'w1', B: 'w1', WD: 'w1' },
        { A: { sources: [end()] } },
        { lanes: withTransfer },
      ),
    );
    expect(t.laneTransfers).toEqual([]);
  });
});
