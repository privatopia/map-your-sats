import type { GraphData, GraphNode } from '../../GraphState/types';
import type { Workspace } from '../../../../Core/Workspace/workspace';

export const EMPTY_GRAPH_ANNOTATIONS: Workspace['annotations']['entities'] = {};

interface Inputs {
  graph: GraphData;
  annotations: Workspace['annotations']['entities'];
}

/**
 * Entity labels with the user's label and icon applied, for the Inspector and the Entities list.
 * One bounded derived cache per displayed workspace. Returned maps and nodes are immutable
 * snapshots, including when React abandons or replays a render.
 */
export class GraphMetadataProjection {
  private previous?: Inputs;
  private nodes = new Map<string, GraphNode>();
  private value: ReadonlyMap<string, GraphNode> = new Map();

  project(
    graph: GraphData,
    annotations: Workspace['annotations']['entities'] = EMPTY_GRAPH_ANNOTATIONS,
  ): ReadonlyMap<string, GraphNode> {
    const before = this.previous;
    const structuralChange = before?.graph !== graph;
    if (structuralChange) this.nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    const candidates = new Set<string>();
    if (structuralChange) for (const id of this.nodes.keys()) candidates.add(id);
    else if (before.annotations !== annotations)
      for (const id of new Set([...Object.keys(before.annotations), ...Object.keys(annotations)])) {
        const old = before.annotations[id];
        const annotation = annotations[id];
        if (
          (old?.label ?? '') !== (annotation?.label ?? '') ||
          (old?.icon ?? '') !== (annotation?.icon ?? '')
        )
          candidates.add(id);
      }
    const previous = structuralChange ? new Map<string, GraphNode>() : this.value;
    let labeledNodes: Map<string, GraphNode> | undefined;
    for (const id of candidates) {
      const node = this.nodes.get(id);
      if (!node) continue;
      const annotation = annotations[id];
      const text = annotation?.label || node.label;
      const label = annotation?.icon ? `${annotation.icon} ${text}` : text;
      const oldNode = previous.get(id) ?? node;
      if (oldNode.label !== label) {
        labeledNodes ??= new Map(previous);
        if (label === node.label) labeledNodes.delete(id);
        else labeledNodes.set(id, { ...node, label });
      }
    }
    if (structuralChange || labeledNodes) this.value = labeledNodes ?? previous;
    this.previous = { graph, annotations };
    return this.value;
  }
}
