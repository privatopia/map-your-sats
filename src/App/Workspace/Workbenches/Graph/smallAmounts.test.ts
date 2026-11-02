import { describe, expect, it } from 'vitest';
import { isSmallAmount, omitAmountOrphans } from './smallAmounts';
import { filterGraph } from './Filters/graphFilters';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { parseWorkspace } from '../../../../Core/Workspace/Persistence';
import type { GraphData } from '../../GraphState/types';

const graph: GraphData = {
  nodes: [
    { id: 'tx:a', kind: 'transaction', label: 'Transaction', value: 546 },
    { id: 'out:a:0', kind: 'output', label: 'Zero', value: 0 },
    { id: 'out:a:1', kind: 'output', label: 'Small', value: 300, address: 'example' },
    { id: 'tx:b', kind: 'transaction', label: 'Detached' },
    { id: 'addr:example', kind: 'address', label: 'Address', address: 'example' },
  ],
  links: [
    { id: 'zero', source: 'tx:a', target: 'out:a:0', kind: 'creates' },
    { id: 'small', source: 'tx:a', target: 'out:a:1', kind: 'creates' },
    { id: 'address', source: 'out:a:1', target: 'addr:example', kind: 'address' },
  ],
};
const ids = (value: GraphData) => value.nodes.map((node) => node.id);

describe('amount presentation', () => {
  it('treats amounts at or below the threshold as small and keeps unknown values', () => {
    expect(isSmallAmount(546, 546)).toBe(true);
    expect(isSmallAmount(547, 546)).toBe(false);
    expect(isSmallAmount(undefined, 546)).toBe(false);
    expect(isSmallAmount(0, 0)).toBe(false);
  });

  it('drops orphan scaffolding after an amount filter but keeps outputs and the selection', () => {
    const filtered = filterGraph(graph, { minSats: 100 });
    expect(ids(filtered)).not.toContain('out:a:0');
    expect(ids(omitAmountOrphans(filtered))).toEqual(['tx:a', 'out:a:1']);
    expect(ids(omitAmountOrphans(graph))).not.toContain('tx:b');
    expect(ids(omitAmountOrphans(graph, 'tx:b'))).toContain('tx:b');
  });

  it('persists and validates the flow amount threshold', () => {
    const workspace = createWorkspace('Amount filter', 'mainnet');
    expect(parseWorkspace(workspace).view.flowAmountThreshold).toBeUndefined();
    for (const value of [0, 546, 1234])
      expect(
        parseWorkspace({ ...workspace, view: { ...workspace.view, flowAmountThreshold: value } })
          .view.flowAmountThreshold,
      ).toBe(value);
    for (const value of [-1, 0.5, '546', Infinity])
      expect(() =>
        parseWorkspace({ ...workspace, view: { ...workspace.view, flowAmountThreshold: value } }),
      ).toThrow();
  });
});
