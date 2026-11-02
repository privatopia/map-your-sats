// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
/**
 * Pure helper functions for graph node/edge manipulation.
 *
 * Upstream's trace-layer seeding (addLayersToNodes) is removed: it ranked nodes with the
 * relevance and change-detection heuristics, which are not vendored.
 */

/** The edge fields cascade removal reads (structural, so this module does not import the reducer). */
interface LinkedNode {
  parentEdge?: { fromTxid: string };
  childEdge?: { toTxid: string };
}

// ---- Cascade removal -------------------------------------------------------

/**
 * Remove unreachable nodes after deleting a node from the graph.
 * Uses BFS from root nodes to find all reachable nodes, then prunes the rest.
 */
export function cascadeRemoveUnreachable(
  nodes: Map<string, LinkedNode>,
  rootTxids: Set<string>,
): void {
  // Build adjacency index (O(n)), then BFS from roots (O(n)).
  const neighbors = new Map<string, string[]>();
  for (const [nid, n] of nodes) {
    if (n.parentEdge) {
      const from = n.parentEdge.fromTxid;
      const arr = neighbors.get(from);
      if (arr) arr.push(nid);
      else neighbors.set(from, [nid]);
    }
    if (n.childEdge) {
      const to = n.childEdge.toTxid;
      const arr = neighbors.get(to);
      if (arr) arr.push(nid);
      else neighbors.set(to, [nid]);
    }
  }

  // BFS from roots to find all reachable nodes
  const reachable = new Set<string>();
  const queue: string[] = [];
  for (const rtxid of rootTxids) {
    if (nodes.has(rtxid)) {
      reachable.add(rtxid);
      queue.push(rtxid);
    }
  }
  while (queue.length > 0) {
    const cur = queue.pop()!;
    const adj = neighbors.get(cur);
    if (!adj) continue;
    for (const nid of adj) {
      if (reachable.has(nid)) continue;
      reachable.add(nid);
      queue.push(nid);
    }
  }

  // Remove unreachable nodes
  // Deleting the current key while iterating a Map is safe
  for (const nid of nodes.keys()) {
    if (!reachable.has(nid)) nodes.delete(nid);
  }
}
