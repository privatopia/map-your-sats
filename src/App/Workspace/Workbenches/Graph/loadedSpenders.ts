import type { GraphLink, GraphNode } from '../../GraphState/types';

/**
 * Loaded spending transactions of each output, from the observed links of the workspace graph.
 * Reused by connection scans and output navigation without rescanning workspace payloads.
 */
export function indexLoadedSpenders(graph: {
  nodes: GraphNode[];
  links: GraphLink[];
}): ReadonlyMap<string, readonly string[]> {
  const kinds = new Map(graph.nodes.map((node) => [node.id, node.kind]));
  const spenders = new Map<string, string[]>();
  for (const link of graph.links) {
    if (link.kind !== 'spends') continue;
    if (kinds.get(link.target) !== 'transaction' || kinds.get(link.source) !== 'output') continue;
    const ids = spenders.get(link.source) ?? [];
    ids.push(link.target.slice(3));
    spenders.set(link.source, ids);
  }
  return spenders;
}
