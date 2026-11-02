// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
//
// Differences from upstream: one render path (the explorer fills its container; the fullscreen
// toggle pins that same tree over the page), no motion animations, no search, save, load, share,
// heat map, Boltzmann or automatic change marking. Keyboard shortcuts are scoped to the explorer
// element instead of the window. Provenance styling arrives through `styleProvider`. The host can
// centre a node (`centerRequest`), add sidebar actions (`sidebarActions`) and choose whether the
// legend starts open. A graph built from several roots opens on the time axis, framed on its
// newest transactions, and hover only follows real pointer movement.
import { useRef, useEffect, useCallback, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from '../../lib/i18n';
import { useChartTooltip } from './shared/ChartTooltip';
import { useFullscreen } from '../../hooks/useFullscreen';
import { useTheme } from '../../hooks/useTheme';
import { useConnectionSearch, type AddressValidator } from '../../hooks/useConnectionSearch';
import type { ConnectionPath } from '../../lib/graph/connection-search';
import { ConnectionPanel, CONNECTION_PANEL_INSET, SM_BREAKPOINT } from './graph/ConnectionPanel';
import { GraphSidebar } from './graph/GraphSidebar';
import { MAX_ZOOM, MIN_ZOOM } from './graph/constants';
import {
  computeFitView,
  computeAutoFitView,
  computeNewestFitView,
  computeTimelineFitView,
  computeTimelineOpeningView,
  getViewportDims,
  findFreeY,
  SEED_BACKWARD_DX,
  SEED_FORWARD_GAP,
} from './graph/layout';
import { GraphToolbar } from './graph/GraphToolbar';
import { GraphLegend } from './graph/GraphLegend';
import { GraphTooltipContent } from './graph/GraphTooltipContent';
import { GraphViewport } from './graph/GraphViewport';
import { BatchBar } from './graph/BatchBar';
import { FilterChips } from './graph/FilterChips';
import { nodesWithinHops, nextIsolateSeeds } from '../../lib/graph/isolate';
import { edgesFromNodes, graphLabelsToBip329 } from '../../lib/graph/graph-labels-bip329';
import { serializeBip329 } from '../../lib/labels/bip329';
import {
  useGraphExplorerState,
  activeLayoutMode,
  activePositionOverrides,
} from './graph/useGraphExplorerState';
import { TIMELINE_HEADER_H } from './graph/TimelineAxis';
import { EMPTY_HEAT_MAP } from '../../analysisStubs';
import type { GraphExpansion, TooltipData, NodeFilter, ViewTransform } from './graph/types';
import type { GraphAnnotation } from '../../lib/graph/annotation-types';
import type { GraphStyleProvider } from '../../../explorerContract';

export interface GraphExplorerProps {
  /** The expandable graph (state + expand/collapse/undo/reset/auto-trace actions). */
  graph: GraphExpansion;
  /** Injected provenance styling. */
  styleProvider?: GraphStyleProvider;
  /** Address check for Find connection. */
  isAddress: AddressValidator;
  /** Called when the user opens a transaction node. */
  onSelectTx?: (txid: string) => void;
  /** Called with "Set as root" from the sidebar. Omit to hide the action. */
  onSetAsRoot?: (txid: string) => void;
  /** A new `key` centres the view on `txid` (once it is laid out) and shows the sidebar. */
  centerRequest?: { txid: string; key: string };
  /** Extra actions for the open transaction, rendered in the sidebar header. */
  sidebarActions?: (txid: string) => ReactNode;
  /** Host content for the open transaction, shown at the top of the sidebar. */
  sidebarPanel?: (txid: string) => ReactNode;
  /** Called after a node's attention marker opened that node in the sidebar. */
  onAttention?: (txid: string) => void;
  /** Whether the legend starts open. */
  legendOpen?: boolean;
  /** Called when the user opens or closes the legend. */
  onLegendOpenChange?: (open: boolean) => void;
  /** The starting layout: the timeline (default) or the compact columns. */
  layout?: GraphLayoutChoice;
  /** Called when the user switches the layout. */
  onLayoutChange?: (layout: GraphLayoutChoice) => void;
  className?: string;
}

/** "timeline": time columns with one lane per wallet; "compact": columns without lanes. */
export type GraphLayoutChoice = 'timeline' | 'compact';

/** Room an open legend takes on the left of the opening view. */
const LEGEND_INSET = 260;

/** Block height for ordering, unconfirmed newest. */
const heightOf = (node: { tx: { status?: { confirmed?: boolean; block_height?: number } } }) =>
  node.tx.status?.confirmed ? (node.tx.status.block_height ?? 0) : Number.POSITIVE_INFINITY;

/** Download the labels as a BIP329 JSON Lines file. Local only: a Blob URL, no request. */
function downloadText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/jsonl' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * OXT-style interactive graph explorer.
 *
 * Renders an expandable transaction DAG where each node represents a transaction.
 * Users can click inputs (left side) to expand backward or outputs (right side)
 * to expand forward.
 */
export function GraphExplorer(props: GraphExplorerProps) {
  const {
    graph,
    styleProvider,
    isAddress,
    onSelectTx,
    onSetAsRoot,
    centerRequest,
    sidebarActions,
    sidebarPanel,
    onAttention,
    legendOpen = false,
    onLegendOpenChange,
    layout = 'timeline',
    onLayoutChange,
    className,
  } = props;
  const { t } = useTranslation();
  // SVG colours resolve from module palettes when drawn; remount the drawing on a theme or
  // accent change so memoized marks pick up the new values.
  const { theme, accentTheme } = useTheme();
  const chartTooltip = useChartTooltip<TooltipData>();
  // A node that appears or moves under a still pointer gets no hover: only pointer movement
  // since the last automatic framing counts.
  const pointerMovedRef = useRef(false);
  const { showTooltip, hideTooltip } = chartTooltip;
  const tooltip = useMemo(
    () => ({
      ...chartTooltip,
      showTooltip: (args: Parameters<typeof showTooltip>[0]) => {
        if (pointerMovedRef.current) showTooltip(args);
      },
    }),
    [chartTooltip, showTooltip],
  );
  const legendOpenRef = useRef(legendOpen);
  // Timeline lane names keep clear of an open legend
  const [legendShown, setLegendShown] = useState(legendOpen);
  const changeLegendOpen = useCallback(
    (open: boolean) => {
      legendOpenRef.current = open;
      setLegendShown(open);
      onLegendOpenChange?.(open);
    },
    [onLegendOpenChange],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  // A requested node stays centred while opening it widens its column or the sidebar narrows
  // the view, until the user moves the view or opens another node.
  const keepCenteredRef = useRef<{ txid: string; opened: boolean; at?: string } | null>(null);
  const hasProvenance = !!styleProvider?.edgeStyle;

  // ─── Reducer state ──────────────────────────────────────
  const {
    state,
    dispatch,
    toggleChange,
    handleNodePositionChange,
    handleSetNodeLabel,
    handleSetEdgeLabel,
    handleToggleFingerprint,
    handleLayoutComplete,
    handleFullscreenExit,
    nodePositionsRef,
    containerDimsRef,
    timelineBoundsRef,
  } = useGraphExplorerState(
    hasProvenance ? 'provenance' : 'default',
    graph.rootTxids.size > 1 ? 'time' : 'hops',
    layout === 'timeline',
  );

  /** Moves the view without user input: any hover it leaves under the pointer is cleared. */
  const frame = useCallback(
    (vt: ViewTransform) => {
      pointerMovedRef.current = false;
      hideTooltip();
      dispatch({ type: 'SET_HOVERED_NODE', txid: null });
      dispatch({ type: 'SET_VIEW_TRANSFORM', vt, framed: true });
    },
    [dispatch, hideTooltip],
  );

  const {
    hoveredNode,
    selectedNode,
    focusedNode,
    filter,
    sidebarCollapsed,
    annotations,
    annotateMode,
    nodeLabels,
    edgeLabels,
    viewTransform,
    edgeMode,
    fingerprintMode,
    changeOutputs,
    visibleCount,
    connection,
    pickMode,
    highlightTxids,
    layoutMode,
    unbundledPairs,
    selection,
    hidden,
    isolate,
    selectMode,
    timeline,
  } = state;
  const canvasLayoutMode = activeLayoutMode(state);
  // Chronological layouts place new nodes by block height instead of seeding them
  const timeMode = canvasLayoutMode !== 'hops';
  const positionOverrides = activePositionOverrides(state);
  const provenanceEdges = hasProvenance && edgeMode === 'provenance';

  // Sidebar tx data
  const sidebarTx = graph.expandedNodeTxid
    ? graph.nodes.get(graph.expandedNodeTxid)?.tx
    : undefined;

  // Seed new nodes near their trigger node.
  const pendingSeedRef = useRef<{
    triggerTxid: string;
    direction: 'backward' | 'forward';
    x: number;
    y: number;
  } | null>(null);
  const prevNodeKeysRef = useRef<Set<string>>(new Set());

  // Free y slot near (x, y), avoiding laid-out nodes and pending drag overrides
  const freeY = useCallback(
    (x: number, y: number, excludeTxid?: string) =>
      findFreeY(x, y, [nodePositionsRef.current, positionOverrides], excludeTxid),
    [nodePositionsRef, positionOverrides],
  );

  // When nodes change, detect new nodes and seed their position
  useEffect(() => {
    const seed = pendingSeedRef.current;
    if (!seed) {
      prevNodeKeysRef.current = new Set(graph.nodes.keys());
      return;
    }
    const prevKeys = prevNodeKeysRef.current;
    for (const txid of graph.nodes.keys()) {
      if (!prevKeys.has(txid)) {
        const y = freeY(seed.x, seed.y, txid);
        dispatch({ type: 'SET_NODE_POSITION', txid, x: seed.x, y });
        pendingSeedRef.current = null;
        break;
      }
    }
    prevNodeKeysRef.current = new Set(graph.nodes.keys());
  }, [graph.nodes, dispatch, freeY]);

  const { expandInput, expandOutput, expandPortInput, expandPortOutput } = graph;

  // Seed position before any expand (backward or forward, node button or port).
  // The time layout places new nodes by block height instead.
  const seedBackward = useCallback(
    (txid: string) => {
      if (timeMode) return;
      const triggerPos = nodePositionsRef.current.get(txid);
      if (triggerPos) {
        const targetX = triggerPos.x - SEED_BACKWARD_DX;
        const y = freeY(targetX, triggerPos.y);
        pendingSeedRef.current = { triggerTxid: txid, direction: 'backward', x: targetX, y };
      }
    },
    [nodePositionsRef, freeY, timeMode],
  );

  const seedForward = useCallback(
    (txid: string) => {
      if (timeMode) return;
      const triggerPos = nodePositionsRef.current.get(txid);
      if (triggerPos) {
        const targetX = triggerPos.x + triggerPos.w + SEED_FORWARD_GAP;
        const y = freeY(targetX, triggerPos.y);
        pendingSeedRef.current = { triggerTxid: txid, direction: 'forward', x: targetX, y };
      }
    },
    [nodePositionsRef, freeY, timeMode],
  );

  const handleExpandInput = useCallback(
    (txid: string, inputIndex: number) => {
      seedBackward(txid);
      // Fire-and-forget: the callee catches its own errors.
      void expandInput(txid, inputIndex);
    },
    [expandInput, seedBackward],
  );

  const handleExpandOutput = useCallback(
    (txid: string, outputIndex: number) => {
      seedForward(txid);
      void expandOutput(txid, outputIndex);
    },
    [expandOutput, seedForward],
  );

  const handleExpandPortInput = useCallback(
    (txid: string, inputIndex: number) => {
      seedBackward(txid);
      void expandPortInput(txid, inputIndex);
    },
    [expandPortInput, seedBackward],
  );

  const handleExpandPortOutput = useCallback(
    (txid: string, outputIndex: number) => {
      seedForward(txid);
      void expandPortOutput(txid, outputIndex);
    },
    [expandPortOutput, seedForward],
  );

  // ─── Find connection ───────────────────────────────────
  const connectionSearch = useConnectionSearch(graph.fetcher);
  const { addPath } = graph;
  // Focus returns to whatever opened the panel (toolbar or sidebar button)
  const connectionTriggerRef = useRef<HTMLElement | null>(null);
  const openConnection = useCallback(
    (from?: string) => {
      connectionTriggerRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dispatch({
        type: 'OPEN_CONNECTION',
        from: from ?? graph.expandedNodeTxid ?? graph.rootTxid,
      });
    },
    [dispatch, graph.expandedNodeTxid, graph.rootTxid],
  );
  const { reset: resetConnectionSearch } = connectionSearch;
  const closeConnection = useCallback(() => {
    resetConnectionSearch();
    dispatch({ type: 'CLOSE_CONNECTION' });
    const trigger = connectionTriggerRef.current;
    connectionTriggerRef.current = null;
    if (trigger?.isConnected) trigger.focus();
  }, [resetConnectionSearch, dispatch]);
  /** Adds the paths in order; highlights every path tx and returns the totals. */
  const handleAddPaths = useCallback(
    async (paths: ConnectionPath[]) => {
      const total = { added: 0, skipped: 0 };
      for (const path of paths) {
        const r = await addPath(path, connectionSearch.txs);
        total.added += r.added;
        total.skipped += r.skipped;
      }
      dispatch({
        type: 'SET_HIGHLIGHT',
        txids: new Set(paths.flatMap((p) => p.hops.map((h) => h.txid))),
      });
      return total;
    },
    [addPath, connectionSearch.txs, dispatch],
  );

  // While the desktop panel is open, framing leaves its width free on the right
  const panelOpen = !!connection;
  // The timeline's sticky header covers the top of the view: framing uses the area below it
  const topInset = timeline ? TIMELINE_HEADER_H : 0;
  const fitDims = useCallback(() => {
    const d = containerDimsRef.current;
    const inset = panelOpen && window.innerWidth >= SM_BREAKPOINT ? CONNECTION_PANEL_INSET : 0;
    const narrowed = inset && d.width > inset + 240 ? { ...d, width: d.width - inset } : d;
    return topInset && narrowed.height > topInset
      ? { ...narrowed, height: narrowed.height - topInset }
      : narrowed;
  }, [panelOpen, containerDimsRef, topInset]);
  /** A transform framed in fitDims(), moved below the timeline header. */
  const belowHeader = useCallback(
    (vt: ViewTransform | null): ViewTransform | null =>
      vt && topInset ? { ...vt, y: vt.y + topInset } : vt,
    [topInset],
  );

  const cycleEdgeMode = useCallback(() => {
    dispatch({ type: 'CYCLE_EDGE_MODE', hasProvenance });
  }, [hasProvenance, dispatch]);

  // Fullscreen: the same tree is pinned over the page; re-frame once it has its new size
  const pendingFrameRef = useRef(false);
  const onFullscreenExit = useCallback(() => {
    pendingFrameRef.current = true;
    handleFullscreenExit();
  }, [handleFullscreenExit]);
  const {
    isExpanded,
    expand: expandFullscreen,
    collapse: collapseFullscreen,
  } = useFullscreen(onFullscreenExit);
  const toggleFullscreen = useCallback(() => {
    pendingFrameRef.current = true;
    if (isExpanded) collapseFullscreen();
    else expandFullscreen();
  }, [isExpanded, collapseFullscreen, expandFullscreen]);

  // Zoom helper (reads container dims at call time, so a resize is honored)
  const zoomBy = useCallback(
    (factor: number) => {
      if (!viewTransform) return;
      const { cw, ch } = getViewportDims(containerDimsRef.current);
      const cx = cw / 2;
      const cy = ch / 2;
      const gx = (cx - viewTransform.x) / viewTransform.scale;
      const gy = (cy - viewTransform.y) / viewTransform.scale;
      const s = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, viewTransform.scale * factor));
      keepCenteredRef.current = null;
      frame({ x: cx - gx * s, y: cy - gy * s, scale: s });
    },
    [viewTransform, frame, containerDimsRef],
  );

  // ─── Multi-select, hide, isolate ───────────────────────
  // Only seeds still in the graph count; with none left the isolate is off (and ends below)
  const isolateSeedCount = isolate
    ? [...isolate.txids].filter((txid) => graph.nodes.has(txid)).length
    : 0;
  // Hides and isolate leave nodes out of the layout like the type filters
  const excludedTxids = useMemo(() => {
    if (hidden.size === 0 && !isolate) return undefined;
    const out = new Set(hidden);
    if (isolate && isolateSeedCount > 0) {
      const keep = nodesWithinHops(graph.nodes, isolate.txids, isolate.hops);
      for (const txid of graph.nodes.keys()) if (!keep.has(txid)) out.add(txid);
    }
    return out;
  }, [graph.nodes, hidden, isolate, isolateSeedCount]);
  // Isolate follows the graph: seeds that left drop out, new nodes join, and with no seed left
  // the isolate ends
  const isolateKeysRef = useRef<Set<string>>(new Set(graph.nodes.keys()));
  useEffect(() => {
    const prevKeys = isolateKeysRef.current;
    isolateKeysRef.current = new Set(graph.nodes.keys());
    if (!isolate) return;
    const seeds = nextIsolateSeeds(isolate.txids, prevKeys, graph.nodes);
    if (seeds !== isolate.txids)
      dispatch({
        type: 'SET_ISOLATE',
        isolate: seeds && { txids: new Set(seeds), hops: isolate.hops },
      });
  }, [graph.nodes, isolate, dispatch]);
  // The selection is pruned to laid-out nodes after every layout (onLayoutComplete);
  // until then, act only on nodes still in the graph
  const selectedTxids = useMemo(
    () => [...selection].filter((txid) => graph.nodes.has(txid)),
    [selection, graph.nodes],
  );
  const manualHiddenCount = useMemo(
    () => [...hidden].filter((txid) => graph.nodes.has(txid) && !graph.rootTxids.has(txid)).length,
    [hidden, graph.nodes, graph.rootTxids],
  );
  const { removeNodes } = graph;
  const batch = {
    onLabel: (label: string) => {
      const next = new Map(nodeLabels);
      for (const txid of selectedTxids) {
        if (label) next.set(txid, label);
        else next.delete(txid);
      }
      dispatch({ type: 'SET_NODE_LABELS', labels: next });
    },
    // The roots and the open node are never hidden (the layout keeps them anyway)
    onHide: () =>
      dispatch({
        type: 'HIDE_NODES',
        txids: new Set(
          selectedTxids.filter(
            (txid) => !graph.rootTxids.has(txid) && txid !== graph.expandedNodeTxid,
          ),
        ),
      }),
    onIsolate: (hops: 1 | 2) =>
      dispatch({ type: 'SET_ISOLATE', isolate: { txids: new Set(selectedTxids), hops } }),
    onRemove: () => {
      removeNodes(selectedTxids);
      dispatch({ type: 'SET_SELECTION', txids: new Set() });
    },
    onSelectAll: () =>
      dispatch({ type: 'SET_SELECTION', txids: new Set(nodePositionsRef.current.keys()) }),
    onClear: () => dispatch({ type: 'SET_SELECTION', txids: new Set() }),
  };

  // ─── Layout helpers ────────────────────────────────────
  // Type filters, manual hides and isolate: everything not laid out
  const hiddenCount = graph.nodeCount - visibleCount;

  // Fit/auto-fit frame the boxes the canvas actually rendered (seeded and
  // dragged positions, expanded-node sizes), not a separately recomputed layout.
  // The timeline fits all of its lanes.
  const handleFitView = useCallback(() => {
    const bounds = timeline ? timelineBoundsRef.current : undefined;
    keepCenteredRef.current = null;
    const vt = belowHeader(
      bounds
        ? computeTimelineFitView(bounds, fitDims())
        : computeFitView([...nodePositionsRef.current.values()], fitDims()),
    );
    if (vt) frame(vt);
  }, [frame, nodePositionsRef, fitDims, timeline, timelineBoundsRef, belowHeader]);

  // A layout switch moves every column: frame all of the result (like Fit)
  const fitAllNextRef = useRef(false);
  const toggleLayoutMode = useCallback(() => {
    if (timeline) return;
    pendingFrameRef.current = true;
    fitAllNextRef.current = true;
    dispatch({ type: 'TOGGLE_LAYOUT_MODE' });
  }, [dispatch, timeline]);
  // Switching to the timeline frames it like a new graph; the compact layout is fitted whole
  const openingNextRef = useRef(false);
  const setTimeline = useCallback(
    (on: boolean) => {
      if (on === timeline) return;
      pendingFrameRef.current = true;
      if (on) openingNextRef.current = true;
      else fitAllNextRef.current = true;
      dispatch({ type: 'SET_TIMELINE', on });
      onLayoutChange?.(on ? 'timeline' : 'compact');
    },
    [dispatch, timeline, onLayoutChange],
  );

  // ─── Centre on request ─────────────────────────────────
  // A request for a node that is not laid out yet waits for the next layout.
  const pendingCenterRef = useRef<string | null>(null);
  // A node centred while a framing is scheduled stays centred when that framing lands.
  const centeredSinceFrameRef = useRef<string | null>(null);
  const centerTransform = useCallback(
    (txid: string, scale: number): ViewTransform | undefined => {
      const pos = nodePositionsRef.current.get(txid);
      if (!pos) return undefined;
      const { cw, ch } = getViewportDims(fitDims());
      return {
        x: cw / 2 - (pos.x + pos.w / 2) * scale,
        y: ch / 2 - (pos.y + pos.h / 2) * scale + topInset,
        scale,
      };
    },
    [nodePositionsRef, fitDims, topInset],
  );
  const centerTxid = centerRequest?.txid;
  const centerKey = centerRequest?.key;
  const currentScale = viewTransform?.scale ?? 1;
  const expandedTxidRef = useRef(graph.expandedNodeTxid);
  const scaleRef = useRef(currentScale);
  useEffect(() => {
    expandedTxidRef.current = graph.expandedNodeTxid;
    scaleRef.current = currentScale;
  });
  const appliedCenterRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!centerTxid || centerKey === undefined || appliedCenterRef.current === centerKey) return;
    appliedCenterRef.current = centerKey;
    const pos = nodePositionsRef.current.get(centerTxid);
    const dims = containerDimsRef.current;
    keepCenteredRef.current = {
      txid: centerTxid,
      opened: false,
      at: pos && `${pos.x},${pos.y},${pos.w},${pos.h},${dims.width},${dims.height}`,
    };
    dispatch({ type: 'SET_SIDEBAR_COLLAPSED', collapsed: false });
    const vt = centerTransform(centerTxid, currentScale);
    if (vt) {
      pendingCenterRef.current = null;
      centeredSinceFrameRef.current = centerTxid;
      frame(vt);
    } else pendingCenterRef.current = centerTxid;
  }, [
    centerTxid,
    centerKey,
    centerTransform,
    currentScale,
    dispatch,
    frame,
    nodePositionsRef,
    containerDimsRef,
  ]);

  // Auto-fit only when the set of visible nodes changes (load, expand, collapse,
  // new root) or a new canvas mounts; drags and manual pan/zoom are left alone.
  const fittedKeysRef = useRef<Set<string>>(new Set());
  const { rootTxid, rootTxids } = graph;
  const graphNodes = graph.nodes;
  const onLayoutComplete = useCallback(
    (info: Parameters<typeof handleLayoutComplete>[0]) => {
      handleLayoutComplete(info);
      // Batch actions only ever apply to what is on screen
      dispatch({ type: 'PRUNE_SELECTION', visible: info.nodePositions });
      if (info.containerHeight <= 0 || info.nodePositions.size === 0) return;
      // A new node's seed position lands on the next layout: frame that one instead
      if (pendingSeedRef.current) return;
      const prev = fittedKeysRef.current;
      const keys = new Set(info.nodePositions.keys());
      const added = prev.size > 0 ? [...keys].filter((k) => !prev.has(k)) : [];
      const changed = keys.size !== prev.size || added.length > 0;
      const pendingCenter = pendingCenterRef.current;
      const keep = keepCenteredRef.current;
      if (keep) {
        const expanded = expandedTxidRef.current;
        if (expanded === keep.txid) keep.opened = true;
        const pos = info.nodePositions.get(keep.txid);
        if (!pos || (keep.opened && expanded !== keep.txid)) keepCenteredRef.current = null;
        else {
          const at = `${pos.x},${pos.y},${pos.w},${pos.h},${info.containerWidth},${info.containerHeight}`;
          const moved = keep.at !== at;
          keep.at = at;
          if (moved && !changed && !pendingCenter) {
            const vt = centerTransform(keep.txid, scaleRef.current);
            if (vt) frame(vt);
          }
        }
      }
      if (!changed && !pendingFrameRef.current && !pendingCenter) return;
      pendingFrameRef.current = false;
      const fitAll = fitAllNextRef.current;
      fitAllNextRef.current = false;
      fittedKeysRef.current = keys;
      // The first framing of this graph opens on its newest roots
      const opening = prev.size === 0 || openingNextRef.current;
      openingNextRef.current = false;
      const bounds = timeline ? info.timelineBounds : undefined;
      centeredSinceFrameRef.current = null;
      // rAF: run after GraphCanvas's own first-render root centering
      requestAnimationFrame(() => {
        const pos = nodePositionsRef.current;
        const focus = [rootTxid, ...rootTxids, ...added].flatMap((id) => pos.get(id) ?? []);
        const newestRoots = [...rootTxids]
          .flatMap((id) => {
            const node = graphNodes.get(id);
            return node ? [node] : [];
          })
          .sort((a, b) => heightOf(b) - heightOf(a))
          .flatMap((node) => pos.get(node.txid) ?? []);
        const legendInset = legendOpenRef.current ? LEGEND_INSET : 0;
        const fitted = belowHeader(
          fitAll
            ? computeFitView([...pos.values()], fitDims())
            : opening && bounds
              ? computeTimelineOpeningView(bounds, [...pos.values()], fitDims(), legendInset)
              : opening
                ? computeNewestFitView(newestRoots, [...pos.values()], fitDims(), legendInset)
                : computeAutoFitView([...pos.values()], focus, fitDims()),
        );
        // A pending or just applied centre request keeps the fitted zoom but centres its node
        const target = pendingCenter ?? centeredSinceFrameRef.current;
        const center =
          target && pos.has(target) ? centerTransform(target, fitted?.scale ?? 1) : undefined;
        if (center) pendingCenterRef.current = null;
        const vt = center ?? fitted;
        if (vt) frame(vt);
      });
    },
    [
      handleLayoutComplete,
      rootTxid,
      rootTxids,
      graphNodes,
      nodePositionsRef,
      fitDims,
      centerTransform,
      dispatch,
      frame,
      timeline,
      belowHeader,
    ],
  );

  // ─── Stable callbacks ──────────────────────────────────
  const setViewTransform = useCallback(
    (vt: ViewTransform | undefined) => {
      dispatch({ type: 'SET_VIEW_TRANSFORM', vt });
    },
    [dispatch],
  );

  const setAnnotations = useCallback(
    (a: GraphAnnotation[]) => {
      dispatch({ type: 'SET_ANNOTATIONS', annotations: a });
    },
    [dispatch],
  );

  // The label file is plain JSON Lines, outside the encrypted workspace; say so like other exports
  const [exportNotice, setExportNotice] = useState<string>();
  const { undo, reset: resetGraph } = graph;
  const reset = useCallback(() => {
    resetGraph();
    dispatch({ type: 'RESET_VIEW' });
    setExportNotice(undefined);
  }, [resetGraph, dispatch]);

  const exportLabels =
    nodeLabels.size > 0 || edgeLabels.size > 0
      ? () => {
          const records = graphLabelsToBip329(nodeLabels, edgeLabels, edgesFromNodes(graph.nodes));
          downloadText(serializeBip329(records), 'graph-labels.jsonl');
          setExportNotice(
            t('graphExplorer.labelsExported', {
              count: records.length,
              defaultValue: 'Exported {{count}} graph label as unencrypted JSONL.',
              defaultValue_other: 'Exported {{count}} graph labels as unencrypted JSONL.',
            }),
          );
        }
      : undefined;

  // ─── Keyboard shortcuts (while focus is inside the explorer) ───
  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && pickMode) {
      dispatch({ type: 'SET_PICK_MODE', active: false });
      return;
    }
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Escape order (pick mode comes first): panel, selection, select mode
    if (e.key === 'Escape') {
      if (connection) {
        closeConnection();
        return;
      }
      if (selection.size > 0) {
        dispatch({ type: 'SET_SELECTION', txids: new Set() });
        return;
      }
      if (selectMode) {
        dispatch({ type: 'SET_SELECT_MODE', active: false });
        return;
      }
    }
    switch (e.key) {
      case 'g':
        handleToggleFingerprint();
        break;
      case 'l':
        cycleEdgeMode();
        break;
      case 't':
        toggleLayoutMode();
        break;
      case 'u':
        undo();
        break;
      case 'r':
        reset();
        break;
      case '+':
      case '=':
        zoomBy(1.25);
        break;
      case '-':
        zoomBy(1 / 1.25);
        break;
      case '0':
        handleFitView();
        break;
      case 'a':
        dispatch({ type: 'TOGGLE_ANNOTATE_MODE' });
        break;
      case 'f':
        toggleFullscreen();
        break;
    }
  };

  // Any canvas click ends the highlight; in pick mode a node click sets To instead
  const clearHighlight = () => dispatch({ type: 'SET_HIGHLIGHT', txids: new Set() });

  const canvasProps = {
    nodes: graph.nodes,
    rootTxid: graph.rootTxid,
    rootTxids: graph.rootTxids,
    loading: graph.loading,
    nodeCount: graph.nodeCount,
    maxNodes: graph.maxNodes,
    onCollapse: graph.collapse,
    expandedNodeTxid: graph.expandedNodeTxid,
    onToggleExpand: (txid: string) => {
      clearHighlight();
      if (pickMode) {
        dispatch({ type: 'PICK_NODE', txid });
        return;
      }
      if (graph.expandedNodeTxid !== txid) onSelectTx?.(txid);
      void graph.toggleExpand(txid);
    },
    onUserMove: () => {
      keepCenteredRef.current = null;
    },
    // A marker always opens its node (a second click keeps it open) and reveals the sidebar
    onAttention: (txid: string) => {
      clearHighlight();
      if (pickMode) {
        dispatch({ type: 'PICK_NODE', txid });
        return;
      }
      if (graph.expandedNodeTxid !== txid) {
        onSelectTx?.(txid);
        void graph.expandNode(txid);
      }
      dispatch({ type: 'SET_SIDEBAR_COLLAPSED', collapsed: false });
      onAttention?.(txid);
    },
    outspendCache: graph.outspendCache,
    onExpandInput: handleExpandInput,
    onExpandOutput: handleExpandOutput,
    onExpandPortInput: handleExpandPortInput,
    onExpandPortOutput: handleExpandPortOutput,
    tooltip,
    scrollRef,
    filter,
    hoveredNode,
    setHoveredNode: (txid: string | null) => {
      if (txid === null || pointerMovedRef.current) dispatch({ type: 'SET_HOVERED_NODE', txid });
    },
    selectedNode,
    setSelectedNode: (node: { txid: string; x: number; y: number } | null) => {
      if (!node) clearHighlight();
      dispatch({ type: 'SET_SELECTED_NODE', node });
    },
    focusedNode,
    highlightTxids,
    setFocusedNode: (txid: string | null) => dispatch({ type: 'SET_FOCUSED_NODE', txid }),
    heatMap: EMPTY_HEAT_MAP,
    heatMapActive: false,
    provenanceEdges,
    styleProvider,
    styleVersion: styleProvider?.version,
    fingerprintMode,
    changeOutputs,
    onLayoutComplete,
    nodePositionOverrides: positionOverrides,
    onNodePositionChange: handleNodePositionChange,
    annotations,
    annotateMode,
    onAnnotationsChange: setAnnotations,
    nodeLabels,
    onSetNodeLabel: handleSetNodeLabel,
    edgeLabels,
    onSetEdgeLabel: handleSetEdgeLabel,
    layoutMode: canvasLayoutMode,
    unbundledPairs,
    onToggleBundle: (key: string) => dispatch({ type: 'TOGGLE_BUNDLE', key }),
    selection,
    selectMode,
    excludedTxids,
    removableRoots: graph.addedRoots,
    // Once the explorer has framed the graph, a remounted canvas keeps that view
    autoCenter: !state.framed,
    timelineLabelInset: legendShown ? LEGEND_INSET : 0,
    // The explorer's key handler owns Escape while any of these is open
    escapeTaken: selection.size > 0 || selectMode || pickMode || !!connection,
    // In pick mode a click (with or without a modifier) sets the connection's To
    onToggleSelect: pickMode
      ? undefined
      : (txid: string) => dispatch({ type: 'TOGGLE_SELECTED', txid }),
  };

  const chips = (
    <FilterChips
      filter={filter}
      onToggleFilter={(key: keyof NodeFilter) => dispatch({ type: 'TOGGLE_FILTER', key })}
      hiddenCount={manualHiddenCount}
      onShowHidden={() => dispatch({ type: 'SET_HIDDEN', txids: new Set() })}
      isolate={
        isolate && isolateSeedCount > 0 ? { count: isolateSeedCount, hops: isolate.hops } : null
      }
      onClearIsolate={() => dispatch({ type: 'SET_ISOLATE', isolate: null })}
    />
  );

  const batchBar = selectedTxids.length > 0 && <BatchBar count={selectedTxids.length} {...batch} />;

  const legend = (
    <GraphLegend
      fingerprintMode={fingerprintMode}
      changeOutputs={changeOutputs}
      provenanceLegend={provenanceEdges ? styleProvider?.legend : undefined}
      defaultOpen={legendOpen}
      onOpenChange={changeLegendOpen}
    />
  );

  const connectionPanel = connection && (
    <ConnectionPanel
      from={connection.from}
      to={connection.to}
      onFieldChange={(field, value) => dispatch({ type: 'SET_CONNECTION_FIELD', field, value })}
      pickMode={pickMode}
      onTogglePick={() => dispatch({ type: 'SET_PICK_MODE', active: !pickMode })}
      onClose={closeConnection}
      search={connectionSearch}
      isAddress={isAddress}
      onAddPaths={handleAddPaths}
    />
  );

  const tooltipContent = <GraphTooltipContent tooltip={tooltip} scrollRef={scrollRef} />;

  const expandedTxid = graph.expandedNodeTxid;
  const sidebar =
    !sidebarTx || !expandedTxid ? null : sidebarCollapsed ? (
      <button
        type="button"
        onClick={() => dispatch({ type: 'SET_SIDEBAR_COLLAPSED', collapsed: false })}
        className="cgx-sidebar-reveal"
        title={t('graph.showSidebar', { defaultValue: 'Show sidebar' })}
        aria-label={t('graph.showSidebar', { defaultValue: 'Show sidebar' })}
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          aria-hidden
        >
          <polyline points="15 18 9 12 15 6" />
        </svg>
      </button>
    ) : (
      <GraphSidebar
        key={expandedTxid}
        tx={sidebarTx}
        outspends={graph.outspendCache.get(expandedTxid)}
        onClose={() => void graph.toggleExpand(expandedTxid)}
        onCollapse={() => dispatch({ type: 'SET_SIDEBAR_COLLAPSED', collapsed: true })}
        onExpandInput={handleExpandInput}
        onExpandOutput={handleExpandOutput}
        changeOutputs={changeOutputs}
        onToggleChange={toggleChange}
        onAutoTrace={graph.autoTrace}
        autoTracing={graph.autoTracing}
        autoTraceProgress={graph.autoTraceProgress}
        onCancelAutoTrace={graph.cancelAutoTrace}
        autoTraceStop={graph.lastAutoTraceStop}
        onSetAsRoot={onSetAsRoot}
        onFindConnection={graph.fetcher ? openConnection : undefined}
        actions={sidebarActions?.(expandedTxid)}
        panel={sidebarPanel?.(expandedTxid)}
      />
    );

  const lastError =
    graph.errors.size > 0 && graph.loading.size === 0 ? [...graph.errors.values()].at(-1) : null;

  return (
    <div
      className={`cgx-explorer${isExpanded ? ' cgx-explorer--fullscreen' : ''}${className ? ` ${className}` : ''}`}
      role={isExpanded ? 'dialog' : undefined}
      aria-modal={isExpanded || undefined}
      aria-label={t('graphExplorer.label', { defaultValue: 'Transaction graph' })}
      onKeyDown={handleKey}
      onMouseMove={(e) => {
        if (e.movementX || e.movementY) pointerMovedRef.current = true;
      }}
    >
      <div className="cgx-explorer__top">
        <GraphToolbar
          nodeCount={graph.nodeCount}
          maxNodes={graph.maxNodes}
          hiddenCount={hiddenCount}
          canUndo={graph.canUndo}
          fingerprintMode={fingerprintMode}
          edgeMode={edgeMode}
          hasProvenance={hasProvenance}
          onToggleFingerprint={handleToggleFingerprint}
          onCycleEdgeMode={cycleEdgeMode}
          onUndo={undo}
          onReset={reset}
          onZoomIn={() => zoomBy(1.25)}
          onZoomOut={() => zoomBy(1 / 1.25)}
          onFitView={handleFitView}
          isFullscreen={isExpanded}
          onToggleFullscreen={toggleFullscreen}
          annotateMode={annotateMode}
          onToggleAnnotateMode={() => dispatch({ type: 'TOGGLE_ANNOTATE_MODE' })}
          onFindConnection={
            graph.fetcher ? () => (connection ? closeConnection() : openConnection()) : undefined
          }
          findConnectionOpen={!!connection}
          layoutMode={layoutMode}
          onToggleLayoutMode={toggleLayoutMode}
          selectMode={selectMode}
          onToggleSelectMode={() => dispatch({ type: 'SET_SELECT_MODE', active: !selectMode })}
          onExportLabels={exportLabels}
          timeline={timeline}
          onSetTimeline={setTimeline}
        />
        {chips}
      </div>
      <GraphViewport
        key={`${theme}:${accentTheme}`}
        canvasProps={canvasProps}
        viewTransform={viewTransform}
        onViewTransformChange={setViewTransform}
        scrollRef={scrollRef}
        legend={
          <>
            {legend}
            {connectionPanel}
            {batchBar}
          </>
        }
        tooltipContent={tooltipContent}
        sidebar={sidebar}
      />
      <div className="cgx-explorer__status" role="status">
        {graph.nodeCount >= graph.maxNodes && (
          <p className="cgx-warn">
            {t('graphExplorer.maxNodesReached', {
              max: graph.maxNodes,
              defaultValue:
                'Maximum number of nodes reached ({{max}}). Remove some nodes before expanding further.',
            })}
          </p>
        )}
        {graph.loading.size > 0 && (
          <p className="cgx-muted">
            {t('graphExplorer.fetching', { defaultValue: 'Fetching transactions...' })}
          </p>
        )}
        {exportNotice && <p className="cgx-muted">{exportNotice}</p>}
        {lastError && (
          <p className="cgx-warn" data-testid="graph-error">
            {lastError}
          </p>
        )}
      </div>
    </div>
  );
}
