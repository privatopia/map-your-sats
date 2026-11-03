import type { GraphData } from '../../GraphState/types';

/** Hide isolated transaction/address scaffolding while an amount filter is active. */
export function omitAmountOrphans<T extends GraphData>(graph: T, selectedId?: string): T {
  const ids = new Set(graph.nodes.map((node) => node.id));
  const links = graph.links.filter((link) => ids.has(link.source) && ids.has(link.target));
  const incident = new Set(links.flatMap((link) => [link.source, link.target]));
  return {
    ...graph,
    nodes: graph.nodes.filter(
      (node) => node.kind === 'output' || node.id === selectedId || incident.has(node.id),
    ),
    links,
  };
}
