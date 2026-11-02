import { describe, expect, it } from 'vitest';
import { GraphMetadataProjection, EMPTY_GRAPH_ANNOTATIONS } from './graphMetadata';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { fullGraphMembershipEvidence } from '../../GraphState/graphMembership';
import { filterGraph } from './Filters/graphFilters';
import { sortEntities } from './EntitiesPanel/entitySort';
import type { Annotation } from '../../../../Core/Workspace/Annotations/annotations';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import type { GraphData } from '../../GraphState/types';

const id = '1'.repeat(64);
const transaction = `tx:${id}`;
const output = `out:${id}:0`;
const address = 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el';
const blank: Annotation = { label: '', icon: '', note: '', bookmarked: false };
function setup() {
  const workspace = createWorkspace('Metadata fixture', 'mainnet');
  workspace.chainData.transactions[id] = {
    txid: id,
    vin: [{ coinbase: '00' }],
    vout: [{ n: 0, value: 1, scriptPubKey: { address } }],
  };
  const graph = fullGraphMembershipEvidence({
    ...workspace,
    annotations: { ...workspace.annotations, entities: EMPTY_GRAPH_ANNOTATIONS },
  });
  const cache = new GraphMetadataProjection();
  return {
    workspace,
    graph,
    cache,
    project: (w: Workspace) => cache.project(graph, w.annotations.entities),
  };
}
const labelGraph = (
  graph: GraphData,
  labeled: ReadonlyMap<string, GraphData['nodes'][number]>,
) => ({
  ...graph,
  nodes: graph.nodes.map((node) => labeled.get(node.id) ?? node),
});

describe('graph metadata projection', () => {
  it('keeps labels unchanged for bookmark and note edits, while metadata filters stay accurate', () => {
    const { workspace, graph, project } = setup();
    const initial = project(workspace);
    const edited = {
      ...workspace,
      annotations: {
        ...workspace.annotations,
        entities: { [output]: { ...blank, bookmarked: true, note: 'review later' } },
      },
    };
    expect(project(edited)).toBe(initial);
    expect(
      filterGraph(graph, { bookmarkedOnly: true }, edited.annotations.entities).matchedNodes.map(
        (n) => n.id,
      ),
    ).toEqual([output]);
    expect(project(workspace)).toBe(initial);
  });

  it('applies labels and icons, preserving label sorting, icon search, clearing and replayed renders', () => {
    const { workspace, graph, project } = setup();
    project(workspace);
    const edited = {
      ...workspace,
      annotations: {
        ...workspace.annotations,
        entities: {
          [transaction]: { ...blank, label: 'Zebra' },
          [output]: { ...blank, label: 'Apple', icon: '★' },
        },
      },
    };
    const changed = project(edited);
    expect(changed.has(`addr:${address}`)).toBe(false);
    const displayed = labelGraph(graph, changed);
    expect(displayed.nodes.find((n) => n.id === output)?.label).toBe('★ Apple');
    expect(
      sortEntities(
        displayed.nodes.filter((n) => n.kind !== 'address'),
        'label',
      ).map((n) => n.id),
    ).toEqual([output, transaction]);
    expect(
      filterGraph(graph, { query: '★ Apple' }, edited.annotations.entities).matchedNodes.map(
        (n) => n.id,
      ),
    ).toEqual([output]);
    const cleared = project(workspace);
    expect(cleared.size).toBe(0);
    // Older snapshots must remain valid after later and abandoned projections.
    expect(changed.get(output)?.label).toBe('★ Apple');
    expect(project(edited).get(output)?.label).toBe('★ Apple');
  });

  it('drops old node metadata when graph evidence changes', () => {
    const { workspace, graph, cache, project } = setup();
    project({
      ...workspace,
      annotations: {
        ...workspace.annotations,
        entities: { [output]: { ...blank, label: 'Old output' } },
      },
    });
    expect(cache.project({ nodes: [], links: [] }, workspace.annotations.entities).size).toBe(0);
    expect(cache.project(graph, workspace.annotations.entities).get(output)).toBeUndefined();
  });
});
