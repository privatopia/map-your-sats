// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { useMemo, useRef, useEffect, useState, useCallback } from 'react';
import { useTheme } from '../../../hooks/useTheme';
import { ChartDefs } from '../shared/ChartDefs';
import { SCROLL_MARGIN_X, SCROLL_MARGIN_Y } from './constants';
import { GraphSvgDefs } from './GraphSvgDefs';
import { GraphMinimap } from './GraphMinimap';
import { compactRecordPositions, placeCompactCenters } from './compactRecordLayout';
import { CompactRecordBoxes } from './CompactRecordBoxes';
import { GraphEdges } from './GraphEdges';
import { GraphEdgeLabels } from './GraphEdgeLabels';
import { usePanZoom } from './usePanZoom';
import { useNodeDragging } from './useNodeDragging';
import { useKeyboardNavigation } from './useKeyboardNavigation';
import { useLabelEditor } from './useLabelEditor';
import { useGraphLayout } from './useGraphLayout';
import { GraphAnnotations } from './GraphAnnotations';
import { GraphNodeRenderer } from './GraphNodeRenderer';
import { TimelineBackground, TimelineOverlay } from './TimelineAxis';
import {
  NodeNotice,
  TimelineBoxLanes,
  TimelineChipLines,
  TimelineChips,
  TimelineEdgeAmounts,
} from './TimelineMarks';
import { formatSats } from '../../../lib/format';
import { createPortal } from 'react-dom';
import type { GraphCanvasProps, LayoutNode } from './types';
import { isOpReturnOutput } from '../../../lib/analysis/heuristics/tx-utils';

export function GraphCanvas({
  nodes,
  rootTxid,
  rootTxids,
  walletUtxos,
  nodeCount,
  maxNodes,
  loading,
  onExpandInput,
  onExpandOutput,
  onCollapse,
  onAttention,
  onUserMove,
  containerWidth,
  containerHeight,
  tooltip,
  scrollRef,
  filter,
  hoveredNode,
  setHoveredNode,
  selectedNode,
  setSelectedNode,
  focusedNode,
  highlightTxids,
  setFocusedNode,
  heatMap,
  heatMapActive,
  isFullscreen,
  viewTransform,
  onViewTransformChange,
  provenanceEdges,
  styleProvider,
  styleVersion,
  fingerprintMode,
  changeOutputs,
  expandedNodeTxid,
  onToggleExpand,
  onExpandPortInput,
  onExpandPortOutput,
  outspendCache,
  onLayoutComplete,
  compact,
  compactRecords,
  onOpenBooking,
  onSelectArea,
  nodePositionOverrides,
  onNodePositionChange,
  annotations,
  annotateMode,
  onAnnotationsChange,
  nodeLabels,
  onSetNodeLabel,
  edgeLabels,
  onSetEdgeLabel,
  unbundledPairs,
  onToggleBundle,
  selection,
  onToggleSelect,
  selectMode,
  excludedTxids,
  escapeTaken,
  removableRoots,
  autoCenter = true,
  timelineLabelInset,
  formatAmount = formatSats,
  minimapHost,
  followBlocked,
  nodeNotice,
  onLaneActivate,
}: GraphCanvasProps) {
  // Subscribe to accent changes so SVG_COLORS.bitcoin resolves fresh values on re-render
  useTheme();
  const atCapacity = nodeCount >= maxNodes;
  const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null);
  const [hoveredPort, setHoveredPort] = useState<string | null>(null);
  // The open box whose "+N more" rows were clicked: it lists every port
  const [allPortsOf, setAllPortsOf] = useState<string | null>(null);
  // Suppress tooltips on touch devices (conflicts with tap-to-expand sidebar)
  const isTouchRef = useRef(false);
  useEffect(() => {
    const onTouch = () => {
      isTouchRef.current = true;
    };
    window.addEventListener('touchstart', onTouch, { once: true, passive: true });
    return () => window.removeEventListener('touchstart', onTouch);
  }, []);

  // ─── Node dragging ──────────────────────────────────────────────
  const { draggingTxid, handleNodeMouseDown, handleNodeTouchStart, justDraggedRef } =
    useNodeDragging({
      onNodePositionChange: selectMode ? undefined : onNodePositionChange,
      viewTransform,
      annotateMode,
    });

  // ─── Inline label editing (node/edge annotations) ──────────
  const {
    editingLabel,
    editLabelText,
    setEditLabelText,
    startEditNodeLabel,
    startEditEdgeLabel,
    commitLabel,
  } = useLabelEditor({ nodeLabels, edgeLabels, onSetNodeLabel, onSetEdgeLabel });

  // Pan/zoom/pinch interaction (fullscreen transform mode)
  const handlePanStartDismiss = useCallback(() => {
    onUserMove?.();
    setSelectedNode(null);
    tooltip.hideTooltip();
    setHoveredNode(null);
    setHoveredEdgeKey(null);
  }, [setSelectedNode, tooltip, setHoveredNode, onUserMove]);
  const handleWheelDismiss = useCallback(() => {
    onUserMove?.();
    tooltip.hideTooltip();
  }, [tooltip, onUserMove]);
  const { svgRef, wrapperRef, isPanning, handlePanStart } = usePanZoom({
    viewTransform,
    onViewTransformChange,
    scrollRef,
    onPanStart: handlePanStartDismiss,
    onWheel: handleWheelDismiss,
  });

  // Convert graph coordinates to screen coordinates (accounts for scroll or view transform)
  const toScreen = useCallback(
    (gx: number, gy: number) => {
      if (viewTransform) {
        return {
          x: gx * viewTransform.scale + viewTransform.x,
          y: gy * viewTransform.scale + viewTransform.y,
        };
      }
      const sx = scrollRef.current?.scrollLeft ?? 0;
      const sy = scrollRef.current?.scrollTop ?? 0;
      return { x: gx - sx, y: gy - sy };
    },
    [viewTransform, scrollRef],
  );

  // ─── Layout + derived graph data ──────────────────────────────
  const {
    layoutNodes,
    edges,
    width,
    height,
    nodePositions,
    portPositions,
    maxEdgeValue,
    edgeScriptInfo,
    provenanceEdgeStyles,
    hoveredEdges,
    focusSpotlight,
    timeline,
    openPorts,
  } = useGraphLayout({
    compactRecords,
    nodes,
    rootTxid,
    filter,
    rootTxids,
    expandedNodeTxid,
    compact,
    nodePositionOverrides,
    styleProvider,
    styleVersion,
    provenanceEdges,
    hoveredNode,
    excludedTxids,
    allPorts: !!expandedNodeTxid && allPortsOf === expandedNodeTxid,
  });

  const recordCenters = useMemo(
    () =>
      compact && compactRecords?.nodes.length ? compactRecordPositions(compactRecords) : undefined,
    [compact, compactRecords],
  );
  const recordDrag = useMemo(
    () => ({ handleNodeMouseDown, handleNodeTouchStart, justDraggedRef }),
    [handleNodeMouseDown, handleNodeTouchStart, justDraggedRef],
  );
  const recordLayout = useMemo(
    () =>
      recordCenters
        ? placeCompactCenters(
            recordCenters,
            nodePositions,
            compactRecords!.nodes,
            nodePositionOverrides,
          )
        : undefined,
    [recordCenters, nodePositions, compactRecords, nodePositionOverrides],
  );
  const skipAreaClick = useRef(false);
  const [marquee, setMarquee] = useState<{
    x: number;
    y: number;
    endX: number;
    endY: number;
    pointer: number;
    add: boolean;
  }>();
  const selectingArea = !!(selectMode && onSelectArea && !annotateMode && onToggleSelect);
  const localPoint = (event: React.PointerEvent<SVGElement>) => {
    const bounds = svgRef.current!.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };
  function finishMarquee(event: React.PointerEvent<SVGSVGElement>) {
    if (!marquee || marquee.pointer !== event.pointerId) return;
    setMarquee(undefined);
    if (!selectingArea) return;
    const end = localPoint(event),
      transform = viewTransform ?? { x: 0, y: 0, scale: 1 };
    const moved = Math.hypot(end.x - marquee.x, end.y - marquee.y) > 3;
    if (
      !moved &&
      !(event.target instanceof Element && event.target.hasAttribute('data-board-background'))
    )
      return;
    skipAreaClick.current = moved;
    const minX = (Math.min(end.x, marquee.x) - transform.x) / transform.scale;
    const maxX = (Math.max(end.x, marquee.x) - transform.x) / transform.scale;
    const minY = (Math.min(end.y, marquee.y) - transform.y) / transform.scale;
    const maxY = (Math.max(end.y, marquee.y) - transform.y) / transform.scale;
    const hits = (b: { x: number; y: number; w: number; h: number }) =>
      b.x <= maxX && b.x + b.w >= minX && b.y <= maxY && b.y + b.h >= minY;
    const ids: string[] = [];
    for (const [txid, box] of nodePositions) if (hits(box)) ids.push('tx:' + txid);
    for (const n of compactRecords?.nodes ?? []) {
      const box = recordLayout?.positions.get(n.id);
      if (n.reference && box && hits(box)) ids.push(n.reference);
    }
    onSelectArea?.(ids, marquee.add);
  }
  // Report visible count to parent (eliminates redundant layout call)
  useEffect(() => {
    onLayoutComplete?.({
      visibleCount: layoutNodes.length,
      nodePositions,
      containerWidth,
      containerHeight: containerHeight ?? 0,
      timelineBounds: timeline?.bounds,
      recordBounds: recordLayout?.bounds,
      focusRecordBox: compactRecords?.focusRecord
        ? recordLayout?.positions.get(compactRecords.focusRecord)
        : undefined,
      timelineMarks: timeline?.boxes.flatMap((box) => {
        const band = timeline.bands.find((entry) => entry.id === box.laneId)!;
        return box.edges.map((edge) => ({ x: edge.to.x - 2, y: band.y, w: 4, h: band.height }));
      }),
    });
  }, [
    layoutNodes.length,
    nodePositions,
    onLayoutComplete,
    recordLayout,
    compactRecords?.focusRecord,
    containerWidth,
    containerHeight,
    timeline,
  ]);

  // Auto-center on first render when viewTransform is available.
  // GraphCanvas knows the real containerWidth/containerHeight from ParentSize,
  // so it can compute the correct centering without guessing.
  const hasAutoCenteredRef = useRef(false);
  useEffect(() => {
    if (!onViewTransformChange || hasAutoCenteredRef.current || !autoCenter) return;
    if (layoutNodes.length === 0 || containerWidth <= 0) return;
    const ch = containerHeight ?? 0;
    if (ch <= 0) return;

    hasAutoCenteredRef.current = true;
    const roots = layoutNodes.filter((n) => n.isRoot);
    const targets = roots.length > 0 ? roots : layoutNodes;
    const avgX = targets.reduce((s, n) => s + n.x + n.width / 2, 0) / targets.length;
    const avgY = targets.reduce((s, n) => s + n.y + n.height / 2, 0) / targets.length;
    onViewTransformChange({ x: containerWidth / 2 - avgX, y: ch / 2 - avgY, scale: 1 });
  }, [layoutNodes, containerWidth, containerHeight, onViewTransformChange, autoCenter]);

  const svgWidth = Math.max(containerWidth, width);
  const svgHeight = Math.max(isFullscreen ? (containerHeight ?? height) : height, 150);

  // Keyboard navigation
  const handleKeyDown = useKeyboardNavigation({
    focusedNode,
    setFocusedNode,
    layoutNodes,
    nodes,
    rootTxid,
    atCapacity,
    expandedNodeTxid,
    onExpandInput,
    onExpandOutput,
    onCollapse,
    onToggleExpand,
    escapeHandledAbove: escapeTaken,
    onToggleSelect,
    selectMode,
  });

  // Auto-scroll to keep focused node visible
  useEffect(() => {
    if (!focusedNode || !scrollRef.current) return;
    const node = layoutNodes.find((n) => n.txid === focusedNode);
    if (!node) return;
    const el = scrollRef.current;
    const nodeCenter = node.x + node.width / 2;
    const nodeMiddle = node.y + node.height / 2;
    const viewLeft = el.scrollLeft;
    const viewRight = viewLeft + el.clientWidth;
    const viewTop = el.scrollTop;
    const viewBottom = viewTop + el.clientHeight;

    if (nodeCenter < viewLeft + SCROLL_MARGIN_X || nodeCenter > viewRight - SCROLL_MARGIN_X) {
      el.scrollLeft = nodeCenter - el.clientWidth / 2;
    }
    if (nodeMiddle < viewTop + SCROLL_MARGIN_Y || nodeMiddle > viewBottom - SCROLL_MARGIN_Y) {
      el.scrollTop = nodeMiddle - el.clientHeight / 2;
    }
  }, [focusedNode, layoutNodes, scrollRef]);

  // Auto-scroll to center the root transaction node(s) on first render only
  // (scroll mode only: with a view transform, scrolling the overflow-hidden
  // container would shift the whole canvas off-screen on narrow viewports)
  const hasCentered = useRef(false);
  const usesTransform = !!viewTransform;
  useEffect(() => {
    if (hasCentered.current || usesTransform) return;
    const el = scrollRef.current;
    if (!el) return;
    const rootNodes = layoutNodes.filter((n) => n.isRoot);
    if (rootNodes.length === 0) return;
    hasCentered.current = true;
    const avgX = rootNodes.reduce((s, n) => s + n.x + n.width / 2, 0) / rootNodes.length;
    el.scrollLeft = avgX - el.clientWidth / 2;
  }, [layoutNodes, scrollRef, usesTransform]);

  // Handle double-click: expand all connected UTXOs (up to 5 per direction)
  const handleNodeDoubleClick = useCallback(
    (node: LayoutNode) => {
      if (atCapacity) return;
      // Expand backward: first 5 non-coinbase inputs not already in graph
      let expanded = 0;
      for (const [i, vin] of node.tx.vin.entries()) {
        if (expanded >= 5) break;
        if (!vin.is_coinbase && !nodes.has(vin.txid)) {
          onExpandInput(node.txid, i);
          expanded++;
        }
      }
      // Expand forward: first 5 spendable outputs not already consumed
      expanded = 0;
      const consumedOutputs = new Set<number>();
      for (const [, n] of nodes) {
        for (const vin of n.tx.vin) {
          if (vin.txid === node.txid && vin.vout !== undefined) consumedOutputs.add(vin.vout);
        }
      }
      for (const [i, out] of node.tx.vout.entries()) {
        if (expanded >= 5) break;
        if (consumedOutputs.has(i)) continue;
        if (isOpReturnOutput(out) || out.value === 0) continue;
        onExpandOutput(node.txid, i);
        expanded++;
      }
    },
    [nodes, atCapacity, onExpandInput, onExpandOutput],
  );

  // Handle node click - toggle expansion (UTXO ports) or floating analysis panel
  const handleNodeClick = useCallback(
    (node: LayoutNode, currentSelected: string | null, e?: React.MouseEvent) => {
      // In annotate mode, clicking a node opens its label editor
      if (annotateMode && onSetNodeLabel) {
        startEditNodeLabel(node.txid);
        return;
      }
      // Ctrl/Cmd/Shift-click (or a tap in select mode) toggles the selection, never the sidebar
      if (onToggleSelect && (selectMode || e?.ctrlKey || e?.metaKey || e?.shiftKey)) {
        onToggleSelect(node.txid);
        return;
      }
      // If expansion is available, toggle the expanded UTXO port view
      if (onToggleExpand) {
        onToggleExpand(node.txid);
        return;
      }
      // Fallback: toggle floating analysis panel
      if (currentSelected === node.txid) {
        setSelectedNode(null);
        return;
      }
      const pos = toScreen(node.x + node.width / 2, node.y);
      setSelectedNode({
        txid: node.txid,
        x: pos.x,
        y: pos.y,
      });
    },
    [
      setSelectedNode,
      toScreen,
      onToggleExpand,
      annotateMode,
      onSetNodeLabel,
      startEditNodeLabel,
      onToggleSelect,
      selectMode,
    ],
  );

  // Minimap scroll handler
  const [scrollPos, setScrollPos] = useState({ left: 0, top: 0 });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const handler = () => setScrollPos({ left: el.scrollLeft, top: el.scrollTop });
    el.addEventListener('scroll', handler, { passive: true });
    return () => el.removeEventListener('scroll', handler);
  }, [scrollRef]);

  // Track SVG element dimensions for minimap viewport rect (avoids ref read during render)
  const [svgDims, setSvgDims] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const el = svgRef.current;
    if (!el || !isFullscreen) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setSvgDims({ width: rect.width, height: rect.height });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [svgRef, isFullscreen]);

  const handleMinimapClick = useCallback(
    (x: number, y: number) => {
      if (viewTransform && onViewTransformChange) {
        const cw = containerWidth;
        const ch = containerHeight ?? 600;
        onViewTransformChange({
          ...viewTransform,
          x: cw / 2 - x * viewTransform.scale,
          y: ch / 2 - y * viewTransform.scale,
        });
        return;
      }
      const el = scrollRef.current;
      if (!el) return;
      el.scrollLeft = x - el.clientWidth / 2;
      el.scrollTop = y - el.clientHeight / 2;
    },
    [scrollRef, viewTransform, onViewTransformChange, containerWidth, containerHeight],
  );

  // Pre-compute minimap visibility to avoid IIFE in JSX
  const showMinimap = useMemo(() => {
    if (!isFullscreen) return false;
    const actualW = svgDims?.width ?? containerWidth;
    const actualH = svgDims?.height ?? containerHeight ?? 600;
    const nodesMinX = layoutNodes.length > 0 ? Math.min(...layoutNodes.map((n) => n.x)) : 0;
    const nodesMaxX =
      layoutNodes.length > 0 ? Math.max(...layoutNodes.map((n) => n.x + n.width)) : 0;
    const nodesMaxY =
      layoutNodes.length > 0 ? Math.max(...layoutNodes.map((n) => n.y + n.height)) : 0;
    const nodesW = nodesMaxX - nodesMinX;
    const nodesH = nodesMaxY;
    const vScale = viewTransform?.scale ?? 1;
    return !(nodesW * vScale < actualW && nodesH * vScale < actualH);
  }, [isFullscreen, svgDims, containerWidth, containerHeight, layoutNodes, viewTransform]);

  const minimapViewportWidth = viewTransform
    ? (svgDims?.width ?? containerWidth) / viewTransform.scale
    : (svgDims?.width ?? containerWidth);
  const minimapViewportHeight = viewTransform
    ? (svgDims?.height ?? containerHeight ?? 600) / viewTransform.scale
    : (svgDims?.height ?? containerHeight ?? 600);
  const minimapScrollLeft = viewTransform ? -viewTransform.x / viewTransform.scale : scrollPos.left;
  const minimapScrollTop = viewTransform ? -viewTransform.y / viewTransform.scale : scrollPos.top;

  return (
    <div
      ref={wrapperRef}
      className="cgx-canvas"
      style={{ minWidth: svgWidth, ...(viewTransform ? { touchAction: 'none' } : {}) }}
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      <svg
        ref={svgRef}
        width={viewTransform ? containerWidth : svgWidth}
        height={viewTransform ? (containerHeight ?? svgHeight) : svgHeight}
        className="cgx-canvas__svg"
        style={{
          userSelect: 'none',
          WebkitUserSelect: 'none',
          cursor: selectingArea ? 'crosshair' : isPanning ? 'grabbing' : 'grab',
          ...(viewTransform ? { touchAction: 'none' } : {}),
        }}
        onPointerDownCapture={(event) => {
          if (!selectingArea || event.button !== 0 || event.pointerType === 'touch') return;
          event.preventDefault();
          const target = event.target;
          if (!(target instanceof SVGElement)) return;
          skipAreaClick.current = false;
          target.setPointerCapture(event.pointerId);
          const point = localPoint(event);
          setMarquee({
            ...point,
            endX: point.x,
            endY: point.y,
            pointer: event.pointerId,
            add: event.shiftKey || event.ctrlKey || event.metaKey,
          });
        }}
        onClickCapture={(event) => {
          if (skipAreaClick.current) {
            event.stopPropagation();
            skipAreaClick.current = false;
          }
        }}
        onPointerMove={(event) => {
          if (marquee?.pointer === event.pointerId && marquee) {
            const end = localPoint(event);
            setMarquee({ ...marquee, endX: end.x, endY: end.y });
          }
        }}
        onPointerUp={finishMarquee}
        onPointerCancel={() => setMarquee(undefined)}
        onLostPointerCapture={() => setMarquee(undefined)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setSelectedNode(null);
        }}
      >
        <ChartDefs />
        <GraphSvgDefs />

        <rect
          width={viewTransform ? containerWidth : svgWidth}
          height={viewTransform ? (containerHeight ?? svgHeight) : svgHeight}
          fill="black"
          fillOpacity={0}
          pointerEvents={annotateMode ? 'none' : 'all'}
          data-board-background=""
          onMouseDown={selectingArea ? undefined : handlePanStart}
        />

        <g
          transform={
            viewTransform
              ? `translate(${viewTransform.x},${viewTransform.y}) scale(${viewTransform.scale})`
              : undefined
          }
        >
          {/* Ambient dot grid background */}
          <rect
            x={-100}
            y={-100}
            width={width + 200}
            height={height + 200}
            fill="url(#grid-dots)"
            pointerEvents="none"
          />

          {compactRecords && recordLayout && (
            <CompactRecordBoxes
              records={compactRecords}
              positions={recordLayout.positions}
              transactions={nodePositions}
              formatAmount={formatAmount}
              onOpenBooking={onOpenBooking}
              onLaneActivate={onLaneActivate}
              drag={recordDrag}
              overview={(viewTransform?.scale ?? 1) < 0.38}
              left={
                viewTransform
                  ? Math.floor(-viewTransform.x / viewTransform.scale / 512) * 512
                  : -Infinity
              }
              top={
                viewTransform
                  ? Math.floor(-viewTransform.y / viewTransform.scale / 512) * 512
                  : -Infinity
              }
              right={
                viewTransform
                  ? Math.ceil((containerWidth - viewTransform.x) / viewTransform.scale / 512) * 512
                  : Infinity
              }
              bottom={
                viewTransform
                  ? Math.ceil(
                      ((containerHeight ?? svgHeight) - viewTransform.y) /
                        viewTransform.scale /
                        512,
                    ) * 512
                  : Infinity
              }
            />
          )}
          {timeline && <TimelineBackground timeline={timeline} />}

          {/* Edges (main edges and flow particles) */}
          <GraphEdges
            edges={edges}
            nodes={nodes}
            expandedNodeTxid={expandedNodeTxid}
            portPositions={portPositions}
            hoveredNode={hoveredNode}
            hoveredEdges={hoveredEdges}
            hoveredEdgeKey={hoveredEdgeKey}
            setHoveredEdgeKey={setHoveredEdgeKey}
            focusSpotlight={focusSpotlight}
            changeOutputs={changeOutputs}
            provenanceEdgeStyles={provenanceEdgeStyles}
            maxEdgeValue={maxEdgeValue}
            edgeScriptInfo={edgeScriptInfo}
            tooltip={tooltip}
            toScreen={toScreen}
            unbundledPairs={unbundledPairs}
            onToggleBundle={onToggleBundle}
          />

          {timeline && <TimelineBoxLanes timeline={timeline} formatAmount={formatAmount} />}
          {timeline && <TimelineChipLines timeline={timeline} formatAmount={formatAmount} />}

          {/* Annotations layer (between edges and nodes) */}
          {annotations && annotations.length > 0 && (
            <GraphAnnotations
              annotations={annotations}
              annotateMode={!!annotateMode}
              viewTransform={viewTransform}
              onAdd={(a) => onAnnotationsChange?.([...(annotations ?? []), a])}
              onUpdate={(id, patch) =>
                onAnnotationsChange?.(
                  annotations.map((a) => (a.id === id ? { ...a, ...patch } : a)),
                )
              }
              onDelete={(id) => onAnnotationsChange?.(annotations.filter((a) => a.id !== id))}
            />
          )}
          {/* Annotate mode overlay for creating new annotations on empty canvas */}
          {annotateMode && (!annotations || annotations.length === 0) && (
            <GraphAnnotations
              annotations={[]}
              annotateMode
              viewTransform={viewTransform}
              onAdd={(a) => onAnnotationsChange?.([a])}
              onUpdate={() => {}}
              onDelete={() => {}}
            />
          )}

          {/* Nodes */}
          {layoutNodes.map((node) => (
            <GraphNodeRenderer
              key={node.txid}
              node={node}
              graphNodes={nodes}
              edges={edges}
              hoveredNode={hoveredNode}
              hoveredEdges={hoveredEdges}
              focusedNode={focusedNode}
              highlightTxids={highlightTxids}
              isSelected={!!selection?.has(node.txid)}
              canCollapse={!node.isRoot || !!removableRoots?.has(node.txid)}
              focusSpotlight={focusSpotlight}
              expandedNodeTxid={expandedNodeTxid ?? null}
              heatMapActive={heatMapActive}
              heatMap={heatMap}
              fingerprintMode={fingerprintMode}
              styleProvider={styleProvider}
              styleVersion={styleVersion}
              walletUtxos={walletUtxos}
              loading={loading}
              atCapacity={atCapacity}
              outspendCache={outspendCache}
              onExpandInput={onExpandInput}
              onExpandOutput={onExpandOutput}
              onCollapse={onCollapse}
              onAttention={onAttention}
              onExpandPortInput={onExpandPortInput}
              onExpandPortOutput={onExpandPortOutput}
              handleNodeClick={handleNodeClick}
              handleNodeDoubleClick={handleNodeDoubleClick}
              handleNodeMouseDown={handleNodeMouseDown}
              handleNodeTouchStart={handleNodeTouchStart}
              justDraggedRef={justDraggedRef}
              draggingTxid={draggingTxid}
              setHoveredNode={setHoveredNode}
              tooltip={tooltip}
              toScreen={toScreen}
              isTouchRef={isTouchRef}
              selectedNode={selectedNode}
              onNodePositionChange={onNodePositionChange}
              viewTransform={viewTransform}
              hoveredPort={hoveredPort}
              setHoveredPort={setHoveredPort}
              annotateMode={annotateMode}
              nodeLabels={nodeLabels}
              onSetNodeLabel={onSetNodeLabel}
              editingLabel={editingLabel}
              editLabelText={editLabelText}
              setEditLabelText={setEditLabelText}
              startEditNodeLabel={startEditNodeLabel}
              commitLabel={commitLabel}
              openPorts={node.txid === expandedNodeTxid ? openPorts : undefined}
              onShowAllPorts={setAllPortsOf}
              followBlocked={followBlocked}
            />
          ))}

          {timeline && (
            <>
              <TimelineEdgeAmounts
                timeline={timeline}
                scale={viewTransform?.scale ?? 1}
                formatAmount={formatAmount}
              />
              <TimelineChips
                timeline={timeline}
                formatAmount={formatAmount}
                onActivate={onAttention}
              />
            </>
          )}
          {nodeNotice && nodePositions.get(nodeNotice.txid) && (
            <NodeNotice notice={nodeNotice} box={nodePositions.get(nodeNotice.txid)!} />
          )}

          {/* Edge labels (rendered on top of nodes for clickability) */}
          <GraphEdgeLabels
            edges={edges}
            edgeLabels={edgeLabels}
            annotateMode={annotateMode}
            editingLabel={editingLabel}
            editLabelText={editLabelText}
            setEditLabelText={setEditLabelText}
            startEditEdgeLabel={startEditEdgeLabel}
            commitLabel={commitLabel}
            onSetEdgeLabel={onSetEdgeLabel}
          />
        </g>

        {/* Timeline: sticky time header and lane names, in screen space */}
        {timeline && (
          <TimelineOverlay
            timeline={timeline}
            viewTransform={viewTransform ?? { x: 0, y: 0, scale: 1 }}
            width={viewTransform ? containerWidth : svgWidth}
            height={viewTransform ? (containerHeight ?? svgHeight) : svgHeight}
            labelInset={timelineLabelInset}
            formatAmount={formatAmount}
            onLaneActivate={onLaneActivate}
          />
        )}
        {marquee && selectingArea && (
          <rect
            aria-hidden="true"
            pointerEvents="none"
            x={Math.min(marquee.x, marquee.endX)}
            y={Math.min(marquee.y, marquee.endY)}
            width={Math.abs(marquee.endX - marquee.x)}
            height={Math.abs(marquee.endY - marquee.y)}
            fill="var(--color-accent)"
            fillOpacity={0.12}
            stroke="var(--color-accent)"
            strokeDasharray="4 3"
          />
        )}
      </svg>

      {/* Minimap: docked outside the canvas (beside the legend) so it never covers a box or a
          port; only in fullscreen, hidden when all nodes fit in the viewport */}
      {showMinimap &&
        minimapHost &&
        createPortal(
          <GraphMinimap
            layoutNodes={layoutNodes}
            edges={edges}
            graphWidth={width}
            graphHeight={height}
            viewportWidth={minimapViewportWidth}
            viewportHeight={minimapViewportHeight}
            scrollLeft={minimapScrollLeft}
            scrollTop={minimapScrollTop}
            onMinimapClick={handleMinimapClick}
            heatMap={heatMap}
            heatMapActive={heatMapActive}
          />,
          minimapHost,
        )}
    </div>
  );
}
