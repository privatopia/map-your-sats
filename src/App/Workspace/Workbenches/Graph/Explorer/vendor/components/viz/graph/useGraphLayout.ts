// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { useMemo } from 'react';
import { layoutGraph } from './layout';
import type { TimelineLayout } from './timelineLayout';
import { buildPortPositionMap, portView, type PortView } from './portLayout';
import { computeFocusSpotlight } from './focusSpotlight';
import type { GraphNode, LayoutNode, LayoutEdge, NodeFilter, PortPositionMap } from './types';
import type { FocusSpotlight } from './focusSpotlight';
import type {
  CompactRecords,
  GraphEdgeStyle,
  GraphEndpoints,
  GraphOpenEnd,
  GraphStyleProvider,
} from '../../../../explorerContract';

interface UseGraphLayoutParams {
  compact?: boolean;
  compactRecords?: CompactRecords;
  nodes: Map<string, GraphNode>;
  rootTxid: string;
  filter: NodeFilter;
  rootTxids?: Set<string>;
  expandedNodeTxid?: string | null;
  nodePositionOverrides?: Map<string, { x: number; y: number }>;
  /** Injected provenance styling; edge styles are resolved only while `provenanceEdges` is on. */
  styleProvider?: GraphStyleProvider;
  /** GraphStyleProvider.version; a change recomputes the edge styles. */
  styleVersion?: number;
  provenanceEdges?: boolean;
  hoveredNode: string | null;
  excludedTxids?: ReadonlySet<string>;
  /** The open node lists all of its ports instead of three per side. */
  allPorts?: boolean;
}

interface UseGraphLayoutResult {
  layoutNodes: LayoutNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
  nodePositions: Map<string, { x: number; y: number; w: number; h: number }>;
  portPositions: PortPositionMap;
  maxEdgeValue: number;
  edgeScriptInfo: Map<string, { scriptType: string; value: number }>;
  /** Provider edge styles keyed "e-from-to", or null when provenance colouring is off. */
  provenanceEdgeStyles: Map<string, Partial<GraphEdgeStyle>> | null;
  hoveredEdges: Set<string> | null;
  focusSpotlight: FocusSpotlight | null;
  timeline?: TimelineLayout;
  /** Ports the open node lists. */
  openPorts?: PortView;
}

export function useGraphLayout({
  nodes,
  compact,
  compactRecords,
  rootTxid,
  filter,
  rootTxids,
  expandedNodeTxid,
  nodePositionOverrides,
  styleProvider,
  styleVersion,
  provenanceEdges,
  hoveredNode,
  excludedTxids,
  allPorts = false,
}: UseGraphLayoutParams): UseGraphLayoutResult {
  // Lane of each transaction for the timeline, from the host. `styleVersion` is part of the
  // result so a bump recomputes it even when the provider object is the same.
  const laneInput = useMemo(() => {
    const list = styleProvider?.lanes;
    const laneOf = styleProvider?.laneOf;
    if (compact || !list?.length || !laneOf) return { version: styleVersion, lanes: undefined };
    const map = new Map<string, string>();
    const endpoints = new Map<string, GraphEndpoints>();
    const openEnds = new Map<string, readonly GraphOpenEnd[]>();
    for (const node of nodes.values()) {
      const ref = { txid: node.txid, tx: node.tx };
      const id = laneOf.call(styleProvider, ref);
      if (id === undefined) continue;
      map.set(node.txid, id);
      const found = styleProvider.endpoints?.call(styleProvider, ref);
      if (found && (found.sources.length || found.destinations.length))
        endpoints.set(node.txid, found);
      const open = styleProvider.openEnds?.call(styleProvider, ref);
      if (open?.length) openEnds.set(node.txid, open);
    }
    return { version: styleVersion, lanes: { lanes: list, laneOf: map, endpoints, openEnds } };
  }, [styleProvider, styleVersion, nodes, compact]);
  const timelineLanes = laneInput.lanes;

  // The open node's ports: the user's own first, folded past three per side unless `allPorts`
  const portInput = useMemo(() => {
    const node = expandedNodeTxid ? nodes.get(expandedNodeTxid) : undefined;
    if (!node) return { version: styleVersion, view: undefined };
    const own = styleProvider?.ownPorts?.call(styleProvider, { txid: node.txid, tx: node.tx });
    return { version: styleVersion, view: portView(node.tx, own, allPorts) };
  }, [expandedNodeTxid, nodes, styleProvider, styleVersion, allPorts]);
  const openPorts = portInput.view;

  const endpointRows = useMemo(() => {
    const map = new Map<string, { left: number; right: number }>();
    for (const node of compactRecords?.nodes ?? []) {
      if (!node.chainTxid) continue;
      const counts = map.get(node.chainTxid) ?? { left: 0, right: 0 };
      counts[node.column === 0 ? 'left' : 'right']++;
      map.set(node.chainTxid, counts);
    }
    return map;
  }, [compactRecords]);
  const { layoutNodes, edges, width, height, nodePositions, timeline } = useMemo(
    () =>
      layoutGraph(nodes, {
        compact,
        endpointRows,
        rootTxid,
        rootTxids,
        filter,
        expandedNodeTxid,
        positionOverrides: nodePositionOverrides,
        excluded: excludedTxids,
        lanes: timelineLanes,
        openPorts,
      }),
    [
      nodes,
      compact,
      endpointRows,
      rootTxid,
      filter,
      rootTxids,
      expandedNodeTxid,
      nodePositionOverrides,
      excludedTxids,
      timelineLanes,
      openPorts,
    ],
  );

  // Build port position map for expanded node (used for edge routing)
  const portPositions = useMemo(
    () => buildPortPositionMap(expandedNodeTxid ?? null, nodes, nodePositions, openPorts),
    [expandedNodeTxid, nodes, nodePositions, openPorts],
  );

  // Compute max edge value for thickness scaling and resolve script types per edge
  const { maxEdgeValue, edgeScriptInfo } = useMemo(() => {
    let maxVal = 0;
    const info = new Map<string, { scriptType: string; value: number }>();
    for (const edge of edges) {
      const sourceNode = nodes.get(edge.fromTxid);
      const outIdx = edge.outputIndices?.[0];
      if (!sourceNode || outIdx === undefined) continue;
      const vout = sourceNode.tx.vout[outIdx];
      if (vout) {
        const val = vout.value;
        if (val > maxVal) maxVal = val;
        const key = `e-${edge.fromTxid}-${edge.toTxid}`;
        info.set(key, { scriptType: vout.scriptpubkey_type, value: val });
      }
    }
    return { maxEdgeValue: maxVal, edgeScriptInfo: info };
  }, [edges, nodes]);

  // Provider edge styles. `styleVersion` is part of the result so a bump recomputes them even
  // when the provider object is the same.
  const provenance = useMemo(() => {
    const edgeStyle = styleProvider?.edgeStyle;
    if (!provenanceEdges || !edgeStyle) return { version: styleVersion, styles: null };
    const styles = new Map<string, Partial<GraphEdgeStyle>>();
    for (const edge of edges) {
      const fromTx = nodes.get(edge.fromTxid)?.tx;
      const toTx = nodes.get(edge.toTxid)?.tx;
      if (!fromTx || !toTx) continue;
      const style = edgeStyle.call(styleProvider, {
        fromTxid: edge.fromTxid,
        toTxid: edge.toTxid,
        outputIndices: edge.outputIndices ?? [],
        fromTx,
        toTx,
      });
      if (style) styles.set(`e-${edge.fromTxid}-${edge.toTxid}`, style);
    }
    return { version: styleVersion, styles };
  }, [provenanceEdges, styleProvider, styleVersion, edges, nodes]);

  // Edges connected to hovered node
  const hoveredEdges = useMemo(() => {
    if (!hoveredNode) return null;
    const set = new Set<string>();
    for (const e of edges) {
      if (e.fromTxid === hoveredNode || e.toTxid === hoveredNode) {
        set.add(`e-${e.fromTxid}-${e.toTxid}`);
      }
    }
    return set;
  }, [hoveredNode, edges]);

  // Focus spotlight: nodes/edges connected to the expanded (sidebar) node
  const focusSpotlight = useMemo(
    () => computeFocusSpotlight(expandedNodeTxid ?? null, edges),
    [expandedNodeTxid, edges],
  );

  return {
    layoutNodes,
    edges,
    width,
    height,
    nodePositions,
    portPositions,
    maxEdgeValue,
    edgeScriptInfo,
    provenanceEdgeStyles: provenance.styles,
    hoveredEdges,
    focusSpotlight,
    timeline,
    openPorts,
  };
}
