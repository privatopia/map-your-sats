// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { useMemo, memo } from 'react';
import { Text } from '@visx/text';
import { useTranslation } from '../../../lib/i18n';
import { SVG_COLORS } from '../shared/svgConstants';
import { formatSats } from '../../../lib/format';
import { truncateId } from '../../../lib/constants';
import { usePrivate } from '../../../../../../../../privacyMode';
import { PORT_COL_W, PORT_H, EXPANDED_HEADER_H } from './constants';
import {
  buildInputPorts,
  buildOutputPorts,
  moreRowY,
  portView,
  type PortSide,
  type PortView,
} from './portLayout';
import { getNodeColor } from './layout';
import { PortRow } from './PortRow';
import type { LayoutNode, GraphNode } from './types';
import type { MempoolOutspend } from '../../../lib/api/types';

interface ExpandedNodeProps {
  node: LayoutNode;
  graphNodes: Map<string, GraphNode>;
  outspends?: MempoolOutspend[];
  heatScore?: number;
  /** Provider stroke colour (GraphStyleProvider.nodeStyle), over the explorer's own. */
  strokeColor?: string;
  fillColor?: string;
  isLoading: boolean;
  hoveredPort: string | null;
  onHoverPort: (portKey: string | null) => void;
  onExpandInput: (txid: string, inputIndex: number) => void;
  onExpandOutput: (txid: string, outputIndex: number) => void;
  onNodeClick: (e: React.MouseEvent) => void;
  onMouseDown?: (e: React.MouseEvent) => void;
  onTouchStart?: (e: React.TouchEvent) => void;
  atCapacity: boolean;
  /** Ports to list; defaults to three per side with the rest folded. */
  ports?: PortView;
  /** Lists every port; the "+N more" rows call it. */
  onShowAllPorts?: () => void;
  /** Why a port cannot be followed now, e.g. it needs the node. */
  followBlocked?: (txid: string, side: 'input' | 'output', index: number) => string | undefined;
}

export const ExpandedNode = memo(function ExpandedNode({
  node,
  graphNodes,
  outspends,
  heatScore,
  strokeColor,
  fillColor,
  isLoading,
  hoveredPort,
  onHoverPort,
  onExpandInput,
  onExpandOutput,
  onNodeClick,
  onMouseDown,
  onTouchStart,
  atCapacity,
  ports,
  onShowAllPorts,
  followBlocked,
}: ExpandedNodeProps) {
  const { t } = useTranslation();
  const mask = usePrivate();
  const color = strokeColor ?? getNodeColor(node, heatScore);
  const totalValue = node.tx.vout.reduce((s, o) => s + o.value, 0);

  const view = useMemo(() => ports ?? portView(node.tx), [ports, node.tx]);
  const inputPorts = useMemo(
    () => buildInputPorts(node.tx, node.y, node.height, graphNodes, view.inputs),
    [node.tx, node.y, node.height, graphNodes, view],
  );

  const outputPorts = useMemo(
    () => buildOutputPorts(node.tx, node.y, node.height, graphNodes, outspends, view.outputs),
    [node.tx, node.y, node.height, graphNodes, outspends, view],
  );

  // A "+N more" row under a side's ports; a click lists them all and the layout reflows
  const moreRow = (side: PortSide, kind: 'input' | 'output') => {
    const cy = moreRowY(node.y, side, node.height);
    if (cy === undefined) return null;
    const x = kind === 'input' ? node.x + 2 : node.x + node.width - PORT_COL_W - 2;
    const active = side.canShowMore && !!onShowAllPorts;
    const text = t('graph.overflowMore', {
      count: side.hidden,
      defaultValue: '+{{count}} more',
    });
    const show = (event: React.MouseEvent | React.KeyboardEvent) => {
      event.stopPropagation();
      event.preventDefault();
      onShowAllPorts?.();
    };
    return (
      <g
        key={`more-${kind}`}
        data-testid="ports-more"
        role={active ? 'button' : undefined}
        tabIndex={active ? 0 : undefined}
        aria-label={active ? `Show ${side.hidden} more ${kind}s` : undefined}
        className={active ? 'cgx-ports-more' : undefined}
        style={{ cursor: active ? 'pointer' : 'default' }}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={active ? show : undefined}
        onKeyDown={(event) => {
          if (active && (event.key === 'Enter' || event.key === ' ')) show(event);
        }}
      >
        <title>{active ? `Show all ${kind}s` : `${side.hidden} more ${kind}s not listed`}</title>
        <rect
          x={x}
          y={cy - PORT_H / 2}
          width={PORT_COL_W}
          height={PORT_H}
          rx={4}
          fill={SVG_COLORS.surfaceInset}
          fillOpacity={active ? 0.9 : 0.5}
          stroke={SVG_COLORS.cardBorder}
          strokeDasharray={active ? undefined : '3 3'}
        />
        <Text
          x={x + PORT_COL_W / 2}
          y={cy}
          fontSize={10}
          fontWeight={600}
          fill={active ? SVG_COLORS.foreground : SVG_COLORS.muted}
          textAnchor="middle"
          verticalAnchor="middle"
        >
          {text}
        </Text>
      </g>
    );
  };

  const renderPorts = (ports: typeof inputPorts, side: 'input' | 'output') =>
    ports.map((port, pi) => {
      const portKey = `${node.txid}:${side}:${port.index}`;
      const onExpand = side === 'input' ? onExpandInput : onExpandOutput;
      const blocked = port.isExpandable ? followBlocked?.(node.txid, side, port.index) : undefined;
      return (
        <g key={portKey} className="cgx-port-enter" style={{ animationDelay: `${pi * 30}ms` }}>
          <PortRow
            port={port}
            side={side}
            x={node.x}
            nodeWidth={node.width}
            hoveredPort={hoveredPort}
            portKey={portKey}
            onHover={onHoverPort}
            onClick={() => onExpand(node.txid, port.index)}
            canExpand={port.isExpandable && !atCapacity && !blocked}
            followBlocked={blocked}
          />
        </g>
      );
    });

  return (
    <g style={{ cursor: onMouseDown ? 'grab' : 'pointer' }}>
      {/* Node background */}
      <rect
        x={node.x}
        y={node.y}
        width={node.width}
        height={node.height}
        rx={8}
        fill={fillColor ?? SVG_COLORS.surfaceElevated}
        stroke={color}
        strokeWidth={2.5}
        strokeOpacity={1}
        filter="url(#glow-medium)"
        onClick={onNodeClick}
        onMouseDown={onMouseDown}
        onTouchStart={onTouchStart}
      />

      {/* Loading pulse */}
      {isLoading && (
        <rect
          x={node.x}
          y={node.y}
          width={node.width}
          height={node.height}
          rx={8}
          fill={color}
          fillOpacity={0.15}
        >
          <animate
            attributeName="fill-opacity"
            values="0.05;0.2;0.05"
            dur="1.2s"
            repeatCount="indefinite"
          />
        </rect>
      )}

      {/* Header section */}
      <Text
        x={node.x + node.width / 2}
        y={node.y + 16}
        fontSize={10}
        fill={color}
        fontWeight={600}
        fontFamily="monospace"
        textAnchor="middle"
      >
        {mask(truncateId(node.txid, 10))}
      </Text>
      <Text
        x={node.x + node.width / 2}
        y={node.y + 30}
        fontSize={9}
        fill={SVG_COLORS.muted}
        textAnchor="middle"
      >
        {t('graph.node.summary', {
          inputs: node.inputCount,
          outputs: node.outputCount,
          amount: mask(formatSats(totalValue)),
          defaultValue: '{{inputs}}in / {{outputs}}out - {{amount}}',
        })}
      </Text>

      {/* Separator line under header */}
      <line
        x1={node.x + 8}
        y1={node.y + EXPANDED_HEADER_H - 2}
        x2={node.x + node.width - 8}
        y2={node.y + EXPANDED_HEADER_H - 2}
        stroke={SVG_COLORS.cardBorder}
        strokeWidth={0.5}
      />

      {/* Input ports (left side), output ports (right side) - staggered entry */}
      {renderPorts(inputPorts, 'input')}
      {renderPorts(outputPorts, 'output')}

      {moreRow(view.inputs, 'input')}
      {moreRow(view.outputs, 'output')}

      {/* Transparent click overlay for the header/center area */}
      <rect
        x={node.x}
        y={node.y}
        width={node.width}
        height={EXPANDED_HEADER_H}
        rx={8}
        fill="transparent"
        style={{ cursor: 'pointer' }}
        onClick={onNodeClick}
      />
    </g>
  );
});
