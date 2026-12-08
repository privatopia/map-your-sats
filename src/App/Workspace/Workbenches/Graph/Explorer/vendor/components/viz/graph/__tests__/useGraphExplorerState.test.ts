// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useGraphExplorerState } from '../useGraphExplorerState';
import { layoutGraph } from '../layout';
import type { GraphNode } from '../../../../lib/graph/graph-reducer';
import { makeTx, makeVin } from '../../../../test/tx-factory';

const ALL = { showCoinJoin: true, showEntity: true, showStandard: true };
const A = 'a'.repeat(64),
  B = 'b'.repeat(64),
  C = 'c'.repeat(64);

function node(txid: string, height: number, depth: number, ...funders: string[]): GraphNode {
  const tx = makeTx({
    txid,
    vin: funders.length ? funders.map((f) => makeVin({ txid: f, vout: 0 })) : [makeVin()],
    status: { confirmed: true, block_height: height, block_time: 1_700_000_000 + height },
  });
  return { txid, tx, depth };
}
// Chronological order C, A, B
const nodes = new Map(
  [node(A, 200, 0), node(B, 300, 1, A), node(C, 100, 2)].map((n) => [n.txid, n]),
);

// Drags are session-only: upstream saved them with the graph, which is not vendored.
function setup() {
  const hook = renderHook(() => useGraphExplorerState());
  act(() => {
    hook.result.current.handleNodePositionChange(B, 900, 500);
    hook.result.current.handleNodePositionChange(C, 10, 700);
  });
  const lay = () =>
    layoutGraph(nodes, {
      rootTxid: A,
      filter: ALL,
      positionOverrides: hook.result.current.state.nodePositionOverrides,
    });
  return { ...hook, lay };
}

describe('dragged positions', () => {
  it('lays dragged nodes out where they were dropped and the rest in their time column', () => {
    const { lay } = setup();
    const { nodePositions, timeline } = lay();
    expect(nodePositions.get(B)).toMatchObject({ x: 900, y: 500 });
    expect(nodePositions.get(C)).toMatchObject({ x: 10, y: 700 });
    if (!timeline) throw new Error('Expected timeline layout');
    expect(timeline.columns.map((c) => c.height)).toEqual([100, 200, 300]);
    expect(nodePositions.get(A)!.x).toBe(timeline.columns[1]!.x);
  });

  it('reset clears the drags and the bundle toggles', () => {
    const { result } = setup();
    act(() => {
      result.current.dispatch({ type: 'TOGGLE_BUNDLE', key: 'a->b' });
      result.current.dispatch({ type: 'RESET_VIEW' });
    });
    const s = result.current.state;
    expect([s.nodePositionOverrides.size, s.unbundledPairs.size]).toEqual([0, 0]);
  });
});

describe('selection follows visibility', () => {
  it('drops selected nodes the layout left out, keeping the state when nothing changes', () => {
    const { result } = setup();
    act(() => {
      for (const t of [A, B, C]) result.current.dispatch({ type: 'TOGGLE_SELECTED', txid: t });
    });
    // C is isolated away (any exclusion: filters, hides and isolate all reach the layout this way)
    const { nodePositions } = layoutGraph(nodes, {
      rootTxid: A,
      filter: ALL,
      excluded: new Set([C]),
    });
    act(() => result.current.dispatch({ type: 'PRUNE_SELECTION', visible: nodePositions }));
    expect([...result.current.state.selection].sort()).toEqual([A, B].sort());
    const before = result.current.state;
    act(() => result.current.dispatch({ type: 'PRUNE_SELECTION', visible: nodePositions }));
    expect(result.current.state).toBe(before);
  });
});

describe('edge mode', () => {
  it('starts in the mode it is given and toggles provenance only when the host supplies it', () => {
    const { result } = renderHook(() => useGraphExplorerState('provenance'));
    expect(result.current.state.edgeMode).toBe('provenance');
    act(() => result.current.dispatch({ type: 'CYCLE_EDGE_MODE', hasProvenance: true }));
    expect(result.current.state.edgeMode).toBe('default');
    act(() => result.current.dispatch({ type: 'CYCLE_EDGE_MODE', hasProvenance: true }));
    expect(result.current.state.edgeMode).toBe('provenance');
    act(() => result.current.dispatch({ type: 'CYCLE_EDGE_MODE', hasProvenance: false }));
    expect(result.current.state.edgeMode).toBe('default');
    act(() => result.current.dispatch({ type: 'CYCLE_EDGE_MODE', hasProvenance: false }));
    expect(result.current.state.edgeMode).toBe('default');
  });
});
