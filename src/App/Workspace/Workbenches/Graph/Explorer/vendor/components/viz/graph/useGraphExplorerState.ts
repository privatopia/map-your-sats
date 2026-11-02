// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
/**
 * Reducer-based state management for GraphExplorer.
 *
 * Replaces 18+ individual useState calls with a single useReducer,
 * grouping all boolean flags, mode state, and data collections.
 *
 * Heat map, automatic change marking and saved-graph restore are removed. Labels,
 * annotations and manual change marks live in memory only.
 */

import { useReducer, useCallback, useRef } from 'react';
import type { GraphAnnotation, GraphLayoutMode } from '../../../lib/graph/annotation-types';
import type { NodeFilter, ViewTransform } from './types';

// ─── State ──────────────────────────────────────────────────────────

/** "default": script-type colouring; "provenance": the host's GraphStyleProvider.edgeStyle. */
export type EdgeMode = 'default' | 'provenance';

export interface GraphExplorerState {
  // Interaction
  hoveredNode: string | null;
  selectedNode: { txid: string; x: number; y: number } | null;
  focusedNode: string | null;
  filter: NodeFilter;
  sidebarCollapsed: boolean;

  // Node position overrides from dragging (and expansion seeds), per layout mode.
  /** Hops-mode positions: the ones saved with the graph. */
  nodePositionOverrides: Map<string, { x: number; y: number }>;
  /** Time-mode drags: session-only, never saved, dropped when leaving time mode. */
  timePositionOverrides: Map<string, { x: number; y: number }>;

  // Column layout
  /** The compact layout's columns: expansion depth or chronological. */
  layoutMode: GraphLayoutMode;
  /** The timeline (time columns, wallet lanes) replaces the compact layout while on. */
  timeline: boolean;
  /** Port-mode parallel-output bundles ("from->to") shown as separate beziers. */
  unbundledPairs: Set<string>;

  // Annotations
  annotations: GraphAnnotation[];
  annotateMode: boolean;

  // Labels
  nodeLabels: Map<string, string>;
  edgeLabels: Map<string, string>;

  // View
  viewTransform: ViewTransform | undefined;
  /** The explorer has framed the graph at least once; a remounted canvas then keeps the view. */
  framed: boolean;

  // Edge coloring
  edgeMode: EdgeMode;

  // Fingerprint mode
  fingerprintMode: boolean;

  // Change marking
  changeOutputs: Set<string>;

  // Layout info
  visibleCount: number;

  // Find connection panel (null = closed)
  connection: { from: string; to: string } | null;
  /** The next node click sets the connection's To. */
  pickMode: boolean;
  /** Transient focus-ring set (an added path), cleared by the next canvas click. */
  highlightTxids: Set<string>;

  // Multi-select and batch actions
  /** Selected txids (modifier-click or select mode); selecting never opens the sidebar. */
  selection: Set<string>;
  /** Manually hidden txids (saved with the graph). */
  hidden: Set<string>;
  /** Show only nodes within `hops` of these txids (not saved). */
  isolate: { txids: Set<string>; hops: 1 | 2 } | null;
  /** Touch: a node tap toggles its selection. */
  selectMode: boolean;
}

// ─── Actions ────────────────────────────────────────────────────────

type GraphExplorerAction =
  | { type: 'SET_HOVERED_NODE'; txid: string | null }
  | { type: 'SET_SELECTED_NODE'; node: { txid: string; x: number; y: number } | null }
  | { type: 'SET_FOCUSED_NODE'; txid: string | null }
  | { type: 'SET_FILTER'; filter: NodeFilter }
  | { type: 'TOGGLE_FILTER'; key: keyof NodeFilter }
  | { type: 'SET_SIDEBAR_COLLAPSED'; collapsed: boolean }
  | { type: 'SET_NODE_POSITION'; txid: string; x: number; y: number }
  | { type: 'TOGGLE_LAYOUT_MODE' }
  | { type: 'SET_TIMELINE'; on: boolean }
  | { type: 'TOGGLE_BUNDLE'; key: string }
  | { type: 'RESET_VIEW' }
  | { type: 'SET_NODE_POSITION_OVERRIDES'; overrides: Map<string, { x: number; y: number }> }
  | { type: 'SET_ANNOTATIONS'; annotations: GraphAnnotation[] }
  | { type: 'TOGGLE_ANNOTATE_MODE' }
  | { type: 'SET_NODE_LABEL'; txid: string; label: string }
  | { type: 'SET_EDGE_LABEL'; key: string; label: string }
  | { type: 'SET_NODE_LABELS'; labels: Map<string, string> }
  | { type: 'SET_EDGE_LABELS'; labels: Map<string, string> }
  | { type: 'SET_LABELS'; nodeLabels: Map<string, string>; edgeLabels: Map<string, string> }
  /** `framed`: set by the explorer's own framing (fit, centring), not by pan or zoom gestures. */
  | { type: 'SET_VIEW_TRANSFORM'; vt: ViewTransform | undefined; framed?: boolean }
  | { type: 'SET_EDGE_MODE'; mode: EdgeMode }
  | { type: 'CYCLE_EDGE_MODE'; hasProvenance: boolean }
  | { type: 'SET_FINGERPRINT_MODE'; active: boolean }
  | { type: 'TOGGLE_FINGERPRINT' }
  | { type: 'SET_CHANGE_OUTPUTS'; outputs: Set<string> }
  | { type: 'TOGGLE_CHANGE_OUTPUT'; txid: string; outputIndex: number }
  | { type: 'SET_VISIBLE_COUNT'; count: number }
  | { type: 'CLEAR_FULLSCREEN' }
  | { type: 'OPEN_CONNECTION'; from: string }
  | { type: 'CLOSE_CONNECTION' }
  | { type: 'SET_CONNECTION_FIELD'; field: 'from' | 'to'; value: string }
  | { type: 'SET_PICK_MODE'; active: boolean }
  | { type: 'PICK_NODE'; txid: string }
  | { type: 'SET_HIGHLIGHT'; txids: Set<string> }
  | { type: 'TOGGLE_SELECTED'; txid: string }
  | { type: 'SET_SELECTION'; txids: Set<string> }
  /** Drops selected txids that are not laid out (filtered, hidden, isolated away, removed). */
  | { type: 'PRUNE_SELECTION'; visible: ReadonlyMap<string, unknown> | ReadonlySet<string> }
  | { type: 'HIDE_NODES'; txids: Set<string> }
  | { type: 'SET_HIDDEN'; txids: Set<string> }
  | { type: 'SET_ISOLATE'; isolate: { txids: Set<string>; hops: 1 | 2 } | null }
  | { type: 'SET_SELECT_MODE'; active: boolean };

// ─── Reducer ────────────────────────────────────────────────────────

function graphExplorerReducer(
  state: GraphExplorerState,
  action: GraphExplorerAction,
): GraphExplorerState {
  switch (action.type) {
    case 'SET_HOVERED_NODE':
      return { ...state, hoveredNode: action.txid };
    case 'SET_SELECTED_NODE':
      return { ...state, selectedNode: action.node };
    case 'SET_FOCUSED_NODE':
      return { ...state, focusedNode: action.txid };
    case 'SET_FILTER':
      return { ...state, filter: action.filter };
    case 'TOGGLE_FILTER':
      return { ...state, filter: { ...state.filter, [action.key]: !state.filter[action.key] } };
    case 'SET_SIDEBAR_COLLAPSED':
      return { ...state, sidebarCollapsed: action.collapsed };
    case 'SET_NODE_POSITION': {
      const field =
        state.timeline || state.layoutMode === 'time'
          ? 'timePositionOverrides'
          : 'nodePositionOverrides';
      const next = new Map(state[field]);
      next.set(action.txid, { x: action.x, y: action.y });
      return { ...state, [field]: next };
    }
    case 'TOGGLE_LAYOUT_MODE':
      // A hops x means nothing on a time axis: each mode has its own overrides,
      // and time mode always starts clean
      return {
        ...state,
        layoutMode: state.layoutMode === 'time' ? 'hops' : 'time',
        timePositionOverrides: new Map(),
      };
    case 'SET_TIMELINE':
      // Time-mode drags are session-only and mean nothing in the other layout
      return state.timeline === action.on
        ? state
        : { ...state, timeline: action.on, timePositionOverrides: new Map() };
    case 'TOGGLE_BUNDLE': {
      const next = new Set(state.unbundledPairs);
      if (next.has(action.key)) next.delete(action.key);
      else next.add(action.key);
      return { ...state, unbundledPairs: next };
    }
    case 'RESET_VIEW':
      return {
        ...state,
        unbundledPairs: new Set(),
        nodePositionOverrides: new Map(),
        timePositionOverrides: new Map(),
        selection: new Set(),
        hidden: new Set(),
        isolate: null,
        highlightTxids: new Set(),
      };
    case 'SET_NODE_POSITION_OVERRIDES':
      return { ...state, nodePositionOverrides: action.overrides };
    case 'SET_ANNOTATIONS':
      return { ...state, annotations: action.annotations };
    case 'TOGGLE_ANNOTATE_MODE':
      return { ...state, annotateMode: !state.annotateMode };
    case 'SET_NODE_LABEL': {
      const next = new Map(state.nodeLabels);
      if (action.label) next.set(action.txid, action.label);
      else next.delete(action.txid);
      return { ...state, nodeLabels: next };
    }
    case 'SET_EDGE_LABEL': {
      const next = new Map(state.edgeLabels);
      if (action.label) next.set(action.key, action.label);
      else next.delete(action.key);
      return { ...state, edgeLabels: next };
    }
    case 'SET_NODE_LABELS':
      return { ...state, nodeLabels: action.labels };
    case 'SET_LABELS':
      return { ...state, nodeLabels: action.nodeLabels, edgeLabels: action.edgeLabels };
    case 'SET_EDGE_LABELS':
      return { ...state, edgeLabels: action.labels };
    case 'SET_VIEW_TRANSFORM':
      return { ...state, viewTransform: action.vt, framed: state.framed || !!action.framed };
    case 'SET_EDGE_MODE':
      return { ...state, edgeMode: action.mode };
    case 'CYCLE_EDGE_MODE':
      if (!action.hasProvenance)
        return state.edgeMode === 'default' ? state : { ...state, edgeMode: 'default' };
      return { ...state, edgeMode: state.edgeMode === 'default' ? 'provenance' : 'default' };
    case 'SET_FINGERPRINT_MODE':
      return { ...state, fingerprintMode: action.active };
    case 'TOGGLE_FINGERPRINT':
      return { ...state, fingerprintMode: !state.fingerprintMode };
    case 'SET_CHANGE_OUTPUTS':
      return { ...state, changeOutputs: action.outputs };
    case 'TOGGLE_CHANGE_OUTPUT': {
      const key = `${action.txid}:${action.outputIndex}`;
      const next = new Set(state.changeOutputs);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return { ...state, changeOutputs: next };
    }
    case 'SET_VISIBLE_COUNT':
      return { ...state, visibleCount: action.count };
    case 'CLEAR_FULLSCREEN':
      return { ...state, selectedNode: null, viewTransform: { x: 0, y: 0, scale: 1 } };
    case 'OPEN_CONNECTION':
      // From follows the node it was opened from; an open panel keeps its To
      return { ...state, connection: { from: action.from, to: state.connection?.to ?? '' } };
    case 'CLOSE_CONNECTION':
      return { ...state, connection: null, pickMode: false };
    case 'SET_CONNECTION_FIELD':
      return state.connection
        ? { ...state, connection: { ...state.connection, [action.field]: action.value } }
        : state;
    case 'SET_PICK_MODE':
      return { ...state, pickMode: action.active && !!state.connection };
    case 'PICK_NODE':
      return state.connection
        ? { ...state, pickMode: false, connection: { ...state.connection, to: action.txid } }
        : state;
    case 'SET_HIGHLIGHT':
      return state.highlightTxids.size === 0 && action.txids.size === 0
        ? state
        : { ...state, highlightTxids: action.txids };
    case 'TOGGLE_SELECTED': {
      const next = new Set(state.selection);
      if (next.has(action.txid)) next.delete(action.txid);
      else next.add(action.txid);
      return { ...state, selection: next };
    }
    case 'SET_SELECTION':
      return state.selection.size === 0 && action.txids.size === 0
        ? state
        : { ...state, selection: action.txids };
    case 'PRUNE_SELECTION': {
      const kept = [...state.selection].filter((txid) => action.visible.has(txid));
      return kept.length === state.selection.size ? state : { ...state, selection: new Set(kept) };
    }
    case 'HIDE_NODES':
      // Hidden nodes leave the selection: the batch bar only counts what is on screen
      return {
        ...state,
        hidden: new Set([...state.hidden, ...action.txids]),
        selection: new Set(),
      };
    case 'SET_HIDDEN':
      return { ...state, hidden: action.txids };
    case 'SET_ISOLATE':
      return { ...state, isolate: action.isolate };
    case 'SET_SELECT_MODE':
      return { ...state, selectMode: action.active };
    default:
      return state;
  }
}

/** The position overrides of the active layout mode (what the canvas lays out with). */
export function activePositionOverrides(
  state: GraphExplorerState,
): Map<string, { x: number; y: number }> {
  return state.timeline || state.layoutMode === 'time'
    ? state.timePositionOverrides
    : state.nodePositionOverrides;
}

/** The layout the canvas draws: the timeline, or the compact layout's mode. */
export function activeLayoutMode(state: GraphExplorerState): GraphLayoutMode {
  return state.timeline ? 'lanes' : state.layoutMode;
}

// ─── Initial state factory ──────────────────────────────────────────

function createInitialState({
  edgeMode: initialEdgeMode,
  layoutMode: initialLayoutMode,
  timeline: initialTimeline,
}: {
  edgeMode: EdgeMode;
  layoutMode: GraphLayoutMode;
  timeline: boolean;
}): GraphExplorerState {
  return {
    hoveredNode: null,
    selectedNode: null,
    focusedNode: null,
    filter: { showCoinJoin: true, showEntity: true, showStandard: true },
    sidebarCollapsed: typeof window !== 'undefined' && window.innerWidth < 640,
    nodePositionOverrides: new Map(),
    timePositionOverrides: new Map(),
    layoutMode: initialLayoutMode,
    timeline: initialTimeline,
    unbundledPairs: new Set(),
    annotations: [],
    annotateMode: false,
    nodeLabels: new Map(),
    edgeLabels: new Map(),
    viewTransform: { x: 0, y: 0, scale: 1 },
    framed: false,
    edgeMode: initialEdgeMode,
    fingerprintMode: false,
    changeOutputs: new Set(),
    visibleCount: 0,
    connection: null,
    pickMode: false,
    highlightTxids: new Set(),
    selection: new Set(),
    hidden: new Set(),
    isolate: null,
    selectMode: false,
  };
}

// ─── Hook ───────────────────────────────────────────────────────────

/**
 * The initial modes are read once: provenance colouring starts on when the host supplies styles,
 * a graph built from several roots starts on the time axis, and `initialTimeline` starts on the
 * timeline layout.
 */
export function useGraphExplorerState(
  initialEdgeMode: EdgeMode = 'default',
  initialLayoutMode: GraphLayoutMode = 'hops',
  initialTimeline = false,
) {
  const [state, dispatch] = useReducer(
    graphExplorerReducer,
    { edgeMode: initialEdgeMode, layoutMode: initialLayoutMode, timeline: initialTimeline },
    createInitialState,
  );

  const toggleChange = useCallback((txid: string, outputIndex: number) => {
    dispatch({ type: 'TOGGLE_CHANGE_OUTPUT', txid, outputIndex });
  }, []);

  const handleNodePositionChange = useCallback((txid: string, x: number, y: number) => {
    dispatch({ type: 'SET_NODE_POSITION', txid, x, y });
  }, []);

  const handleSetNodeLabel = useCallback((txid: string, label: string) => {
    dispatch({ type: 'SET_NODE_LABEL', txid, label });
  }, []);

  const handleSetLabels = useCallback(
    (nodeLabels: Map<string, string>, edgeLabels: Map<string, string>) => {
      dispatch({ type: 'SET_LABELS', nodeLabels, edgeLabels });
    },
    [],
  );

  const handleSetEdgeLabel = useCallback((key: string, label: string) => {
    dispatch({ type: 'SET_EDGE_LABEL', key, label });
  }, []);

  const handleToggleFingerprint = useCallback(() => {
    dispatch({ type: 'TOGGLE_FINGERPRINT' });
  }, []);

  const nodePositionsRef = useRef<Map<string, { x: number; y: number; w: number; h: number }>>(
    new Map(),
  );
  const containerDimsRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const timelineBoundsRef = useRef<{ x: number; y: number; w: number; h: number } | undefined>(
    undefined,
  );

  const handleLayoutComplete = useCallback(
    (info: {
      visibleCount: number;
      nodePositions: Map<string, { x: number; y: number; w: number; h: number }>;
      containerWidth: number;
      containerHeight: number;
      timelineBounds?: { x: number; y: number; w: number; h: number };
    }) => {
      dispatch({ type: 'SET_VISIBLE_COUNT', count: info.visibleCount });
      nodePositionsRef.current = info.nodePositions;
      timelineBoundsRef.current = info.timelineBounds;
      containerDimsRef.current = { width: info.containerWidth, height: info.containerHeight };
    },
    [],
  );

  const handleFullscreenExit = useCallback(() => {
    dispatch({ type: 'CLEAR_FULLSCREEN' });
  }, []);

  return {
    state,
    dispatch,
    toggleChange,
    handleNodePositionChange,
    handleSetNodeLabel,
    handleSetEdgeLabel,
    handleSetLabels,
    handleToggleFingerprint,
    handleLayoutComplete,
    handleFullscreenExit,
    nodePositionsRef,
    containerDimsRef,
    timelineBoundsRef,
  };
}
