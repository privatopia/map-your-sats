// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { Text } from '@visx/text';
import { useTranslation } from '../../../lib/i18n';
import { SVG_COLORS } from '../shared/svgConstants';
import { formatSats } from '../../../lib/format';
import { truncateId } from '../../../lib/constants';
import { PORT_H, PORT_COL_W } from './constants';
import { getScriptTypeColor } from './scriptStyles';
import type { PortLayout } from './types';
import { usePrivate } from '../../../../../../../../privacyMode';

interface PortRowProps {
  port: PortLayout;
  side: 'input' | 'output';
  x: number;
  nodeWidth: number;
  hoveredPort: string | null;
  portKey: string;
  onHover: (key: string | null) => void;
  onClick: () => void;
  canExpand: boolean;
  /** Why the port cannot be followed now (it needs the node); shown on a dimmed arrow. */
  followBlocked?: string;
}

export function PortRow({
  port,
  side,
  x,
  nodeWidth,
  hoveredPort,
  portKey,
  onHover,
  onClick,
  canExpand,
  followBlocked,
}: PortRowProps) {
  const { t } = useTranslation();
  const mask = usePrivate();
  const portX = side === 'input' ? x + 2 : x + nodeWidth - PORT_COL_W - 2;
  const portY = port.y - PORT_H / 2;
  const typeColor = getScriptTypeColor(port.scriptType);
  const isHovered = hoveredPort === portKey;
  const addr =
    port.address === 'coinbase'
      ? t('graph.coinbase', { defaultValue: 'coinbase' })
      : port.address === 'OP_RETURN' || port.address === 'unknown'
        ? port.address
        : mask(truncateId(port.address, 4));
  const isUnspent = side === 'output' && port.spent === false;
  const isSpendUnknown = side === 'output' && !!port.spendUnknown;
  const isOpReturn = port.scriptType === 'op_return';

  return (
    <g
      style={{ cursor: canExpand ? 'pointer' : 'default' }}
      onMouseEnter={() => onHover(portKey)}
      onMouseLeave={() => onHover(null)}
      onClick={(e) => {
        if (canExpand) {
          e.stopPropagation();
          onClick();
        }
      }}
    >
      {/* Port background */}
      <rect
        x={portX}
        y={portY}
        width={PORT_COL_W}
        height={PORT_H}
        rx={3}
        fill={isHovered ? SVG_COLORS.cardBorder : SVG_COLORS.cardBg}
        stroke={isHovered ? typeColor : SVG_COLORS.cardBorder}
        strokeWidth={isHovered ? 1 : 0.5}
      />

      {/* Script type color strip */}
      <rect
        x={side === 'input' ? portX : portX + PORT_COL_W - 3}
        y={portY}
        width={3}
        height={PORT_H}
        rx={side === 'input' ? 3 : 0}
        fill={typeColor}
        fillOpacity={0.7}
      />

      {/* Address */}
      <Text
        x={portX + (side === 'input' ? 8 : 6)}
        y={port.y - 6}
        fontSize={9}
        fill={isOpReturn ? SVG_COLORS.medium : SVG_COLORS.muted}
        fontFamily="monospace"
      >
        {addr}
      </Text>

      {/* Value */}
      <Text
        x={portX + (side === 'input' ? 8 : 6)}
        y={port.y + 11}
        fontSize={9}
        fill={SVG_COLORS.bitcoin}
        fillOpacity={isOpReturn ? 0.4 : 0.8}
      >
        {mask(formatSats(port.value))}
      </Text>

      {/* Unspent diamond (outputs only) */}
      {isUnspent && (
        <g transform={`translate(${portX + PORT_COL_W - 10}, ${port.y})`}>
          <polygon
            points="0,-4 4,0 0,4 -4,0"
            fill="none"
            stroke={typeColor}
            strokeWidth={1}
            strokeOpacity={0.8}
          />
        </g>
      )}

      {/* Spender unknown marker (outputs only): missing evidence, still expandable */}
      {isSpendUnknown && (
        <g
          transform={`translate(${portX + PORT_COL_W - 10}, ${port.y})`}
          data-testid="port-spender-unknown"
        >
          <title>
            {port.spent
              ? t('graph.spentSpenderUnknown', { defaultValue: 'Spent, spender unknown' })
              : t('graph.spenderUnknown', { defaultValue: 'Spender unknown' })}
          </title>
          <text textAnchor="middle" y={3} fontSize={9} fontWeight={700} fill={SVG_COLORS.medium}>
            ?
          </text>
        </g>
      )}

      {/* Follow arrow: the whole row follows these coins; a 24px target around the arrow */}
      {(canExpand || (followBlocked && port.isExpandable)) && (
        <g
          data-testid="port-follow"
          data-blocked={canExpand ? undefined : 'true'}
          opacity={canExpand ? 1 : 0.45}
          transform={`translate(${side === 'input' ? portX - 9 : portX + PORT_COL_W + 9}, ${port.y})`}
        >
          <title>
            {canExpand
              ? side === 'input'
                ? t('graph.followBack', { defaultValue: 'Follow these coins back' })
                : t('graph.followForward', { defaultValue: 'Follow these coins' })
              : followBlocked}
          </title>
          <circle r={12} fill="transparent" />
          <circle
            r={7}
            fill={canExpand && isHovered ? typeColor : SVG_COLORS.surfaceElevated}
            stroke={typeColor}
            strokeWidth={1}
            strokeDasharray={canExpand ? undefined : '2 2'}
          />
          <text
            textAnchor="middle"
            y={3.5}
            fontSize={10}
            fontWeight={700}
            fill={canExpand && isHovered ? SVG_COLORS.surfaceElevated : typeColor}
          >
            {side === 'input' ? '←' : '→'}
          </text>
        </g>
      )}

      {/* Already-expanded indicator (small check) */}
      {port.isExpanded && (
        <circle
          cx={side === 'input' ? portX - 9 : portX + PORT_COL_W + 9}
          cy={port.y}
          r={3}
          fill={typeColor}
          fillOpacity={0.4}
        />
      )}
    </g>
  );
}
