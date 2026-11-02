// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { SVG_COLORS } from '../shared/svgConstants';
import { changeMarkedColor } from '../../../lib/palette';
import { DUST_THRESHOLD } from '../../../lib/constants';
import { getScriptTypeColor, getScriptTypeDash, getEdgeThickness } from './scriptStyles';
import type { LayoutEdge, PortPositionMap } from './types';
import type { GraphEdgeStyle } from '../../../../explorerContract';

// ─── Types for extracted helpers ─────────────────────────────────

/** Pre-computed per-edge script info (type + value). */
export interface EdgeScriptInfo {
  scriptType: string;
  value: number;
}

/** Fully resolved stroke styles for rendering a single edge. */
export interface EdgeStrokeStyle {
  strokeColor: string;
  strokeOpacity: number;
  strokeWidth: number;
  dashArray: string | undefined;
  markerEnd: string | undefined;
  markerStart: string | undefined;
  /** Provider tooltip text for the edge (provenance mode), if any. */
  title?: string;
}

// ─── Core edge path helpers ──────────────────────────────────────

type Point = { x: number; y: number };

/**
 * A smooth path through `points`: level stretches are straight, and each change of height is a
 * curve with horizontal tangents at both ends, so it stays between its two points.
 */
export function routedPath(points: readonly Point[]): string {
  const [first, ...rest] = points;
  if (!first) return '';
  let d = `M${first.x},${first.y}`;
  let prev = first;
  for (const p of rest) {
    if (Math.abs(p.y - prev.y) < 0.5) d += ` L${p.x},${p.y}`;
    else {
      const mx = (prev.x + p.x) / 2;
      d += ` C${mx},${prev.y} ${mx},${p.y} ${p.x},${p.y}`;
    }
    prev = p;
  }
  return d;
}

/** The routed path of an edge between the given endpoints, drawn in the edge's direction. */
function routedEdgePath(
  edge: LayoutEdge,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): string | undefined {
  if (!edge.route?.length) return undefined;
  const points = [{ x: x1, y: y1 }, ...edge.route, { x: x2, y: y2 }];
  return routedPath(edge.isBackward ? points.reverse() : points);
}

/**
 * Where an edge's label goes: the middle of its direct curve, or for a routed edge the middle of
 * a stretch between columns, where no box can be.
 */
export function edgeMidpoint(edge: LayoutEdge): Point {
  if (!edge.route?.length) return { x: (edge.x1 + edge.x2) / 2, y: (edge.y1 + edge.y2) / 2 };
  const points = [{ x: edge.x1, y: edge.y1 }, ...edge.route, { x: edge.x2, y: edge.y2 }];
  // Stretches between columns start at even indices (the odd ones cross a column)
  const gaps = Math.floor(points.length / 2);
  const i = 2 * Math.floor(gaps / 2);
  const a = points[i]!;
  const b = points[Math.min(i + 1, points.length - 1)]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Build a cubic bezier SVG path for an edge. */
export function edgePath(edge: LayoutEdge): string {
  const routed = routedEdgePath(edge, edge.x1, edge.y1, edge.x2, edge.y2);
  if (routed) return routed;
  const midX = (edge.x1 + edge.x2) / 2;
  return edge.isBackward
    ? `M${edge.x2},${edge.y2} C${midX},${edge.y2} ${midX},${edge.y1} ${edge.x1},${edge.y1}`
    : `M${edge.x1},${edge.y1} C${midX},${edge.y1} ${midX},${edge.y2} ${edge.x2},${edge.y2}`;
}

/**
 * Build a port-aware edge path. When source or dest is expanded and has port positions,
 * the edge connects to the specific port y-position instead of the node center.
 */
export function portAwareEdgePath(
  edge: LayoutEdge,
  portPositions: PortPositionMap,
  graphNodes: Map<string, { tx: { vin: Array<{ txid: string; vout: number }> } }>,
): string {
  let { x1, y1, x2, y2 } = edge;

  // Check if the source (fromTxid) is expanded and has output port positions
  if (edge.outputIndices?.length) {
    const outIdx = edge.outputIndices[0];
    const portPos = portPositions.get(`${edge.fromTxid}:output:${outIdx}`);
    if (portPos) {
      x1 = portPos.x;
      y1 = portPos.y;
    }
  }

  // Check if the dest (toTxid) is expanded and has input port positions
  const destNode = graphNodes.get(edge.toTxid);
  if (destNode) {
    for (const [i, vin] of destNode.tx.vin.entries()) {
      if (vin.txid === edge.fromTxid && edge.outputIndices?.includes(vin.vout)) {
        const portPos = portPositions.get(`${edge.toTxid}:input:${i}`);
        if (portPos) {
          x2 = portPos.x;
          y2 = portPos.y;
          break;
        }
      }
    }
  }

  const routed = routedEdgePath(edge, x1, y1, x2, y2);
  if (routed) return routed;
  const cpOffset = Math.max(Math.abs(x2 - x1) * 0.4, 40);

  if (edge.isBackward) {
    return `M${x2},${y2} C${x2 + cpOffset},${y2} ${x1 - cpOffset},${y1} ${x1},${y1}`;
  }
  return `M${x1},${y1} C${x1 + cpOffset},${y1} ${x2 - cpOffset},${y2} ${x2},${y2}`;
}

// ─── Consolidation path computation ──────────────────────────────

/**
 * Build one bezier path per output port for consolidation edges
 * (edges where multiple outputs from one tx flow into another).
 * Returns an empty array when the edge is not a consolidation with port routing.
 */
export function buildConsolidationPaths(
  edge: LayoutEdge,
  portPositions: PortPositionMap,
  nodes: Map<string, { tx: { vin: Array<{ txid: string; vout: number }> } }>,
): string[] {
  if (!edge.outputIndices || edge.outputIndices.length < 2) return [];

  const destNode = nodes.get(edge.toTxid);
  let destX = edge.x2;
  let destY = edge.y2;
  if (destNode) {
    for (const [i, vin] of destNode.tx.vin.entries()) {
      if (vin.txid === edge.fromTxid && edge.outputIndices.includes(vin.vout)) {
        const pp = portPositions.get(`${edge.toTxid}:input:${i}`);
        if (pp) {
          destX = pp.x;
          destY = pp.y;
          break;
        }
      }
    }
  }

  const paths: string[] = [];
  for (const outIdx of edge.outputIndices) {
    const portPos = portPositions.get(`${edge.fromTxid}:output:${outIdx}`);
    const srcX = portPos?.x ?? edge.x1;
    const srcY = portPos?.y ?? edge.y1;
    const routed = routedEdgePath(edge, srcX, srcY, destX, destY);
    if (routed) {
      paths.push(routed);
      continue;
    }
    const cpOffset = Math.max(Math.abs(destX - srcX) * 0.4, 40);
    paths.push(
      edge.isBackward
        ? `M${destX},${destY} C${destX + cpOffset},${destY} ${srcX - cpOffset},${srcY} ${srcX},${srcY}`
        : `M${srcX},${srcY} C${srcX + cpOffset},${srcY} ${destX - cpOffset},${destY} ${destX},${destY}`,
    );
  }
  return paths;
}

// ─── Stroke style computation ────────────────────────────────────

interface StrokeContext {
  edge: LayoutEdge;
  edgeKey: string;
  scriptInfo: EdgeScriptInfo | undefined;
  maxEdgeValue: number;
  changeOutputs: Set<string> | undefined;
  hoveredNode: string | null;
  hoveredEdges: Set<string> | null;
  hoveredEdgeKey: string | null;
  focusSpotlight: { nodes: Set<string>; edges: Set<string> } | null;
  /**
   * Provider style (GraphStyleProvider.edgeStyle) for this edge. Callers pass it only while
   * provenance colouring is active; each field it sets overrides the explorer's own value.
   */
  provenance?: Partial<GraphEdgeStyle>;
}

/**
 * Compute fully resolved stroke styles (color, opacity, width, dash, markers)
 * for a single edge given all relevant context. Upstream's linkability and
 * entropy modes are removed; the provenance style takes their place.
 */
export function computeEdgeStroke(ctx: StrokeContext): EdgeStrokeStyle {
  const {
    edge,
    edgeKey,
    scriptInfo,
    maxEdgeValue,
    changeOutputs,
    hoveredNode,
    hoveredEdges,
    hoveredEdgeKey,
    focusSpotlight,
    provenance,
  } = ctx;
  const isConsolidation = edge.consolidationCount >= 2;
  const isHoveredViaNode = hoveredEdges?.has(edgeKey) ?? false;
  const isHoveredDirect = hoveredEdgeKey === edgeKey;
  const isHovered = isHoveredViaNode || isHoveredDirect;
  const isDimmedByHover = !!hoveredNode && !isHoveredViaNode;

  const scriptColor = scriptInfo ? getScriptTypeColor(scriptInfo.scriptType) : null;
  const scriptDash = scriptInfo ? getScriptTypeDash(scriptInfo.scriptType) : undefined;
  const scriptThickness = scriptInfo ? getEdgeThickness(scriptInfo.value, maxEdgeValue) : undefined;

  const isChangeMarked =
    changeOutputs && edge.outputIndices?.some((oi) => changeOutputs.has(`${edge.fromTxid}:${oi}`));
  const isDust = scriptInfo && scriptInfo.value > 0 && scriptInfo.value <= DUST_THRESHOLD;

  const strokeColor =
    provenance?.color ??
    (isChangeMarked
      ? changeMarkedColor()
      : isConsolidation
        ? SVG_COLORS.critical
        : (scriptColor ?? SVG_COLORS.muted));

  const baseOpacity = isChangeMarked ? 0.8 : isConsolidation ? 0.6 : scriptColor ? 0.55 : 0.45;
  let strokeOpacity = provenance?.opacity ?? baseOpacity;
  let strokeWidth =
    provenance?.width ?? (isChangeMarked ? 3 : isConsolidation ? 2.5 : (scriptThickness ?? 1.5));

  // Dust edges: visible but distinct (dashed, reduced opacity)
  let dustDash: string | undefined;
  if (isDust && !provenance && !isChangeMarked) {
    strokeOpacity = 0.3;
    strokeWidth = Math.min(strokeWidth, 1.5);
    dustDash = '2 2';
  }

  if (isHovered) {
    strokeOpacity = Math.max(strokeOpacity, isConsolidation ? 0.9 : 0.7);
    strokeWidth = Math.max(strokeWidth, isConsolidation ? 3.5 : 2.5);
  }

  // Focus spotlight: dim edges not connected to expanded node
  if (focusSpotlight && !focusSpotlight.edges.has(edgeKey)) strokeOpacity = 0.06;
  else if (isDimmedByHover) strokeOpacity = isConsolidation ? 0.2 : 0.1;

  let markerEnd: string | undefined;
  let markerStart: string | undefined;
  if (edge.isBackward) {
    markerStart = isConsolidation
      ? 'url(#arrow-graph-consolidation-start)'
      : 'url(#arrow-graph-start)';
  } else {
    markerEnd = isConsolidation ? 'url(#arrow-graph-consolidation)' : 'url(#arrow-graph)';
  }

  // An empty provider dash means solid
  const providerDash = provenance?.dash === undefined ? undefined : provenance.dash || undefined;

  return {
    strokeColor,
    strokeOpacity,
    strokeWidth,
    dashArray:
      provenance?.dash !== undefined ? providerDash : (dustDash ?? scriptDash ?? undefined),
    markerEnd,
    markerStart,
    title: provenance?.title,
  };
}

/** Port mode bundles this many or more parallel outputs of one tx into one child. */
export const BUNDLE_MIN_OUTPUTS = 3;

/** A bundled parallel-output edge: its badge position, outputs, and whether the user split it. */
export interface EdgeBundle {
  key: string;
  x: number;
  y: number;
  vouts: number[];
  expanded: boolean;
}

/** Average port position over `keys`, or null when none of them is laid out. */
function portCentroid(
  keys: string[],
  portPositions: PortPositionMap,
): { x: number; y: number } | null {
  const pts = keys.flatMap((k) => portPositions.get(k) ?? []);
  if (pts.length === 0) return null;
  return { x: pts[0]!.x, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
}

/**
 * Resolve the primary SVG path for an edge, considering port routing and consolidation.
 * Also returns any extra consolidation paths when applicable. With ports shown,
 * 3+ parallel outputs into one child draw as one bundled bezier (port-group
 * midpoint to child) plus a badge, unless the pair is in `unbundledPairs`.
 */
export function resolveEdgePaths(
  edge: LayoutEdge,
  expandedNodeTxid: string | null | undefined,
  portPositions: PortPositionMap,
  nodes: Map<string, { tx: { vin: Array<{ txid: string; vout: number }> } }>,
  unbundledPairs?: Set<string>,
): { primary: string; extraConsolidation: string[]; bundle?: EdgeBundle } {
  const hasPortRouting =
    expandedNodeTxid && (edge.fromTxid === expandedNodeTxid || edge.toTxid === expandedNodeTxid);
  const isConsolidationWithPorts =
    hasPortRouting &&
    edge.consolidationCount >= 2 &&
    edge.outputIndices &&
    edge.outputIndices.length >= 2;

  if (isConsolidationWithPorts && edge.outputIndices!.length >= BUNDLE_MIN_OUTPUTS) {
    const vouts = edge.outputIndices!;
    const key = `${edge.fromTxid}->${edge.toTxid}`;
    const src = portCentroid(
      vouts.map((o) => `${edge.fromTxid}:output:${o}`),
      portPositions,
    ) ?? { x: edge.x1, y: edge.y1 };
    const destVins =
      nodes
        .get(edge.toTxid)
        ?.tx.vin.flatMap((v, i) =>
          v.txid === edge.fromTxid && vouts.includes(v.vout) ? [`${edge.toTxid}:input:${i}`] : [],
        ) ?? [];
    const dst = portCentroid(destVins, portPositions) ?? { x: edge.x2, y: edge.y2 };
    const mid = edge.route?.length
      ? edgeMidpoint(edge)
      : { x: (src.x + dst.x) / 2, y: (src.y + dst.y) / 2 };
    const bundle: EdgeBundle = {
      key,
      x: mid.x,
      y: mid.y,
      vouts,
      expanded: !!unbundledPairs?.has(key),
    };
    if (!bundle.expanded) {
      const routed = routedEdgePath(edge, src.x, src.y, dst.x, dst.y);
      if (routed) return { primary: routed, extraConsolidation: [], bundle };
      const cp = Math.max(Math.abs(dst.x - src.x) * 0.4, 40);
      const primary = edge.isBackward
        ? `M${dst.x},${dst.y} C${dst.x + cp},${dst.y} ${src.x - cp},${src.y} ${src.x},${src.y}`
        : `M${src.x},${src.y} C${src.x + cp},${src.y} ${dst.x - cp},${dst.y} ${dst.x},${dst.y}`;
      return { primary, extraConsolidation: [], bundle };
    }
    const paths = buildConsolidationPaths(edge, portPositions, nodes);
    return { primary: paths[0] ?? edgePath(edge), extraConsolidation: paths.slice(1), bundle };
  }

  if (isConsolidationWithPorts) {
    const consolidationPaths = buildConsolidationPaths(edge, portPositions, nodes);
    return {
      primary: consolidationPaths[0] ?? edgePath(edge),
      extraConsolidation: consolidationPaths.slice(1),
    };
  }

  const primary = hasPortRouting ? portAwareEdgePath(edge, portPositions, nodes) : edgePath(edge);

  return { primary, extraConsolidation: [] };
}
