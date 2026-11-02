// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { Text } from '@visx/text';
import { useTranslation } from '../../../lib/i18n';
import { SVG_COLORS } from '../shared/svgConstants';
import {
  edgeMidpoint,
  edgePath,
  portAwareEdgePath,
  resolveEdgePaths,
  computeEdgeStroke,
} from './edge-utils';
import { getScriptTypeColor } from './scriptStyles';
import { useEdgeTooltip } from './useEdgeTooltip';
import type { LayoutEdge, PortPositionMap, TooltipData } from './types';
import type { GraphNode } from '../../../hooks/useGraphExpansion';
import type { EdgeBundle, EdgeScriptInfo } from './edge-utils';
import type { useChartTooltip } from '../shared/ChartTooltip';
import type { GraphEdgeStyle } from '../../../../explorerContract';

// Re-export types that consumers import from this module
export type { EdgeScriptInfo } from './edge-utils';

export interface GraphEdgesProps {
  edges: LayoutEdge[];
  nodes: Map<string, GraphNode>;
  expandedNodeTxid?: string | null;
  portPositions: PortPositionMap;

  // Hover state
  hoveredNode: string | null;
  hoveredEdges: Set<string> | null;
  hoveredEdgeKey: string | null;
  setHoveredEdgeKey: (key: string | null) => void;

  // Focus spotlight
  focusSpotlight: { nodes: Set<string>; edges: Set<string> } | null;

  // Change outputs
  changeOutputs?: Set<string>;

  /** Provider edge styles keyed "e-from-to"; null when provenance colouring is off. */
  provenanceEdgeStyles: Map<string, Partial<GraphEdgeStyle>> | null;

  // Pre-computed edge info
  maxEdgeValue: number;
  edgeScriptInfo: Map<string, EdgeScriptInfo>;

  // Tooltip + coordinate conversion
  tooltip: ReturnType<typeof useChartTooltip<TooltipData>>;
  toScreen: (gx: number, gy: number) => { x: number; y: number };

  // Parallel-output bundles split by the user ("from->to")
  unbundledPairs?: Set<string>;
  onToggleBundle?: (key: string) => void;
}

/**
 * Renders all graph edges and flow particles for the focused/expanded node.
 * Upstream's linkability hover overlay and deterministic chain overlay are removed.
 */
export function GraphEdges({
  edges,
  nodes,
  expandedNodeTxid,
  portPositions,
  hoveredNode,
  hoveredEdges,
  hoveredEdgeKey,
  setHoveredEdgeKey,
  focusSpotlight,
  changeOutputs,
  provenanceEdgeStyles,
  maxEdgeValue,
  edgeScriptInfo,
  tooltip,
  toScreen,
  unbundledPairs,
  onToggleBundle,
}: GraphEdgesProps) {
  const { showEdgeTooltip, hideEdgeTooltip } = useEdgeTooltip({
    tooltip,
    toScreen,
    setHoveredEdgeKey,
  });

  return (
    <>
      {/* Main edges */}
      {edges.map((edge) => {
        const edgeKey = `e-${edge.fromTxid}-${edge.toTxid}`;
        return (
          <GraphEdge
            key={edgeKey}
            edge={edge}
            nodes={nodes}
            expandedNodeTxid={expandedNodeTxid}
            portPositions={portPositions}
            hoveredNode={hoveredNode}
            hoveredEdges={hoveredEdges}
            hoveredEdgeKey={hoveredEdgeKey}
            focusSpotlight={focusSpotlight}
            changeOutputs={changeOutputs}
            provenance={provenanceEdgeStyles?.get(edgeKey)}
            maxEdgeValue={maxEdgeValue}
            edgeScriptInfo={edgeScriptInfo}
            showEdgeTooltip={showEdgeTooltip}
            hideEdgeTooltip={hideEdgeTooltip}
            unbundledPairs={unbundledPairs}
            onToggleBundle={onToggleBundle}
          />
        );
      })}

      {/* Edge flow particles (on focused/expanded node's edges) */}
      {focusSpotlight &&
        edges
          .filter((e) => focusSpotlight.edges.has(`e-${e.fromTxid}-${e.toTxid}`))
          .map((edge) => {
            const d =
              portPositions.size > 0
                ? portAwareEdgePath(edge, portPositions, nodes)
                : edgePath(edge);
            const eKey = `e-${edge.fromTxid}-${edge.toTxid}`;
            const scriptInfo = edgeScriptInfo.get(eKey);
            const particleColor =
              provenanceEdgeStyles?.get(eKey)?.color ??
              (scriptInfo ? getScriptTypeColor(scriptInfo.scriptType) : SVG_COLORS.muted);
            return [0, 1, 2].map((pi) => (
              <circle
                key={`particle-${eKey}-${pi}`}
                r={2}
                fill={particleColor}
                fillOpacity={0.8}
                style={{
                  offsetPath: `path("${d}")`,
                  animation: `cgx-flow-particle ${2 + pi * 0.3}s linear ${pi * 0.7}s infinite`,
                  pointerEvents: 'none' as const,
                }}
              />
            ));
          })}
    </>
  );
}

// ─── Single edge rendering ──────────────────────────────────────────

interface GraphEdgeProps {
  edge: LayoutEdge;
  nodes: Map<string, GraphNode>;
  expandedNodeTxid?: string | null;
  portPositions: PortPositionMap;
  hoveredNode: string | null;
  hoveredEdges: Set<string> | null;
  hoveredEdgeKey: string | null;
  focusSpotlight: { nodes: Set<string>; edges: Set<string> } | null;
  changeOutputs?: Set<string>;
  provenance?: Partial<GraphEdgeStyle>;
  maxEdgeValue: number;
  edgeScriptInfo: Map<string, EdgeScriptInfo>;
  showEdgeTooltip: (ctx: { edge: LayoutEdge; edgeKey: string; title: string }) => void;
  hideEdgeTooltip: () => void;
  unbundledPairs?: Set<string>;
  onToggleBundle?: (key: string) => void;
}

function GraphEdge({
  edge,
  nodes,
  expandedNodeTxid,
  portPositions,
  hoveredNode,
  hoveredEdges,
  hoveredEdgeKey,
  focusSpotlight,
  changeOutputs,
  provenance,
  maxEdgeValue,
  edgeScriptInfo,
  showEdgeTooltip,
  hideEdgeTooltip,
  unbundledPairs,
  onToggleBundle,
}: GraphEdgeProps) {
  const { t } = useTranslation();
  const edgeKey = `e-${edge.fromTxid}-${edge.toTxid}`;

  // Resolve paths (primary + extra consolidation paths, or one bundled path)
  const {
    primary: d,
    extraConsolidation,
    bundle,
  } = resolveEdgePaths(edge, expandedNodeTxid, portPositions, nodes, unbundledPairs);
  const mid = edgeMidpoint(edge);

  const isConsolidation = edge.consolidationCount >= 2;
  const isDimmedByHover = !!hoveredNode && !hoveredEdges?.has(edgeKey);

  const stroke = computeEdgeStroke({
    edge,
    edgeKey,
    scriptInfo: edgeScriptInfo.get(edgeKey),
    maxEdgeValue,
    changeOutputs,
    hoveredNode,
    hoveredEdges,
    hoveredEdgeKey,
    focusSpotlight,
    provenance,
  });
  const title = stroke.title;

  return (
    <g data-edge={edgeKey}>
      {title && (
        <path
          d={d}
          fill="none"
          stroke="transparent"
          strokeWidth={12}
          style={{ cursor: 'default' }}
          onMouseMove={() => showEdgeTooltip({ edge, edgeKey, title })}
          onMouseLeave={hideEdgeTooltip}
        />
      )}
      <path
        d={d}
        fill="none"
        className="cgx-edge-enter"
        data-testid="graph-edge"
        stroke={stroke.strokeColor}
        strokeWidth={bundle && !bundle.expanded ? stroke.strokeWidth * 2 : stroke.strokeWidth}
        strokeOpacity={stroke.strokeOpacity}
        strokeDasharray={stroke.dashArray}
        markerEnd={stroke.markerEnd}
        markerStart={stroke.markerStart}
        style={{ pointerEvents: 'none' as const }}
      />
      {/* Extra consolidation paths: one per additional output port */}
      {extraConsolidation.map((cp, ci) => (
        <path
          key={`${edgeKey}-cons-${ci}`}
          d={cp}
          fill="none"
          className="cgx-edge-enter"
          stroke={stroke.strokeColor}
          strokeWidth={stroke.strokeWidth}
          strokeOpacity={stroke.strokeOpacity}
          strokeDasharray={stroke.dashArray}
          style={{ pointerEvents: 'none' as const }}
        />
      ))}
      {bundle && onToggleBundle && (
        <BundleBadge
          bundle={bundle}
          color={stroke.strokeColor}
          dimmed={isDimmedByHover}
          onToggle={onToggleBundle}
        />
      )}
      {isConsolidation && !bundle && (
        <Text
          x={mid.x}
          y={mid.y - 6}
          textAnchor="middle"
          fontSize={9}
          fontWeight={700}
          fill={SVG_COLORS.critical}
          fillOpacity={isDimmedByHover ? 0.15 : 0.85}
          style={{ pointerEvents: 'none' as const }}
        >
          {t('graph.edgeOutputs', {
            count: edge.consolidationCount,
            defaultValue: '{{count}} outputs',
          })}
        </Text>
      )}
    </g>
  );
}

/** "×N" badge on a bundled parallel-output edge; toggles it to per-port beziers and back. */
function BundleBadge({
  bundle,
  color,
  dimmed,
  onToggle,
}: {
  bundle: EdgeBundle;
  color: string;
  dimmed: boolean;
  onToggle: (key: string) => void;
}) {
  const { t } = useTranslation();
  const n = bundle.vouts.length;
  const label = bundle.expanded
    ? t('graph.bundle.collapse', { defaultValue: 'Bundle parallel outputs' })
    : t('graph.bundle.expand', { defaultValue: 'Show each output separately' });
  const toggle = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    onToggle(bundle.key);
  };
  return (
    <g
      role="button"
      tabIndex={0}
      aria-pressed={bundle.expanded}
      aria-label={`${label} (×${n})`}
      data-testid="bundle-badge"
      className="cgx-bundle-badge"
      opacity={dimmed ? 0.3 : 1}
      onClick={toggle}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle(e);
        }
      }}
    >
      <title>
        {t('graph.bundle.vouts', {
          vouts: bundle.vouts.join(', '),
          defaultValue: 'Outputs {{vouts}}',
        })}
      </title>
      {/* Larger transparent hit area for taps */}
      <rect x={bundle.x - 22} y={bundle.y - 16} width={44} height={32} fill="transparent" />
      <rect
        x={bundle.x - 15}
        y={bundle.y - 9}
        width={30}
        height={18}
        rx={9}
        fill={bundle.expanded ? SVG_COLORS.background : color}
        fillOpacity={bundle.expanded ? 0.9 : 1}
        stroke={color}
        strokeWidth={1.5}
      />
      <text
        x={bundle.x}
        y={bundle.y + 3.5}
        textAnchor="middle"
        fontSize={10}
        fontWeight={700}
        fill={bundle.expanded ? color : SVG_COLORS.background}
        style={{ pointerEvents: 'none' }}
      >
        {`×${n}`}
      </text>
    </g>
  );
}
