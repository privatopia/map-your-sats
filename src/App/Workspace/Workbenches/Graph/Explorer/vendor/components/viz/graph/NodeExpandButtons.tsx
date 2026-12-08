// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { useTranslation } from '../../../lib/i18n';
import { SVG_COLORS } from '../shared/svgConstants';
import type { LayoutNode, GraphNode } from './types';
import type { MempoolOutspend } from '../../../lib/api/types';
import { isOpReturnOutput } from '../../../lib/analysis/heuristics/tx-utils';
import { SvgCircleButton } from './SvgCircleButton';
import { isKnownUnspent } from '../../../lib/graph/outspends';

interface NodeExpandButtonsProps {
  node: LayoutNode;
  graphNodes: Map<string, GraphNode>;
  color: string;
  atCapacity: boolean;
  outspendCache?: ReadonlyMap<string, MempoolOutspend[]>;
  onExpandInput: (txid: string, inputIndex: number) => void;
  onExpandOutput: (txid: string, outputIndex: number) => void;
  onCollapse: (txid: string) => void;
  /** Shows the collapse button (every node but a root the graph was built from). */
  canCollapse: boolean;
  /** Why following an input or output is not possible now, e.g. it needs the node. */
  followBlocked?: (txid: string, side: 'input' | 'output', index: number) => string | undefined;
}

export function NodeExpandButtons({
  node,
  graphNodes,
  color,
  atCapacity,
  outspendCache,
  onExpandInput,
  onExpandOutput,
  onCollapse,
  canCollapse,
  followBlocked,
}: NodeExpandButtonsProps) {
  const { t } = useTranslation();
  // Follow buttons point the way the coins go: back to where they came from, or on
  const expandProps = {
    r: 11,
    fill: SVG_COLORS.surfaceElevated,
    stroke: color,
    strokeWidth: 1.5,
    glyphColor: color,
    fontSize: 14,
  };
  /** The first index of `candidates` that can be followed now, else the first with its reason. */
  const pick = (side: 'input' | 'output', candidates: number[]) => {
    const open = candidates.find((i) => !followBlocked?.(node.txid, side, i));
    if (open !== undefined) return { index: open, blocked: undefined };
    const first = candidates[0];
    return first === undefined
      ? undefined
      : { index: first, blocked: followBlocked?.(node.txid, side, first) };
  };
  return (
    <>
      {/* Expand left button (backward) */}
      {!atCapacity &&
        (() => {
          const choice = pick(
            'input',
            node.tx.vin.flatMap((v, i) => (!v.is_coinbase && !graphNodes.has(v.txid) ? [i] : [])),
          );
          if (!choice) return null;
          const label =
            choice.blocked ?? t('graph.followBack', { defaultValue: 'Follow these coins back' });
          return (
            <SvgCircleButton
              {...expandProps}
              glyph="←"
              cx={node.x - 6}
              cy={node.y + node.height / 2}
              label={label}
              disabled={!!choice.blocked}
              onActivate={() => onExpandInput(node.txid, choice.index)}
            />
          );
        })()}

      {/* Expand right button (forward) - hidden when all spent outputs are already shown */}
      {!atCapacity &&
        (() => {
          const nonExpandable = new Set<number>();
          for (const [, n] of graphNodes) {
            for (const vin of n.tx.vin) {
              if (vin.txid === node.txid && vin.vout !== undefined) {
                nonExpandable.add(vin.vout);
              }
            }
          }
          for (const [i, out] of node.tx.vout.entries()) {
            if (isOpReturnOutput(out) || out.value === 0) {
              nonExpandable.add(i);
            }
          }
          const outspends = outspendCache?.get(node.txid);
          if (outspends) {
            for (const [i, os] of outspends.entries()) {
              // Known unspent only: an unknown spender stays expandable so the lookup can be retried
              if (isKnownUnspent(os)) nonExpandable.add(i);
            }
          }
          if (nonExpandable.size >= node.tx.vout.length) return null;
          const choice = pick(
            'output',
            node.tx.vout.flatMap((_, i) => (nonExpandable.has(i) ? [] : [i])),
          );
          if (!choice) return null;
          const label =
            choice.blocked ?? t('graph.followForward', { defaultValue: 'Follow these coins' });
          return (
            <SvgCircleButton
              {...expandProps}
              glyph="→"
              cx={node.x + node.width + 6}
              cy={node.y + node.height / 2}
              label={label}
              disabled={!!choice.blocked}
              onActivate={() => onExpandOutput(node.txid, choice.index)}
            />
          );
        })()}

      {/* Collapse button: non-root nodes and roots added by a connection path */}
      {canCollapse && (
        <SvgCircleButton
          cx={node.x + node.width - 8}
          cy={node.y + node.height - 6}
          r={9}
          fill={SVG_COLORS.surfaceInset}
          stroke={SVG_COLORS.muted}
          strokeWidth={1}
          label={t('graph.collapseNode', { defaultValue: 'Collapse node' })}
          glyph="x"
          glyphColor={SVG_COLORS.muted}
          fontSize={12}
          onActivate={() => onCollapse(node.txid)}
        />
      )}
    </>
  );
}
