// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { transactionReference } from '../../../../Core/Workspace/entityReferences';
import type { GraphFilters } from '../../../../Core/Workspace/view';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { useEntitySelection } from '../../Selection/useEntitySelection';
import { useGraphProjection } from './useGraphProjection';

afterEach(cleanup);

const a = 'a'.repeat(64);
const b = 'b'.repeat(64);
function fixture(): Workspace {
  const workspace = createWorkspace('Synthetic entities', 'testnet4');
  for (const txid of [a, b])
    workspace.chainData.transactions[txid] = {
      txid,
      vin: [{ coinbase: '00' }],
      vout: [{ n: 0, value: 1, scriptPubKey: {} }],
    };
  workspace.view.graphNodeIds = [transactionReference(a), transactionReference(b)];
  workspace.view.hiddenNodeIds = [transactionReference(b)];
  return workspace;
}

function project(workspace: Workspace, graphFilters: GraphFilters = {}) {
  return renderHook(() =>
    useGraphProjection({
      activeWorkspace: workspace,
      graphFilters,
      selectedId: undefined,
      selection: useEntitySelection(workspace.id),
    }),
  ).result.current;
}
const ids = (nodes: { id: string }[]) => nodes.map((node) => node.id);

it('lists shown workspace entities by default and hidden ones only on request', () => {
  const workspace = fixture();
  const shown = project(workspace);
  expect(ids(shown.visibleGraph.nodes)).toEqual([transactionReference(a)]);
  expect(ids(shown.entityNodes)).toEqual([transactionReference(a)]);
  expect(shown.hiddenCount).toBe(1);

  const hidden = project({ ...workspace, view: { ...workspace.view, entityVisibility: 'hidden' } });
  expect(ids(hidden.entityNodes)).toEqual([transactionReference(b)]);

  // The legacy value names the default listing
  const legacy = project({
    ...workspace,
    view: { ...workspace.view, entityVisibility: 'visible' },
  });
  expect(legacy.entityVisibility).toBe('graph');
  expect(ids(legacy.entityNodes)).toEqual([transactionReference(a)]);
});

it('scopes the listed entities with the filters', () => {
  const workspace = { ...fixture(), view: { ...fixture().view, hiddenNodeIds: [] } };
  expect(ids(project(workspace).visibleGraph.nodes)).toHaveLength(2);
  const isolated = project(workspace, { includeIds: [transactionReference(b)] });
  expect(ids(isolated.visibleGraph.matchedNodes)).toEqual([transactionReference(b)]);
});
