// Added to the am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992 explorer. MIT License, Copyright (c) 2026 Copexit.
//
// Timeline layout: x is time (one column per block and intra-block level, large gaps compressed
// into fixed-width markers), y is lanes (one per lane the host assigns, usually a wallet, plus
// outside bands above and below). Transactions that share a lane and a column stack in sub-rows,
// so boxes never overlap, and edges that cross columns are routed through free space.
import { MARGIN } from './constants';
import type { GraphNode, LayoutEdge } from './types';
import type { GraphLane } from '../../../../explorerContract';

/** Lane membership resolved by the host: the lanes in order and each transaction's lane id. */
export interface TimelineLanes {
  lanes: readonly GraphLane[];
  laneOf: ReadonlyMap<string, string>;
}

export interface TimelineColumn {
  x: number;
  width: number;
  /** First block height; null when unconfirmed or unknown. */
  height: number | null;
  /** Last block height, when the column holds several blocks. */
  lastHeight: number | null;
  /** Earliest and latest block timestamps (unix seconds), when known. */
  time?: number;
  lastTime?: number;
}

/** A compressed stretch of blocks between two columns. */
export interface TimelineGap {
  /** Left edge and width of the marker strip. */
  x: number;
  width: number;
  /** Blocks left out between the two columns. */
  blocks: number;
}

export type TimelineBandKind = 'lane' | 'above' | 'below' | 'all';

export interface TimelineBand {
  /** The host's lane id, or the band kind for outside bands. */
  id: string;
  kind: TimelineBandKind;
  /** Host label for lanes; empty for the explorer's own bands (the renderer names them). */
  label: string;
  color?: string;
  y: number;
  height: number;
}

export interface TimelineLayout {
  columns: TimelineColumn[];
  gaps: TimelineGap[];
  bands: TimelineBand[];
  /** Everything drawn: lanes, columns and markers. Fit frames this. */
  bounds: { x: number; y: number; w: number; h: number };
}

type Box = { x: number; y: number; w: number; h: number };

/** Gap between columns. */
export const TIMELINE_COL_GAP = 84;
/** Extra width of a gap marker. */
export const TIMELINE_GAP_MARKER_W = 56;
/** Skipped blocks from which a gap gets a marker. */
export const TIMELINE_GAP_MIN_BLOCKS = 6;
/** Strip at the top of each band that holds its sticky label. */
export const TIMELINE_LANE_HEAD = 24;
/** Space above a node inside its sub-row (aura, badges). */
const ROW_TOP = 6;
/** Space below a node inside its sub-row; with the band gap, room for a label box. */
const ROW_BOTTOM = 18;
const LANE_GAP = 8;
/** Slots sharing a column at most, and how far right each later one sits. */
const MAX_SLOTS_PER_COLUMN = 4;
const SLOT_STAGGER = 16;
/** Band ids the explorer uses for its own bands. */
const RESERVED = new Set(['above', 'below', 'all']);
const TOP = 16;
/** How far bands reach past the first and last column. */
const BAND_PAD_X = 28;

const heightKey = (tx: GraphNode['tx']): number =>
  tx.status?.confirmed && tx.status.block_height != null ? tx.status.block_height : Infinity;

/**
 * Place visible nodes on the timeline. `keys` are the chronological slot keys (height and
 * intra-block level); `sizeOf` gives each node's box size.
 *
 * Slots run left to right in time order. Consecutive slots share a column when their
 * transactions sit in different bands and do not spend each other, so a busy timeline stays
 * compact; within a shared column each later slot sits slightly further right.
 */
export function placeTimeline(
  visible: readonly GraphNode[],
  keys: ReadonlyMap<string, { height: number; level: number }>,
  sizeOf: (node: GraphNode) => { w: number; h: number },
  lanes?: TimelineLanes,
): { positions: Map<string, Box>; colOf: Map<string, number>; timeline: TimelineLayout } {
  // ─── Slots: one per (height, level), in time order ───────
  const keyOf = (node: GraphNode) =>
    keys.get(node.txid) ?? { height: heightKey(node.tx), level: 0 };
  const distinct = new Map<string, { height: number; level: number }>();
  for (const node of visible) {
    const k = keyOf(node);
    distinct.set(`${k.height}:${k.level}`, k);
  }
  const slotKeys = [...distinct.entries()].sort(
    ([, a], [, b]) => a.height - b.height || a.level - b.level,
  );
  const rank = new Map(slotKeys.map(([id], i) => [id, i]));
  const slotOf = new Map<string, number>();
  for (const node of visible) {
    const k = keyOf(node);
    slotOf.set(node.txid, rank.get(`${k.height}:${k.level}`)!);
  }
  const sizes = new Map(visible.map((node) => [node.txid, sizeOf(node)]));
  const byTxid = (a: GraphNode, b: GraphNode) => (a.txid < b.txid ? -1 : a.txid > b.txid ? 1 : 0);

  // ─── Bands ────────────────────────────────────────────────
  const known = new Set(lanes?.lanes.map((lane) => lane.id));
  const laneId = (txid: string) => {
    const id = lanes?.laneOf.get(txid);
    return id !== undefined && known.has(id) ? id : undefined;
  };
  const visibleIds = new Set(visible.map((node) => node.txid));
  const parentsOf = new Map<string, string[]>();
  for (const node of visible)
    parentsOf.set(
      node.txid,
      node.tx.vin.flatMap((vin) =>
        !vin.is_coinbase && visibleIds.has(vin.txid) && vin.txid !== node.txid ? [vin.txid] : [],
      ),
    );
  // Outside transactions whose coins flow (through shown transactions) into a lane sit above.
  const newestFirst = [...visible].sort(
    (a, b) => slotOf.get(b.txid)! - slotOf.get(a.txid)! || byTxid(a, b),
  );
  const feedsLane = new Set<string>();
  for (const node of newestFirst) {
    if (laneId(node.txid) === undefined && !feedsLane.has(node.txid)) continue;
    for (const parent of parentsOf.get(node.txid)!)
      if (laneId(parent) === undefined) feedsLane.add(parent);
  }
  const hasLanes = !!lanes && lanes.lanes.length > 0;
  const bandOf = (txid: string): string =>
    !hasLanes ? 'all' : (laneId(txid) ?? (feedsLane.has(txid) ? 'above' : 'below'));

  const order: { id: string; kind: TimelineBandKind; label: string; color?: string }[] = [];
  const used = new Set(visible.map((node) => bandOf(node.txid)));
  if (used.has('above')) order.push({ id: 'above', kind: 'above', label: '' });
  for (const lane of lanes?.lanes ?? [])
    if (used.has(lane.id) && !RESERVED.has(lane.id))
      order.push({ id: lane.id, kind: 'lane', label: lane.label, color: lane.color });
  if (used.has('below')) order.push({ id: 'below', kind: 'below', label: '' });
  if (used.has('all')) order.push({ id: 'all', kind: 'all', label: '' });

  // ─── Columns: consecutive slots share one when nothing collides ─
  const slotNodes: GraphNode[][] = slotKeys.map(() => []);
  for (const node of visible) slotNodes[slotOf.get(node.txid)!]!.push(node);
  const colSlots: number[][] = [];
  const colOfSlot: number[] = [];
  let current: { bands: Set<string>; txids: Set<string>; finite: boolean } | undefined;
  slotKeys.forEach(([, k], s) => {
    const nodes = slotNodes[s]!;
    const bands = new Set(nodes.map((node) => bandOf(node.txid)));
    const finite = Number.isFinite(k.height);
    const fits =
      !!current &&
      colSlots.at(-1)!.length < MAX_SLOTS_PER_COLUMN &&
      current.finite === finite &&
      ![...bands].some((band) => current!.bands.has(band)) &&
      !nodes.some((node) => parentsOf.get(node.txid)!.some((p) => current!.txids.has(p)));
    if (!fits) {
      current = { bands: new Set(), txids: new Set(), finite };
      colSlots.push([]);
    }
    for (const band of bands) current!.bands.add(band);
    for (const node of nodes) current!.txids.add(node.txid);
    colSlots.at(-1)!.push(s);
    colOfSlot[s] = colSlots.length - 1;
  });
  const offsetOf = (s: number) => colSlots[colOfSlot[s]!]!.indexOf(s) * SLOT_STAGGER;

  const columns: TimelineColumn[] = [];
  const gaps: TimelineGap[] = [];
  let x = MARGIN.left;
  for (const slots of colSlots) {
    const first = slotKeys[slots[0]!]![1];
    const last = slotKeys[slots.at(-1)!]![1];
    const height = Number.isFinite(first.height) ? first.height : null;
    const lastHeight = Number.isFinite(last.height) ? last.height : null;
    const prev = columns.at(-1);
    if (prev) {
      const skipped =
        height !== null && prev.lastHeight !== null ? height - prev.lastHeight - 1 : 0;
      if (skipped >= TIMELINE_GAP_MIN_BLOCKS) {
        const width = TIMELINE_COL_GAP + TIMELINE_GAP_MARKER_W;
        gaps.push({ x, width, blocks: skipped });
        x += width;
      } else x += TIMELINE_COL_GAP;
    }
    let width = 0;
    let time: number | undefined;
    let lastTime: number | undefined;
    for (const s of slots)
      for (const node of slotNodes[s]!) {
        width = Math.max(width, offsetOf(s) + sizes.get(node.txid)!.w);
        const t = node.tx.status?.block_time;
        if (t !== undefined) {
          time = Math.min(time ?? t, t);
          lastTime = Math.max(lastTime ?? t, t);
        }
      }
    columns.push({ x, width, height, lastHeight, time, lastTime });
    x += width;
  }
  const colOf = new Map<string, number>();
  for (const node of visible) colOf.set(node.txid, colOfSlot[slotOf.get(node.txid)!]!);

  // ─── Sub-rows: nodes of one band and slot stack ──────────
  const groups = new Map<string, GraphNode[]>();
  for (const node of visible) {
    const key = `${bandOf(node.txid)}|${slotOf.get(node.txid)}`;
    const group = groups.get(key);
    if (group) group.push(node);
    else groups.set(key, [node]);
  }
  const rowOf = new Map<string, number>();
  const rowCount = new Map<string, number>();
  const done = new Set<string>();
  for (const node of [...newestFirst].reverse()) {
    const band = bandOf(node.txid);
    const key = `${band}|${slotOf.get(node.txid)}`;
    if (done.has(key)) continue;
    done.add(key);
    // Follow the parents' rows where possible, so chains stay straight
    const parentRow = (n: GraphNode) => {
      const rows = parentsOf
        .get(n.txid)!
        .filter((p) => bandOf(p) === band && rowOf.has(p))
        .map((p) => rowOf.get(p)!);
      return rows.length ? rows.reduce((sum, r) => sum + r, 0) / rows.length : Infinity;
    };
    const group = [...groups.get(key)!].sort((a, b) => parentRow(a) - parentRow(b) || byTxid(a, b));
    group.forEach((n, i) => rowOf.set(n.txid, i));
    rowCount.set(band, Math.max(rowCount.get(band) ?? 0, group.length));
  }
  const rowHeight = new Map<string, number[]>();
  for (const node of visible) {
    const band = bandOf(node.txid);
    const rows = rowHeight.get(band) ?? Array.from({ length: rowCount.get(band)! }, () => 0);
    const r = rowOf.get(node.txid)!;
    rows[r] = Math.max(rows[r]!, sizes.get(node.txid)!.h);
    rowHeight.set(band, rows);
  }

  // ─── Positions ────────────────────────────────────────────
  const bands: TimelineBand[] = [];
  const rowTop = new Map<string, number[]>();
  let y = TOP;
  for (const band of order) {
    const top = y;
    y += TIMELINE_LANE_HEAD;
    const tops: number[] = [];
    for (const h of rowHeight.get(band.id) ?? []) {
      tops.push(y + ROW_TOP);
      y += ROW_TOP + h + ROW_BOTTOM;
    }
    rowTop.set(band.id, tops);
    bands.push({ ...band, y: top, height: y - top });
    y += LANE_GAP;
  }
  const positions = new Map<string, Box>();
  for (const node of visible) {
    const { w, h } = sizes.get(node.txid)!;
    const s = slotOf.get(node.txid)!;
    positions.set(node.txid, {
      x: columns[colOfSlot[s]!]!.x + offsetOf(s),
      y: rowTop.get(bandOf(node.txid))![rowOf.get(node.txid)!]!,
      w,
      h,
    });
  }

  const lastCol = columns.at(-1);
  const left = MARGIN.left - BAND_PAD_X;
  const right = (lastCol ? lastCol.x + lastCol.width : MARGIN.left) + BAND_PAD_X;
  return {
    positions,
    colOf,
    timeline: {
      columns,
      gaps,
      bands,
      bounds: { x: left, y: TOP, w: right - left, h: Math.max(0, y - LANE_GAP - TOP) },
    },
  };
}

// ─── Edge routing ───────────────────────────────────────────────

/** Vertical clearance kept around a box: aura and badges above, a label box below. */
const CLEAR_ABOVE = 10;
const CLEAR_BELOW = 28;
/** Parallel routes through one column stay this far apart. */
const CHANNEL_STEP = 6;
/** Routes run straight this far past a column's edges, clear of the expand buttons. */
const COLUMN_OVERHANG = 16;

/**
 * Give every edge that crosses columns waypoints through free vertical space in each column it
 * passes, so it never runs across a box. Between columns there are no boxes, so the curves that
 * connect the waypoints stay clear; inside its own columns an edge runs level with its node.
 * Edges touching a dragged node keep their direct curve.
 */
export function routeTimelineEdges(
  edges: LayoutEdge[],
  positions: ReadonlyMap<string, Box>,
  colOf: ReadonlyMap<string, number>,
  columns: readonly TimelineColumn[],
  moved?: ReadonlySet<string>,
): void {
  // Merged obstacle intervals per column, sorted by top
  const obstacles: [number, number][][] = columns.map(() => []);
  for (const [txid, pos] of positions) {
    const c = colOf.get(txid);
    if (c === undefined || moved?.has(txid)) continue;
    obstacles[c]!.push([pos.y - CLEAR_ABOVE, pos.y + pos.h + CLEAR_BELOW]);
  }
  for (const list of obstacles) {
    list.sort((a, b) => a[0] - b[0]);
    for (let i = list.length - 1; i > 0; i--) {
      const [prev, cur] = [list[i - 1]!, list[i]!];
      if (cur[0] <= prev[1]) {
        prev[1] = Math.max(prev[1], cur[1]);
        list.splice(i, 1);
      }
    }
  }
  const usedYs: number[][] = columns.map(() => []);

  /** Nearest free y to `want` in column c, kept apart from earlier routes. */
  const freeY = (c: number, want: number, toward: number): number => {
    const list = obstacles[c]!;
    let lo = -Infinity;
    let best = want;
    let bestGap: [number, number] = [-Infinity, Infinity];
    let bestDist = Infinity;
    for (let i = 0; i <= list.length; i++) {
      const hi = i < list.length ? list[i]![0] : Infinity;
      if (hi > lo) {
        const y = Math.min(Math.max(want, lo + 1), hi - 1);
        // Ties go toward the target
        const dist =
          Math.abs(y - want) + (Math.abs(y - toward) > Math.abs(want - toward) ? 0.5 : 0);
        if (dist < bestDist) {
          bestDist = dist;
          best = y;
          bestGap = [lo, hi];
        }
      }
      if (i < list.length) lo = Math.max(lo, list[i]![1]);
    }
    const used = usedYs[c]!;
    for (let attempt = 0, step = 0; attempt < 8; attempt++) {
      const candidate = best + step;
      if (
        candidate > bestGap[0] &&
        candidate < bestGap[1] &&
        !used.some((u) => Math.abs(u - candidate) < CHANNEL_STEP - 0.5)
      ) {
        best = candidate;
        break;
      }
      // 0, +6, -6, +12, -12, ...
      step = step > 0 ? -step : -step + CHANNEL_STEP;
    }
    used.push(best);
    return best;
  };

  for (const edge of edges) {
    edge.route = undefined;
    if (moved?.has(edge.fromTxid) || moved?.has(edge.toTxid)) continue;
    const from = colOf.get(edge.fromTxid);
    const to = colOf.get(edge.toTxid);
    if (from === undefined || to === undefined || to <= from) continue;
    const route: { x: number; y: number }[] = [];
    // A node narrower than its column leaves it at its own height first
    const fromCol = columns[from]!;
    if (edge.x1 < fromCol.x + fromCol.width - 0.5)
      route.push({ x: fromCol.x + fromCol.width + COLUMN_OVERHANG, y: edge.y1 });
    let prevX = route.at(-1)?.x ?? edge.x1;
    let prevY = edge.y1;
    for (let c = from + 1; c < to; c++) {
      const col = columns[c]!;
      const xIn = col.x - COLUMN_OVERHANG;
      const xOut = col.x + col.width + COLUMN_OVERHANG;
      // Head for the target in a straight line from the last waypoint
      const want = prevY + ((edge.y2 - prevY) * (xIn - prevX)) / Math.max(1, edge.x2 - prevX);
      const y = freeY(c, want, edge.y2);
      route.push({ x: xIn, y }, { x: xOut, y });
      prevX = xOut;
      prevY = y;
    }
    // A node further right in its column is entered at its own height
    const toCol = columns[to]!;
    if (edge.x2 > toCol.x + 0.5) route.push({ x: toCol.x - COLUMN_OVERHANG, y: edge.y2 });
    if (route.length) edge.route = route;
  }
}
