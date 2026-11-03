// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import {
  PORT_H,
  PORT_GAP,
  EXPANDED_HEADER_H,
  EXPANDED_PAD_V,
  MAX_VISIBLE_PORTS,
} from './constants';
import type { MempoolTransaction, MempoolOutspend } from '../../../lib/api/types';
import type { GraphNode, PortLayout, PortPositionMap } from './types';
import type { GraphOwnPorts } from '../../../../explorerContract';
import { isOpReturnOutput } from '../../../lib/analysis/heuristics/tx-utils';
import { isSpenderUnknown } from '../../../lib/graph/outspends';

/**
 * Pre-built spending index: maps "${txid}:${vout}" to the spender node info.
 * Avoids O(n*m) scans when checking if an output is consumed by any node.
 */
export type SpendingIndex = Map<string, { spenderTxid: string; inputIdx: number }>;

/** Cached spending index - invalidated when graph nodes identity changes. */
let _spendingIndexNodes: Map<string, GraphNode> | null = null;
let _spendingIndex: SpendingIndex = new Map();

/** Build (or return cached) spending index from graph nodes. */
export function getSpendingIndex(graphNodes: Map<string, GraphNode>): SpendingIndex {
  if (_spendingIndexNodes === graphNodes) return _spendingIndex;
  _spendingIndexNodes = graphNodes;
  _spendingIndex = new Map();
  for (const [txid, node] of graphNodes) {
    for (const [i, vin] of node.tx.vin.entries()) {
      if (vin.is_coinbase) continue;
      const key = `${vin.txid}:${vin.vout}`;
      _spendingIndex.set(key, { spenderTxid: txid, inputIdx: i });
    }
  }
  return _spendingIndex;
}

/** Ports listed per side of an open box before the rest fold into a "+N more" row. */
export const COLLAPSED_PORTS = 3;

/** One side of an open box: the ports shown, in display order, and how many are folded. */
export interface PortSide {
  /** Input or output indices, in display order. */
  order: number[];
  /** Ports in the "+N more" row; 0 means no such row. */
  hidden: number;
  /** Folded ports that a click on "+N more" would show. */
  canShowMore: boolean;
}

export interface PortView {
  inputs: PortSide;
  outputs: PortSide;
}

function portSide(
  count: number,
  valueOf: (index: number) => number,
  own: readonly number[] | undefined,
  all: boolean,
): PortSide {
  const indices = Array.from({ length: count }, (_, i) => i);
  if (count <= COLLAPSED_PORTS) return { order: indices, hidden: 0, canShowMore: false };
  // The user's own coins first, then the largest
  const mine = new Set(own);
  const order = indices.sort(
    (a, b) => Number(mine.has(b)) - Number(mine.has(a)) || valueOf(b) - valueOf(a) || a - b,
  );
  const shown = all ? Math.min(count, MAX_VISIBLE_PORTS) : COLLAPSED_PORTS;
  return {
    order: order.slice(0, shown),
    hidden: count - shown,
    canShowMore: !all && count > COLLAPSED_PORTS,
  };
}

/**
 * Which ports an open box lists: up to three per side, the user's own first and then the
 * largest, with the rest in a "+N more" row; `all` lists every port up to MAX_VISIBLE_PORTS.
 */
export function portView(tx: MempoolTransaction, own?: GraphOwnPorts, all = false): PortView {
  return {
    inputs: portSide(tx.vin.length, (i) => tx.vin[i]?.prevout?.value ?? 0, own?.inputs, all),
    outputs: portSide(tx.vout.length, (i) => tx.vout[i]?.value ?? 0, own?.outputs, all),
  };
}

/** Rows a side takes: its ports plus the "+N more" row. */
const sideRows = (side: PortSide) => side.order.length + (side.hidden > 0 ? 1 : 0);

/** Calculate the height of an expanded node from the ports it lists. */
export function calcExpandedHeight(tx: MempoolTransaction, view = portView(tx)): number {
  const rows = Math.max(1, sideRows(view.inputs), sideRows(view.outputs));
  return EXPANDED_PAD_V * 2 + EXPANDED_HEADER_H + rows * PORT_H + Math.max(0, rows - 1) * PORT_GAP;
}

/** Get the y-center of the row at `slot` on a side with `rowCount` rows. */
export function getPortY(
  nodeY: number,
  slot: number,
  rowCount: number,
  nodeHeight: number,
): number {
  const totalPortsH = rowCount * PORT_H + Math.max(0, rowCount - 1) * PORT_GAP;
  const startY =
    nodeY +
    EXPANDED_HEADER_H +
    EXPANDED_PAD_V +
    (nodeHeight - EXPANDED_HEADER_H - EXPANDED_PAD_V * 2 - totalPortsH) / 2;
  return startY + slot * (PORT_H + PORT_GAP) + PORT_H / 2;
}

/** Centre of a side's "+N more" row, when it has one. */
export function moreRowY(nodeY: number, side: PortSide, nodeHeight: number): number | undefined {
  return side.hidden > 0
    ? getPortY(nodeY, side.order.length, sideRows(side), nodeHeight)
    : undefined;
}

/** Build input port layouts for an expanded node. */
export function buildInputPorts(
  tx: MempoolTransaction,
  nodeY: number,
  nodeHeight: number,
  graphNodes: Map<string, GraphNode>,
  side: PortSide = portView(tx).inputs,
): PortLayout[] {
  const ports: PortLayout[] = [];
  for (const [slot, i] of side.order.entries()) {
    const vin = tx.vin[i]!;
    const parentTxid = vin.is_coinbase ? undefined : vin.txid;
    const isInGraph = parentTxid ? graphNodes.has(parentTxid) : false;

    ports.push({
      index: i,
      address: vin.is_coinbase ? 'coinbase' : (vin.prevout?.scriptpubkey_address ?? 'unknown'),
      value: vin.prevout?.value ?? 0,
      scriptType: vin.prevout?.scriptpubkey_type ?? 'unknown',
      y: getPortY(nodeY, slot, sideRows(side), nodeHeight),
      parentTxid,
      isExpandable: !vin.is_coinbase && !isInGraph,
      isExpanded: isInGraph,
    });
  }

  return ports;
}

/** Build output port layouts for an expanded node. */
export function buildOutputPorts(
  tx: MempoolTransaction,
  nodeY: number,
  nodeHeight: number,
  graphNodes: Map<string, GraphNode>,
  outspends?: MempoolOutspend[],
  side: PortSide = portView(tx).outputs,
): PortLayout[] {
  const ports: PortLayout[] = [];
  const spendingIdx = getSpendingIndex(graphNodes);

  for (const [slot, i] of side.order.entries()) {
    const vout = tx.vout[i]!;
    const os = outspends?.[i];
    const spentByTxid = os?.spent ? os.txid : undefined;
    const isInGraph = spentByTxid ? graphNodes.has(spentByTxid) : false;
    // O(1) lookup instead of O(n*m) scan
    const isConsumed = isInGraph || spendingIdx.has(`${tx.txid}:${i}`);

    ports.push({
      index: i,
      address: vout.scriptpubkey_address ?? (isOpReturnOutput(vout) ? 'OP_RETURN' : 'unknown'),
      value: vout.value,
      scriptType: vout.scriptpubkey_type,
      y: getPortY(nodeY, slot, sideRows(side), nodeHeight),
      // Unknown is missing evidence, never "unspent"; a spent output may still lack a spender
      spent: os?.spent ? true : os && !isSpenderUnknown(os) ? false : null,
      spendUnknown: !!outspends && isSpenderUnknown(os),
      spentByTxid,
      isExpandable: !isOpReturnOutput(vout) && vout.value > 0 && !isConsumed,
      isExpanded: isConsumed,
    });
  }

  return ports;
}

/**
 * Port positions of the open node, for edge routing. Folded ports share their side's "+N more"
 * row, so their edges still meet the box.
 */
export function buildPortPositionMap(
  expandedNodeTxid: string | null,
  graphNodes: Map<string, GraphNode>,
  nodePositions: Map<string, { x: number; y: number; w: number; h: number }>,
  view?: PortView,
): PortPositionMap {
  const map: PortPositionMap = new Map();
  if (!expandedNodeTxid) return map;

  const node = graphNodes.get(expandedNodeTxid);
  const pos = nodePositions.get(expandedNodeTxid);
  if (!node || !pos) return map;

  const { inputs, outputs } = view ?? portView(node.tx);
  const place = (side: PortSide, count: number, kind: 'input' | 'output', x: number) => {
    const rows = sideRows(side);
    const slots = new Map(side.order.map((index, slot) => [index, slot]));
    for (let i = 0; i < count; i++)
      map.set(`${expandedNodeTxid}:${kind}:${i}`, {
        x,
        y: getPortY(pos.y, slots.get(i) ?? side.order.length, rows, pos.h),
      });
  };
  place(inputs, node.tx.vin.length, 'input', pos.x);
  place(outputs, node.tx.vout.length, 'output', pos.x + pos.w);
  return map;
}
