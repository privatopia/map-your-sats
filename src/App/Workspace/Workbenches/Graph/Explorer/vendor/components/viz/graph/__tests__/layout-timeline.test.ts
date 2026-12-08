// Added to the am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992 explorer. MIT License, Copyright (c) 2026 Copexit.
import { describe, it, expect } from 'vitest';
import { layoutGraph } from '../layout';
import { TIMELINE_COL_GAP, TIMELINE_GAP_MARKER_W, type TimelineLanes } from '../timelineLayout';
import type { PortView } from '../portLayout';
import type { GraphNode } from '../../../../lib/graph/graph-reducer';
import { makeTx, makeVin } from '../../../../test/tx-factory';

const ALL = { showCoinJoin: true, showEntity: true, showStandard: true };
const LANES = [
  { id: 'w1', label: 'Savings', color: '#336699' },
  { id: 'w2', label: 'Spending', color: '#993366' },
];

/** A tx at `height` (null = unconfirmed) spending output 0 of each funder. */
function node(txid: string, height: number | null, ...funders: string[]): GraphNode {
  const tx = makeTx({
    txid,
    vin: funders.length ? funders.map((f) => makeVin({ txid: f, vout: 0 })) : [makeVin()],
    status:
      height === null
        ? { confirmed: false }
        : { confirmed: true, block_height: height, block_time: 1_700_000_000 + height * 600 },
  });
  return { txid, tx, depth: 0 };
}

const graphOf = (...nodes: GraphNode[]) => new Map(nodes.map((n) => [n.txid, n]));
const lanesOf = (laneOf: Record<string, string>, lanes = LANES): TimelineLanes => ({
  lanes,
  laneOf: new Map(Object.entries(laneOf)),
});

function timeline(
  graph: Map<string, GraphNode>,
  lanes?: TimelineLanes,
  opts: {
    expanded?: string;
    overrides?: Map<string, { x: number; y: number }>;
    openPorts?: PortView;
  } = {},
) {
  const root = graph.keys().next().value!;
  const result = layoutGraph(graph, {
    rootTxid: root,
    filter: ALL,
    rootTxids: new Set(graph.keys()),
    expandedNodeTxid: opts.expanded ?? null,
    positionOverrides: opts.overrides,
    lanes,
    openPorts: opts.openPorts,
  });
  if (!result.timeline) throw new Error('Expected timeline layout');
  return { ...result, timeline: result.timeline };
}

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function expectDisjoint(positions: Map<string, Box>) {
  const boxes = [...positions.entries()];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++)
      if (overlaps(boxes[i]![1], boxes[j]![1]))
        throw new Error(`${boxes[i]![0]} overlaps ${boxes[j]![0]}`);
}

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

/** n transactions over a few lanes and outside, each spending up to two earlier ones. */
function randomGraph(n: number, seed: number) {
  const next = random(seed);
  const nodes: GraphNode[] = [];
  const laneOf: Record<string, string> = {};
  let height = 100_000;
  for (let i = 0; i < n; i++) {
    // Mostly small steps, sometimes the same block, sometimes a long gap
    const r = next();
    height += r < 0.25 ? 0 : r < 0.9 ? 1 + Math.floor(next() * 4) : 500 + Math.floor(next() * 3000);
    const txid = i.toString(16).padStart(64, '0');
    const funders = nodes.length
      ? [...new Set([0, 1].map(() => nodes[Math.floor(next() * nodes.length)]!.txid))].slice(
          0,
          1 + Math.floor(next() * 2),
        )
      : [];
    nodes.push(node(txid, i > n - 4 ? null : height, ...funders));
    const lane = Math.floor(next() * 5);
    if (lane < 4) laneOf[txid] = `w${lane}`;
  }
  const lanes = [0, 1, 2, 3].map((i) => ({ id: `w${i}`, label: `Wallet ${i}`, color: '#336699' }));
  return { graph: graphOf(...nodes), lanes: lanesOf(laneOf, lanes) };
}

describe('layoutGraph timeline (lanes) mode', () => {
  it('puts each transaction in its lane, in the lanes order', () => {
    const g = graphOf(node('A', 100), node('B', 101, 'A'), node('C', 102, 'B'));
    const { nodePositions, timeline: t } = timeline(g, lanesOf({ A: 'w2', B: 'w1', C: 'w2' }));
    expect(t!.bands.map((band) => band.id)).toEqual(['w1', 'w2']);
    const bandOf = (txid: string) => {
      const pos = nodePositions.get(txid)!;
      return t!.bands.find((band) => pos.y >= band.y && pos.y + pos.h <= band.y + band.height)?.id;
    };
    expect(['A', 'B', 'C'].map(bandOf)).toEqual(['w2', 'w1', 'w2']);
    expect(t!.bands.find((band) => band.id === 'w1')!.label).toBe('Savings');
  });

  it('draws only lanes with a shown transaction', () => {
    const { timeline: t } = timeline(graphOf(node('A', 100)), lanesOf({ A: 'w2' }));
    expect(t!.bands.map((band) => band.id)).toEqual(['w2']);
  });

  it('puts outside senders in the In band above the lanes and recipients in the Out band', () => {
    // SRC funds the wallet's IN (through MID, also outside); OUT pays REC
    const g = graphOf(
      node('SRC', 100),
      node('MID', 101, 'SRC'),
      node('IN', 102, 'MID'),
      node('OUT', 103, 'IN'),
      node('REC', 104, 'OUT'),
    );
    const { nodePositions, timeline: t } = timeline(g, lanesOf({ IN: 'w1', OUT: 'w1' }));
    expect(t!.bands.map((band) => band.kind)).toEqual(['in', 'lane', 'out']);
    const y = (txid: string) => nodePositions.get(txid)!.y;
    const [above, lane, below] = t!.bands;
    for (const txid of ['SRC', 'MID']) expect(y(txid)).toBeLessThan(above!.y + above!.height);
    expect(y('IN')).toBeGreaterThan(lane!.y);
    expect(y('REC')).toBeGreaterThan(below!.y);
  });

  it('uses one unnamed band when the host gives no lanes', () => {
    const { timeline: t } = timeline(graphOf(node('A', 100), node('B', 101, 'A')));
    expect(t!.bands.map((band) => band.kind)).toEqual(['all']);
  });

  it('orders by block height left to right, unconfirmed last', () => {
    const g = graphOf(
      node('U', null, 'C'),
      node('C', 300, 'B'),
      node('A', 100),
      node('B', 200, 'A'),
      node('D', 250),
    );
    const { nodePositions } = timeline(g, lanesOf({ A: 'w1', B: 'w2', C: 'w1', D: 'w1', U: 'w2' }));
    const x = (txid: string) => nodePositions.get(txid)!.x;
    expect(['A', 'B', 'D', 'C', 'U'].map(x)).toEqual(
      ['A', 'B', 'D', 'C', 'U'].map(x).sort((a, b) => a - b),
    );
    expect(new Set(['A', 'B', 'D', 'C', 'U'].map(x)).size).toBe(5);
  });

  it('gives a parent and its child in the same block separate columns', () => {
    const g = graphOf(node('P', 500), node('C', 500, 'P'));
    const { nodePositions } = timeline(g, lanesOf({ P: 'w1', C: 'w2' }));
    const p = nodePositions.get('P')!;
    expect(nodePositions.get('C')!.x).toBeGreaterThanOrEqual(p.x + p.w + TIMELINE_COL_GAP);
  });

  it('stacks transactions of one lane and block in sub-rows', () => {
    const g = graphOf(node('A', 500), node('B', 500), node('C', 500));
    const { nodePositions, timeline: t } = timeline(g, lanesOf({ A: 'w1', B: 'w1', C: 'w1' }));
    expectDisjoint(nodePositions);
    expect(new Set(['A', 'B', 'C'].map((txid) => nodePositions.get(txid)!.x)).size).toBe(1);
    expect(t!.bands).toHaveLength(1);
  });

  it('compresses a long gap into a fixed-width marker', () => {
    const near = timeline(
      graphOf(node('A', 100), node('B', 101, 'A')),
      lanesOf({ A: 'w1', B: 'w1' }),
    );
    const far = timeline(
      graphOf(node('A', 100), node('B', 1_886, 'A')),
      lanesOf({ A: 'w1', B: 'w1' }),
    );
    expect(near.timeline!.gaps).toEqual([]);
    expect(far.timeline!.gaps).toHaveLength(1);
    expect(far.timeline!.gaps[0]!.blocks).toBe(1_785);
    const dx = (r: typeof near) => r.nodePositions.get('B')!.x - r.nodePositions.get('A')!.x;
    expect(dx(far) - dx(near)).toBe(TIMELINE_GAP_MARKER_W);
    // Ten times the gap, same width
    const farther = timeline(
      graphOf(node('A', 100), node('B', 17_960, 'A')),
      lanesOf({ A: 'w1', B: 'w1' }),
    );
    expect(dx(farther)).toBe(dx(far));
  });

  it('labels each column with its block heights and time', () => {
    const g = graphOf(node('A', 100), node('B', 200, 'A'), node('U', null, 'B'));
    const { timeline: t } = timeline(g, lanesOf({ A: 'w1', B: 'w1', U: 'w1' }));
    expect(t!.columns.map((col) => col.height)).toEqual([100, 200, null]);
    expect(t!.columns[0]!.time).toBe(1_700_000_000 + 100 * 600);
  });

  it('never overlaps boxes, with an expanded node, over many random graphs', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { graph, lanes } = randomGraph(60, seed);
      const expanded = [...graph.keys()][17];
      const { nodePositions } = timeline(graph, lanes, { expanded });
      expect(nodePositions.size).toBe(60);
      expectDisjoint(nodePositions);
    }
  });

  it('routes edges around the boxes of the columns they cross', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { graph, lanes } = randomGraph(80, seed);
      const { edges, nodePositions } = timeline(graph, lanes);
      const boxes = [...nodePositions.values()];
      expect(edges.filter((edge) => edge.route).length).toBeGreaterThan(5);
      for (const edge of edges) {
        const points = [
          { x: edge.x1, y: edge.y1 },
          ...(edge.route ?? []),
          { x: edge.x2, y: edge.y2 },
        ];
        expect(points.map((p) => p.x)).toEqual(points.map((p) => p.x).sort((a, b) => a - b));
        // Every level stretch keeps clear of every box it passes
        for (let i = 1; i < points.length; i++) {
          const [a, b] = [points[i - 1]!, points[i]!];
          if (a.y !== b.y) continue;
          for (const box of boxes) {
            const crossesX = box.x < b.x - 0.5 && a.x + 0.5 < box.x + box.w;
            if (crossesX) expect(a.y <= box.y || a.y >= box.y + box.h).toBe(true);
          }
        }
      }
    }
  });

  it('keeps a dragged node where it was dropped and draws its edges directly', () => {
    const g = graphOf(node('A', 100), node('B', 101), node('C', 102, 'A'));
    const overrides = new Map([['C', { x: 999, y: 777 }]]);
    const { nodePositions, edges } = timeline(g, lanesOf({ A: 'w1', B: 'w1', C: 'w1' }), {
      overrides,
    });
    expect(nodePositions.get('C')).toMatchObject({ x: 999, y: 777 });
    expect(edges.find((e) => e.toTxid === 'C')!.route).toBeUndefined();
  });

  it('lays out 200 transactions within the time budget', () => {
    const { graph, lanes } = randomGraph(200, 42);
    timeline(graph, lanes); // warm-up
    const runs = [0, 1, 2, 3, 4].map(() => {
      const start = performance.now();
      timeline(graph, lanes, { expanded: [...graph.keys()][100] });
      return performance.now() - start;
    });
    const median = runs.sort((a, b) => a - b)[2]!;
    expect(median).toBeLessThan(50);
  });
});
