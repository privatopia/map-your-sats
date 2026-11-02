// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useGraphExplorerState, activePositionOverrides } from '../useGraphExplorerState';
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
// Depth order A, B, C; chronological order C, A, B
const nodes = new Map(
  [node(A, 200, 0), node(B, 300, 1, A), node(C, 100, 2)].map((n) => [n.txid, n]),
);

// Hops positions (seeds or drags). Upstream restores these from a saved graph; saving is not
// vendored, so they are dragged into place.
function setup() {
  const hook = renderHook(() => useGraphExplorerState());
  act(() => {
    hook.result.current.handleNodePositionChange(B, 900, 500);
    hook.result.current.handleNodePositionChange(C, 10, 700);
  });
  const lay = () => {
    const s = hook.result.current.state;
    return layoutGraph(
      nodes,
      A,
      ALL,
      undefined,
      null,
      false,
      activePositionOverrides(s),
      s.layoutMode,
    );
  };
  const xOf = (txid: string) => lay().nodePositions.get(txid)!.x;
  return { ...hook, lay, xOf };
}

describe('per-mode position overrides', () => {
  it('a graph with hops overrides lays out in hops at those positions', () => {
    const { result, lay } = setup();
    expect(result.current.state.layoutMode).toBe('hops');
    const pos = lay().nodePositions;
    expect(pos.get(B)).toMatchObject({ x: 900, y: 500 });
    expect(pos.get(C)).toMatchObject({ x: 10, y: 700 });
  });

  it('switching that graph to time puts every node in its time column', () => {
    const { result, lay, xOf } = setup();
    act(() => result.current.dispatch({ type: 'TOGGLE_LAYOUT_MODE' }));
    const cols = lay().timeColumns!;
    expect(cols.map((c) => c.height)).toEqual([100, 200, 300]);
    expect([xOf(C), xOf(A), xOf(B)]).toEqual(cols.map((c) => c.x));
    // Back in hops, the saved positions are untouched
    act(() => result.current.dispatch({ type: 'TOGGLE_LAYOUT_MODE' }));
    expect(xOf(B)).toBe(900);
  });

  it('a time-mode drag stays in time mode, is dropped on switching to hops, and is never saved', () => {
    const { result, xOf } = setup();
    act(() => result.current.dispatch({ type: 'TOGGLE_LAYOUT_MODE' }));
    act(() => result.current.handleNodePositionChange(A, 1234, 56));
    expect(xOf(A)).toBe(1234);
    // The saved (hops) map, which the toolbar serializes, never sees it
    expect(result.current.state.nodePositionOverrides.has(A)).toBe(false);

    act(() => result.current.dispatch({ type: 'TOGGLE_LAYOUT_MODE' }));
    expect(result.current.state.layoutMode).toBe('hops');
    expect(activePositionOverrides(result.current.state).has(A)).toBe(false);
    act(() => result.current.dispatch({ type: 'TOGGLE_LAYOUT_MODE' }));
    expect(activePositionOverrides(result.current.state).size).toBe(0);
  });

  it('a hops drag goes to the saved map', () => {
    const { result } = setup();
    act(() => result.current.handleNodePositionChange(A, 5, 6));
    expect(result.current.state.nodePositionOverrides.get(A)).toEqual({ x: 5, y: 6 });
  });

  it('reset clears both maps and the bundle toggles', () => {
    const { result } = setup();
    act(() => {
      result.current.dispatch({ type: 'TOGGLE_BUNDLE', key: 'a->b' });
      result.current.dispatch({ type: 'TOGGLE_LAYOUT_MODE' });
      result.current.handleNodePositionChange(A, 1, 1);
      result.current.dispatch({ type: 'RESET_VIEW' });
    });
    const s = result.current.state;
    expect([
      s.nodePositionOverrides.size,
      s.timePositionOverrides.size,
      s.unbundledPairs.size,
    ]).toEqual([0, 0, 0]);
  });
});

describe('selection follows visibility', () => {
  it('drops selected nodes the layout left out, keeping the state when nothing changes', () => {
    const { result } = setup();
    act(() => {
      for (const t of [A, B, C]) result.current.dispatch({ type: 'TOGGLE_SELECTED', txid: t });
    });
    // C is isolated away (any exclusion: filters, hides and isolate all reach the layout this way)
    const { nodePositions } = layoutGraph(
      nodes,
      A,
      ALL,
      undefined,
      null,
      false,
      undefined,
      'hops',
      new Set([C]),
    );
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
