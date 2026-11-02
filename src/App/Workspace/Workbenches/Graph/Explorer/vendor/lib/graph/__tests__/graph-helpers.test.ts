// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// The addLayersToNodes and smart-start tests are not ported: that seeding path is not vendored.
import { describe, it, expect } from 'vitest';
import { cascadeRemoveUnreachable } from '../graph-helpers';
import type { GraphNode } from '../graph-reducer';
import { makeTx } from '../../../test/tx-factory';

const id = (c: string) => c.repeat(64);
const ROOT = id('0');

describe('cascadeRemoveUnreachable', () => {
  const n = (txid: string, extra: Partial<GraphNode> = {}): [string, GraphNode] => [
    txid,
    { txid, tx: makeTx({ txid }), depth: 0, ...extra },
  ];

  it('keeps nodes reachable from any root through either edge direction', () => {
    const nodes = new Map<string, GraphNode>([
      n(ROOT),
      n(id('1'), { childEdge: { toTxid: ROOT, inputIndex: 0 } }),
      n(id('2'), { childEdge: { toTxid: id('1'), inputIndex: 0 } }),
      n(id('c'), { parentEdge: { fromTxid: ROOT, outputIndex: 0 } }),
      n(id('r')),
      n(id('x'), { parentEdge: { fromTxid: id('r'), outputIndex: 0 } }),
      n(id('o'), { parentEdge: { fromTxid: id('gone'), outputIndex: 0 } }),
    ]);
    cascadeRemoveUnreachable(nodes, new Set([ROOT, id('r'), id('missing')]));
    expect([...nodes.keys()].sort()).toEqual(
      [ROOT, id('1'), id('2'), id('c'), id('r'), id('x')].sort(),
    );
  });

  it('removes everything when no root is present', () => {
    const nodes = new Map<string, GraphNode>([n(id('1')), n(id('2'))]);
    cascadeRemoveUnreachable(nodes, new Set([ROOT]));
    expect(nodes.size).toBe(0);
  });
});
