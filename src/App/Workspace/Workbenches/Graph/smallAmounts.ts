import type { GraphData } from '../../GraphState/types';

export const SMALL_AMOUNT_PRESETS = [
  0, 546, 10_000, 100_000, 1_000_000, 10_000_000, 100_000_000,
] as const;

/** A presentation preference, not a script-dependent relay policy or ownership signal. */
export function isSmallAmount(value: number | undefined, threshold = 0): boolean {
  return threshold > 0 && value !== undefined && value <= threshold;
}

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
