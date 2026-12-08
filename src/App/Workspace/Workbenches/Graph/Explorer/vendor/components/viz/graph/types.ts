// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import type { GraphNode, useGraphExpansion } from '../../../hooks/useGraphExpansion';
import type { MempoolTransaction, MempoolOutspend } from '../../../lib/api/types';
import type { ScoringResult } from '../../../lib/types';
import type { EntityCategory } from '../../../analysisStubs';
import type { GraphAnnotation } from '../../../lib/graph/annotation-types';
import type { useChartTooltip } from '../shared/ChartTooltip';
import type { CompactRecords, GraphStyleProvider } from '../../../../explorerContract';

// Re-export for convenience
export type { GraphNode } from '../../../hooks/useGraphExpansion';

/** Graph state and actions, as returned by useGraphExpansion. */
export type GraphExpansion = ReturnType<typeof useGraphExpansion>;

/** A laid-out node box, as reported in layoutGraph's nodePositions. */
export type Box = { x: number; y: number; w: number; h: number };

export interface LayoutNode {
  txid: string;
  tx: MempoolTransaction;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  isRoot: boolean;
  isCoinJoin: boolean;
  coinJoinType?: string;
  entityLabel?: string;
  entityCategory?: EntityCategory;
  entityOfac?: boolean;
  entityConfidence?: 'high' | 'medium';
  inputCount: number;
  outputCount: number;
  fee: number;
  feeRate: string;
  confirmed: boolean;
}

export interface LayoutEdge {
  fromTxid: string;
  toTxid: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** True when this edge was created by a backward expansion (new node at lower depth). */
  isBackward: boolean;
  /** Number of outputs from `fromTxid` consumed by `toTxid`. >= 2 means consolidation. */
  consolidationCount: number;
  /** Which output indices of `fromTxid` are consumed by `toTxid`. */
  outputIndices?: number[];
  /** Timeline layout: waypoints between the endpoints that keep the edge clear of boxes. */
  route?: { x: number; y: number }[];
}

export interface TooltipData {
  txid: string;
  inputCount: number;
  outputCount: number;
  totalValue: number;
  isCoinJoin: boolean;
  coinJoinType?: string;
  entityLabel?: string;
  entityCategory?: EntityCategory;
  entityOfac?: boolean;
  entityConfidence?: 'high' | 'medium';
  depth: number;
  fee: number;
  feeRate: string;
  confirmed: boolean;
  /** Provider tooltip text for an edge hover (GraphEdgeStyle.title). */
  edgeTitle?: string;
}

export type NodeFilter = {
  showCoinJoin: boolean;
  showEntity: boolean;
  showStandard: boolean;
};

export interface ViewTransform {
  x: number;
  y: number;
  scale: number;
}

// ─── Port / Expanded Node types ──────────────────────────────────

/** Layout info for a single input or output port within an expanded node. */
export interface PortLayout {
  index: number;
  address: string;
  value: number;
  scriptType: string;
  /** Absolute y center of this port in SVG coordinates. */
  y: number;
  /** For outputs: spend status from outspends (null when not loaded or unknown). */
  spent?: boolean | null;
  /** For outputs: the outspend lookup could not determine the spender. */
  spendUnknown?: boolean;
  /** For outputs: which tx spent it. */
  spentByTxid?: string;
  /** For inputs: parent txid. */
  parentTxid?: string;
  /** Whether this port can be clicked to expand the graph. */
  isExpandable: boolean;
  /** Whether the connected tx is already in the graph. */
  isExpanded: boolean;
}

/** Position map for port-to-port edge routing. Keyed by "${txid}:${side}:${index}". */
export type PortPositionMap = Map<string, { x: number; y: number }>;

export interface GraphCanvasProps {
  nodes: Map<string, GraphNode>;
  rootTxid: string;
  /** Multi-root highlight set (wallet UTXO graph). */
  rootTxids?: Set<string>;
  /** Txid -> vout indices for UTXO badges on root nodes. */
  walletUtxos?: Map<string, Set<number>>;
  loading: Set<string>;
  nodeCount: number;
  maxNodes: number;
  onExpandInput: (txid: string, inputIndex: number) => void;
  onExpandOutput: (txid: string, outputIndex: number) => void;
  onCollapse: (txid: string) => void;
  /** Txid of the single expanded node (shows UTXO ports). */
  expandedNodeTxid?: string | null;
  /** Toggle expansion of a node (collapses previous). */
  onToggleExpand?: (txid: string) => void;
  /** Expand backward from a specific input port. */
  onExpandPortInput?: (txid: string, inputIndex: number) => void;
  /** Expand forward from a specific output port. */
  onExpandPortOutput?: (txid: string, outputIndex: number) => void;
  /** Cached outspends per txid (readonly to prevent external mutation). */
  outspendCache?: ReadonlyMap<string, MempoolOutspend[]>;
  /** User-defined node position overrides from dragging. */
  compact?: boolean;
  nodePositionOverrides?: Map<string, { x: number; y: number }>;
  /** Callback when user drags a node to a new position. */
  onNodePositionChange?: (txid: string, x: number, y: number) => void;
  /** Annotations on the graph canvas. */
  annotations?: GraphAnnotation[];
  /** Whether annotate mode is active. */
  annotateMode?: boolean;
  /** Callback when annotations change. */
  onAnnotationsChange?: (annotations: GraphAnnotation[]) => void;
  /** User labels on nodes, keyed by txid. */
  nodeLabels?: Map<string, string>;
  /** Set a label on a node (empty string removes it). */
  onSetNodeLabel?: (txid: string, label: string) => void;
  /** User labels on edges, keyed by "fromTxid->toTxid". */
  edgeLabels?: Map<string, string>;
  /** Set a label on an edge (empty string removes it). */
  onSetEdgeLabel?: (key: string, label: string) => void;
  /** Port-mode parallel-output bundles ("from->to") the user split into separate beziers. */
  unbundledPairs?: Set<string>;
  onToggleBundle?: (key: string) => void;
  containerWidth: number;
  containerHeight?: number;
  tooltip: ReturnType<typeof useChartTooltip<TooltipData>>;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  filter: NodeFilter;
  hoveredNode: string | null;
  setHoveredNode: (txid: string | null) => void;
  selectedNode: { txid: string; x: number; y: number } | null;
  setSelectedNode: (node: { txid: string; x: number; y: number } | null) => void;
  focusedNode: string | null;
  /** Extra nodes drawn with the focus ring (an added connection path). */
  highlightTxids?: Set<string>;
  setFocusedNode: (txid: string | null) => void;
  /** No-op heat map (always empty in this build). */
  heatMap: ReadonlyMap<string, ScoringResult>;
  heatMapActive: boolean;
  isFullscreen?: boolean;
  viewTransform?: ViewTransform;
  onViewTransformChange?: (vt: ViewTransform) => void;
  /** Provenance edge mode: edges take GraphStyleProvider.edgeStyle. */
  provenanceEdges?: boolean;
  /** Injected node and edge styling. */
  styleProvider?: GraphStyleProvider;
  compactRecords?: CompactRecords;
  onSelectArea?: (ids: readonly string[], add: boolean) => void;
  onOpenBooking?: (id: string) => void;
  /** The user started panning or zooming the view (not an automatic framing). */
  onUserMove?: () => void;
  /** A node's attention marker (GraphStyleProvider.nodeAttention) was activated. */
  onAttention?: (txid: string) => void;
  /**
   * GraphStyleProvider.version, passed separately so memoized children see a bump even when the
   * provider object itself is unchanged.
   */
  styleVersion?: number;
  /** Fingerprint mode: encode locktime (node shape) and version (node fill). */
  fingerprintMode?: boolean;
  /** Change-marked output keys: "${txid}:${outputIndex}". Edges from these render orange. */
  changeOutputs?: Set<string>;
  /** Called after layout with visible node count, positions, and container dimensions. */
  /** Timeline: screen strip on the left that lane names keep clear of (an open legend). */
  timelineLabelInset?: number;
  /** Amount text for edges, chips, open ends and lane balances; sats by default. */
  formatAmount?: (sats: number) => string;
  /** Why an input or output cannot be followed now, e.g. it needs the node. */
  followBlocked?: (txid: string, side: 'input' | 'output', index: number) => string | undefined;
  /** Opens a black box lane's details from its name. */
  onLaneActivate?: (laneId: string) => void;
  /** A failed follow, shown beside the box it started from. */
  nodeNotice?: { txid: string; side: 'input' | 'output'; message: string };
  /** Element outside the canvas the minimap renders into; no minimap without one. */
  minimapHost?: HTMLElement | null;
  onLayoutComplete?: (info: {
    visibleCount: number;
    nodePositions: Map<string, { x: number; y: number; w: number; h: number }>;
    containerWidth: number;
    containerHeight: number;
    /** Timeline layout: everything it draws (lanes, columns, markers), for framing. */
    focusRecordBox?: { x: number; y: number; w: number; h: number };
    recordBounds?: { x: number; y: number; w: number; h: number };
    timelineBounds?: { x: number; y: number; w: number; h: number };
    /** Black box lane stretches at their events: framing counts them like boxes. */
    timelineMarks?: { x: number; y: number; w: number; h: number }[];
  }) => void;
  /** Multi-selected txids (drawn with the selection outline). */
  selection?: Set<string>;
  /** Toggles a node's selection; a modifier-click (or any tap in select mode) calls it instead of opening the node. */
  onToggleSelect?: (txid: string) => void;
  selectMode?: boolean;
  /** Txids left out of the layout (manual hides, outside an isolate). */
  excludedTxids?: ReadonlySet<string>;
  /** Escape belongs to the window handler (selection, select mode, pick mode, panel): the canvas leaves it. */
  escapeTaken?: boolean;
  /** Roots added by a connection path: removable like any node. */
  removableRoots?: ReadonlySet<string>;
  /**
   * Centre the roots when the canvas first mounts (default). Off once the explorer has framed the
   * graph, so a canvas remounted after being hidden keeps the view.
   */
  autoCenter?: boolean;
}

export interface MinimapProps {
  layoutNodes: LayoutNode[];
  edges: LayoutEdge[];
  graphWidth: number;
  graphHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  scrollLeft: number;
  scrollTop: number;
  onMinimapClick: (x: number, y: number) => void;
  heatMap: ReadonlyMap<string, ScoringResult>;
  heatMapActive: boolean;
}
