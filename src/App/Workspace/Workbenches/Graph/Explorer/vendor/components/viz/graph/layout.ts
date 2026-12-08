// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { SVG_COLORS } from '../shared/svgConstants';
import { calcVsize } from '../../../lib/format';
import { analysis, type EntityMatch } from '../../../analysisStubs';
import {
  NODE_W,
  NODE_H,
  ROW_GAP,
  COL_GAP,
  MARGIN,
  ENTITY_CATEGORY_COLORS,
  HEAT_TIERS,
  HEAT_FLOOR_COLOR,
  EXPANDED_NODE_W,
  MIN_ZOOM,
} from './constants';
import { calcExpandedHeight, type PortView } from './portLayout';
import type { Box, GraphNode, LayoutNode, LayoutEdge, NodeFilter, ViewTransform } from './types';
import type { MempoolTransaction } from '../../../lib/api/types';
import {
  placeTimeline,
  placeBoxLanes,
  placeEdgeAmounts,
  routeChipEdges,
  routeTimelineEdges,
  type TimelineLanes,
  type TimelineLayout,
} from './timelineLayout';

/** Per-txid cache for CoinJoin and entity classification (cleared when node map identity changes). */
let _layoutCacheNodes: Map<string, GraphNode> | null = null;
const _layoutCache = new Map<
  string,
  { isCJ: boolean; coinJoinType: string | undefined; entityMatch: EntityMatch | null }
>();

function getCachedAnalysis(
  graphNodes: Map<string, GraphNode>,
  tx: MempoolTransaction,
  txid: string,
) {
  // Invalidate cache when the underlying map reference changes (new nodes added/removed)
  if (_layoutCacheNodes !== graphNodes) {
    _layoutCacheNodes = graphNodes;
    _layoutCache.clear();
  }
  let cached = _layoutCache.get(txid);
  if (!cached) {
    const c = analysis.classifyTx(tx);
    cached = { isCJ: c.isCoinJoin, coinJoinType: c.coinJoinType, entityMatch: c.entity };
    _layoutCache.set(txid, cached);
  }
  return cached;
}

const blockHeightOf = (tx: MempoolTransaction): number =>
  tx.status?.confirmed && tx.status.block_height != null ? tx.status.block_height : Infinity;

/**
 * Chronological column key per node: (block height, intra-block level), where the
 * level is the longest chain of in-graph parents confirmed in the same block.
 * Unconfirmed txs share height Infinity, so they sort last, ordered by parent chain.
 */
export function timeColumnKeys(
  graphNodes: Map<string, GraphNode>,
): Map<string, { height: number; level: number }> {
  const level = new Map<string, number>();
  const levelOf = (node: GraphNode): number => {
    const memo = level.get(node.txid);
    if (memo !== undefined) return memo;
    level.set(node.txid, 0); // guards a malformed self-loop
    const h = blockHeightOf(node.tx);
    let l = 0;
    for (const v of node.tx.vin) {
      const parent = v.is_coinbase ? undefined : graphNodes.get(v.txid);
      if (parent && parent !== node && blockHeightOf(parent.tx) === h)
        l = Math.max(l, levelOf(parent) + 1);
    }
    level.set(node.txid, l);
    return l;
  };
  const keys = new Map<string, { height: number; level: number }>();
  for (const node of graphNodes.values())
    keys.set(node.txid, { height: blockHeightOf(node.tx), level: levelOf(node) });
  return keys;
}

export interface LayoutOptions {
  compact?: boolean;
  endpointRows?: ReadonlyMap<string, { left: number; right: number }>;
  rootTxid: string;
  rootTxids?: Set<string>;
  filter: NodeFilter;
  /** The node open in the sidebar: drawn as a box listing its ports. */
  expandedNodeTxid?: string | null;
  /** User-defined position overrides (from node dragging). */
  positionOverrides?: Map<string, { x: number; y: number }>;
  /** Txids left out like filtered ones (manual hides, outside an isolate). */
  excluded?: ReadonlySet<string>;
  /** The host's lanes, each transaction's lane, its chips and open ends. */
  lanes?: TimelineLanes;
  /** The ports the open node lists (see portView); defaults to the folded view. */
  openPorts?: PortView;
}

/** Lay out graph nodes on the timeline and build edges from parent/child relationships. */
export function layoutGraph(
  graphNodes: Map<string, GraphNode>,
  {
    rootTxid,
    rootTxids,
    filter,
    expandedNodeTxid,
    positionOverrides,
    excluded,
    lanes,
    openPorts,
    compact = false,
    endpointRows,
  }: LayoutOptions,
): {
  layoutNodes: LayoutNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
  nodePositions: Map<string, { x: number; y: number; w: number; h: number }>;
  timeline?: TimelineLayout;
} {
  const layoutNodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];

  const isRootTx = (txid: string) => (rootTxids ? rootTxids.has(txid) : txid === rootTxid);
  // Filter and exclusions (never the root, never the expanded node)
  const isFiltered = (node: GraphNode) => {
    if (isRootTx(node.txid) || node.txid === expandedNodeTxid) return false;
    if (excluded?.has(node.txid)) return true;
    const { isCJ, entityMatch } = getCachedAnalysis(graphNodes, node.tx, node.txid);
    if (isCJ) return !filter.showCoinJoin;
    if (entityMatch) return !filter.showEntity;
    return !filter.showStandard;
  };

  const nodePositions = new Map<string, { x: number; y: number; w: number; h: number }>();
  const addNode = (node: GraphNode, pos: { x: number; y: number; w: number; h: number }) => {
    const { isCJ, coinJoinType, entityMatch } = getCachedAnalysis(graphNodes, node.tx, node.txid);
    nodePositions.set(node.txid, pos);
    const vsize = calcVsize(node.tx.weight);
    // An unknown fee shows no rate rather than a misleading 0
    const feeRate = !node.tx.feeKnown ? '' : vsize > 0 ? (node.tx.fee / vsize).toFixed(1) : '0';
    layoutNodes.push({
      txid: node.txid,
      tx: node.tx,
      x: pos.x,
      y: pos.y,
      width: pos.w,
      height: pos.h,
      depth: node.depth,
      isRoot: isRootTx(node.txid),
      isCoinJoin: isCJ,
      coinJoinType,
      entityLabel: entityMatch?.entityName,
      entityCategory: entityMatch?.category,
      entityOfac: entityMatch?.ofac,
      entityConfidence: entityMatch?.confidence,
      inputCount: node.tx.vin.length,
      outputCount: node.tx.vout.length,
      fee: node.tx.fee,
      feeRate,
      confirmed: node.tx.status?.confirmed ?? false,
    });
  };

  const visible = [...graphNodes.values()].filter((node) => !isFiltered(node));
  const sizeOf = (node: GraphNode) =>
    node.txid === expandedNodeTxid
      ? { w: EXPANDED_NODE_W, h: calcExpandedHeight(node.tx, openPorts) }
      : { w: NODE_W, h: NODE_H };
  const placed = compact
    ? undefined
    : placeTimeline(visible, timeColumnKeys(graphNodes), sizeOf, lanes);
  const timeline = placed?.timeline;
  if (placed) {
    const order = [...visible].sort((a, b) => {
      const pa = placed.positions.get(a.txid)!;
      const pb = placed.positions.get(b.txid)!;
      return pa.x - pb.x || pa.y - pb.y;
    });
    for (const node of order) addNode(node, placed.positions.get(node.txid)!);
  } else {
    // Equal-width steps by block order, then by spending order within each block.
    const times = timeColumnKeys(graphNodes);
    const columnOf = (node: GraphNode) => times.get(node.txid)!;
    const columns = new Map<string, GraphNode[]>();
    for (const node of visible) {
      const { height, level } = columnOf(node);
      const key = height + ':' + level;
      const column = columns.get(key);
      if (column) column.push(node);
      else columns.set(key, [node]);
    }
    const ordered = [...columns.values()].sort((a, b) => {
      const first = columnOf(a[0]!);
      const second = columnOf(b[0]!);
      return first.height - second.height || first.level - second.level;
    });
    // Leave room for backward expansion so adding a parent does not move the root column.
    const root = graphNodes.get(rootTxid);
    const rootKey = root && columnOf(root);
    const rootColumn = rootKey
      ? ordered.findIndex(([first]) => {
          const key = columnOf(first!);
          return key.height === rootKey.height && key.level === rootKey.level;
        })
      : 0;
    const halfViewport = typeof window === 'undefined' ? 700 : window.innerWidth / 2;
    let x = MARGIN.left + Math.max(0, halfViewport - Math.max(0, rootColumn) * (NODE_W + COL_GAP));
    // Reserve a continuous lane for each independent root. A single child
    // inherits that lane, splits and unrelated roots take a free row.
    let nextLaneY = MARGIN.top;
    const usedParents = new Set<string>();
    for (const column of ordered) {
      if (column.some((n) => endpointRows?.get(n.txid)?.left)) x += NODE_W + 64;

      let width = NODE_W;
      // Keep a single continuation on its parent's lane. Siblings need separate rows.
      const parentY = (node: GraphNode) => {
        for (const input of node.tx.vin) {
          const parent = nodePositions.get(input.txid);
          if (parent) return parent.y;
        }
        return MARGIN.top;
      };
      column.sort((a, b) => parentY(a) - parentY(b) || a.txid.localeCompare(b.txid));
      for (const node of column) {
        const parent = node.tx.vin.find(
          (input) => nodePositions.has(input.txid) && !usedParents.has(input.txid),
        );
        let y = nextLaneY;
        if (parent) {
          y = nodePositions.get(parent.txid)!.y;
          usedParents.add(parent.txid);
        }
        const endpoints = endpointRows?.get(node.txid);
        const laneHeight =
          Math.max(1, endpoints?.left ?? 0, endpoints?.right ?? 0) * (NODE_H + ROW_GAP + 20);
        if (parent && (laneHeight > NODE_H + ROW_GAP + 20 || sizeOf(node).h > NODE_H))
          y = nextLaneY;
        const size = sizeOf(node);
        addNode(node, { x, y, ...size });
        nextLaneY = Math.max(nextLaneY, y + Math.max(laneHeight, size.h + ROW_GAP));
        width = Math.max(width, size.w);
      }
      x +=
        width + COL_GAP + (column.some((n) => endpointRows?.get(n.txid)?.right) ? NODE_W + 64 : 0);
    }
  }

  // Apply user-defined position overrides (node dragging)
  if (positionOverrides) {
    for (const [txid, pos] of positionOverrides) {
      const existing = nodePositions.get(txid);
      if (!existing) continue;
      existing.x = pos.x;
      existing.y = pos.y;
      // Also update the layoutNode
      const ln = layoutNodes.find((n) => n.txid === txid);
      if (ln) {
        ln.x = pos.x;
        ln.y = pos.y;
      }
    }
  }

  // Build edges from parent/child relationships
  const edgeSet = new Set<string>();

  for (const [, node] of graphNodes) {
    if (node.parentEdge) {
      const eKey = `${node.parentEdge.fromTxid}->${node.txid}`;
      if (edgeSet.has(eKey)) continue;
      edgeSet.add(eKey);
      const fromPos = nodePositions.get(node.parentEdge.fromTxid);
      const toPos = nodePositions.get(node.txid);
      if (fromPos && toPos) {
        const parentVins = node.tx.vin.filter((v) => v.txid === node.parentEdge!.fromTxid);
        const cc = parentVins.length;
        edges.push({
          fromTxid: node.parentEdge.fromTxid,
          toTxid: node.txid,
          x1: fromPos.x + fromPos.w,
          y1: fromPos.y + fromPos.h / 2,
          x2: toPos.x,
          y2: toPos.y + toPos.h / 2,
          isBackward: false,
          consolidationCount: cc,
          outputIndices: parentVins.map((v) => v.vout),
        });
      }
    }
    if (node.childEdge) {
      const eKey = `${node.txid}->${node.childEdge.toTxid}`;
      if (edgeSet.has(eKey)) continue;
      edgeSet.add(eKey);
      const fromPos = nodePositions.get(node.txid);
      const toPos = nodePositions.get(node.childEdge.toTxid);
      if (fromPos && toPos) {
        const childNode = graphNodes.get(node.childEdge.toTxid);
        const childVins = childNode ? childNode.tx.vin.filter((v) => v.txid === node.txid) : [];
        const cc = childVins.length || 1;
        edges.push({
          fromTxid: node.txid,
          toTxid: node.childEdge.toTxid,
          x1: fromPos.x + fromPos.w,
          y1: fromPos.y + fromPos.h / 2,
          x2: toPos.x,
          y2: toPos.y + toPos.h / 2,
          isBackward: true,
          consolidationCount: cc,
          outputIndices: childVins.length > 0 ? childVins.map((v) => v.vout) : undefined,
        });
      }
    }
  }

  // Any other on-chain link between two nodes in the graph. A node holds one
  // edge per direction, so e.g. a connection path's pivot funded from both sides
  // would otherwise show only one of its links.
  for (const [, node] of graphNodes) {
    for (const v of node.tx.vin) {
      if (v.is_coinbase || !graphNodes.has(v.txid)) continue;
      const eKey = `${v.txid}->${node.txid}`;
      if (edgeSet.has(eKey)) continue;
      edgeSet.add(eKey);
      const fromPos = nodePositions.get(v.txid);
      const toPos = nodePositions.get(node.txid);
      if (!fromPos || !toPos) continue;
      const vins = node.tx.vin.filter((w) => w.txid === v.txid);
      edges.push({
        fromTxid: v.txid,
        toTxid: node.txid,
        x1: fromPos.x + fromPos.w,
        y1: fromPos.y + fromPos.h / 2,
        x2: toPos.x,
        y2: toPos.y + toPos.h / 2,
        isBackward: false,
        consolidationCount: vins.length,
        outputIndices: vins.map((w) => w.vout),
      });
    }
  }

  // Timeline edges that cross columns go around the boxes in between
  if (placed && timeline) {
    const timelineCols = placed.colOf;
    const moved = positionOverrides
      ? new Set([...positionOverrides.keys()].filter((txid) => nodePositions.has(txid)))
      : undefined;
    routeTimelineEdges(edges, nodePositions, timelineCols, timeline.columns, moved, timeline.chips);
    routeChipEdges(timeline, nodePositions, timelineCols, moved, lanes?.openEnds);
    placeBoxLanes(timeline, nodePositions);
    timeline.edgeAmounts = placeEdgeAmounts(
      edges,
      (txid) => graphNodes.get(txid)?.tx,
      expandedNodeTxid,
    );
  }

  // Total dimensions
  const bounds = timeline?.bounds;
  const maxX = Math.max(
    ...layoutNodes.map((n) => n.x + n.width),
    bounds ? bounds.x + bounds.w : 0,
    0,
  );
  const maxY = Math.max(
    ...layoutNodes.map((n) => n.y + n.height),
    bounds ? bounds.y + bounds.h : 0,
    0,
  );

  return {
    layoutNodes,
    edges,
    width: maxX + MARGIN.right,
    height: maxY + MARGIN.bottom,
    nodePositions,
    timeline,
  };
}

/** Get the fill color for a node based on its type or heat map score. */
export function getNodeColor(node: LayoutNode, heatScore?: number): string {
  // Heat map mode: color by score
  if (heatScore !== undefined) {
    for (const tier of HEAT_TIERS) {
      if (heatScore >= tier.min) return tier.color;
    }
    return HEAT_FLOOR_COLOR;
  }
  if (node.isRoot) return SVG_COLORS.bitcoin;
  if (node.isCoinJoin) return SVG_COLORS.good;
  if (node.entityLabel) {
    return ENTITY_CATEGORY_COLORS[node.entityCategory ?? 'unknown'];
  }
  return SVG_COLORS.low;
}

// ─── Viewport fitting ───────────────────────────────────────────

/** Minimum horizontal margin on each side for small screens. */
const MIN_MARGIN_X = 16;
/** Cap on the window-based horizontal padding fallback (px). */
const MAX_FALLBACK_PAD_X = 48;
/** Window-based horizontal padding fallback, as a fraction of the window width. */
const FALLBACK_PAD_X_RATIO = 0.08;
/** Fallback vertical padding when no container ref is available. */
const FALLBACK_PAD_Y = 160;
/** Fit-to-view never zooms in past this scale (small graphs stay readable, not huge). */
const MAX_FIT_SCALE = 1.5;

type ContainerDims = { width: number; height: number };

/**
 * Compute the usable viewport dimensions.
 * Uses measured container dims from ParentSize (via onLayoutComplete) when available.
 */
export function getViewportDims(dims?: ContainerDims) {
  if (dims && dims.width > 0 && dims.height > 0) {
    return { cw: dims.width, ch: dims.height };
  }
  // Last resort: use window dimensions with padding
  const padX = Math.max(
    MIN_MARGIN_X * 2,
    Math.min(MAX_FALLBACK_PAD_X, window.innerWidth * FALLBACK_PAD_X_RATIO),
  );
  return { cw: window.innerWidth - padX, ch: window.innerHeight - FALLBACK_PAD_Y };
}

export type { Box } from './types';

/** Screen padding kept around fitted nodes (room for the +/x buttons overhanging node edges). */
const FIT_PAD = 28;

/**
 * Compute a ViewTransform that fits all boxes within the viewport with
 * FIT_PAD on every side, never zooming in past maxScale.
 */
export function computeFitView(
  boxes: Box[],
  dims?: ContainerDims,
  maxScale = MAX_FIT_SCALE,
  minScale = MIN_ZOOM,
): ViewTransform | null {
  if (boxes.length === 0) return null;
  const { cw, ch } = getViewportDims(dims);
  const minX = Math.min(...boxes.map((n) => n.x));
  const minY = Math.min(...boxes.map((n) => n.y));
  const nodesW = Math.max(...boxes.map((n) => n.x + n.w)) - minX;
  const nodesH = Math.max(...boxes.map((n) => n.y + n.h)) - minY;
  const fit = Math.min((cw - 2 * FIT_PAD) / nodesW, (ch - 2 * FIT_PAD) / nodesH, maxScale);
  const s = Math.max(minScale, fit);
  // At the zoom floor the graph can still overflow: then keep its left edge in view
  const x = nodesW * s > cw - 2 * FIT_PAD ? FIT_PAD - minX * s : (cw - nodesW * s) / 2 - minX * s;
  return { x, y: (ch - nodesH * s) / 2 - minY * s, scale: s };
}

/** Below this scale an automatic fit is unreadable, so only the focus boxes are framed. */
const MIN_AUTO_FIT_SCALE = 0.45;

/**
 * Automatic framing after the graph changes: fit everything without zooming in
 * past 1:1; when that would be unreadably small, frame just `focus` (the roots
 * plus the newly added nodes) instead.
 */
export function computeAutoFitView(
  boxes: Box[],
  focus: Box[],
  dims?: ContainerDims,
): ViewTransform | null {
  const all = computeFitView(boxes, dims, 1);
  if (!all || all.scale >= MIN_AUTO_FIT_SCALE || focus.length === 0) return all;
  return computeFitView(focus, dims, 1);
}

/** The opening view does not zoom out past this to show more transactions. */
const MIN_OPENING_SCALE = 0.8;

/** Open Compact at readable scale on as many of its newest root boxes as fit. */
export function computeNewestFitView(
  roots: Box[],
  all: Box[],
  dims: ContainerDims,
): ViewTransform | null {
  const whole = computeFitView(all, dims, 1);
  if (!whole || whole.scale >= MIN_OPENING_SCALE || !roots.length) return whole;
  const newest = [...roots].sort((a, b) => b.x - a.x);
  let fitted = computeFitView(newest.slice(0, 1), dims, 1);
  for (let count = 2; count <= newest.length; count++) {
    const next = computeFitView(newest.slice(0, count), dims, 1);
    if (!next || next.scale < MIN_OPENING_SCALE) break;
    fitted = next;
  }
  return fitted;
}

/** Fit on the timeline never zooms out past this, so lane names and boxes stay legible. */
const MIN_TIMELINE_FIT_SCALE = 0.5;

/**
 * Fit for the timeline: all lanes and columns, never past 1:1 and never below
 * MIN_TIMELINE_FIT_SCALE. When the columns do not fit at that zoom, the newest (on the right)
 * stay in view; when the lanes do not fit, the top ones do.
 */
export function computeTimelineFitView(bounds: Box, dims?: ContainerDims): ViewTransform | null {
  if (bounds.w <= 0 || bounds.h <= 0) return null;
  const { cw, ch } = getViewportDims(dims);
  const availW = cw - 2 * FIT_PAD;
  const availH = ch - 2 * FIT_PAD;
  const scale = Math.min(
    1,
    Math.max(MIN_TIMELINE_FIT_SCALE, Math.min(availW / bounds.w, availH / bounds.h)),
  );
  const x =
    bounds.w * scale <= availW
      ? (cw - bounds.w * scale) / 2 - bounds.x * scale
      : cw - FIT_PAD - (bounds.x + bounds.w) * scale;
  const y =
    bounds.h * scale <= availH
      ? (ch - bounds.h * scale) / 2 - bounds.y * scale
      : FIT_PAD / 2 - bounds.y * scale;
  return { x, y, scale };
}

/**
 * Opening view of the timeline: everything when it is readable as a whole; otherwise the
 * newest columns (on the right) at a readable zoom, with the full height of the lanes when that
 * fits at 0.8 or more. When the lanes are taller than the view, it starts at the topmost lane
 * with a box in view. `leftInset` keeps a strip on the left free, for an open legend.
 */
export function computeTimelineOpeningView(
  bounds: Box,
  boxes: Box[],
  dims?: ContainerDims,
  leftInset = 0,
): ViewTransform | null {
  if (bounds.w <= 0 || bounds.h <= 0) return null;
  const { cw, ch } = getViewportDims(dims);
  const inset = cw - leftInset > 320 ? leftInset : 0;
  const availW = cw - inset - 2 * FIT_PAD;
  const availH = ch - 2 * FIT_PAD;
  const fitW = availW / bounds.w;
  const fitH = availH / bounds.h;
  const clamp = (v: number) => Math.min(1, Math.max(MIN_OPENING_SCALE, v));
  const scale = clamp(fitW >= MIN_OPENING_SCALE ? Math.min(fitW, fitH) : fitH);
  const x =
    bounds.w * scale <= availW
      ? inset + (cw - inset - bounds.w * scale) / 2 - bounds.x * scale
      : cw - FIT_PAD - (bounds.x + bounds.w) * scale;
  if (bounds.h * scale <= availH)
    return { x, y: (ch - bounds.h * scale) / 2 - bounds.y * scale, scale };
  // Too tall: start at the topmost box in the horizontal window
  const left = (inset + FIT_PAD - x) / scale;
  const right = (cw - x) / scale;
  const inView = boxes.filter((b) => b.x + b.w > left && b.x < right);
  const top = inView.length ? Math.min(...inView.map((b) => b.y)) - 40 : bounds.y;
  return { x, y: FIT_PAD / 2 - Math.max(bounds.y, top) * scale, scale };
}
