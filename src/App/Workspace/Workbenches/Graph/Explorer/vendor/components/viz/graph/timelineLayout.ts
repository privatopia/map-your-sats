// Added to the am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992 explorer. MIT License, Copyright (c) 2026 Copexit.
//
// Timeline layout: x is time (one column per block and intra-block level, large gaps compressed
// into fixed-width markers), y is bands: the In band on top (where coins came from), the lanes
// the host assigns (usually wallets, in lane groups), and the Out band at the bottom (where coins
// went). Transactions that share a band and a column stack in sub-rows, the host's sources and
// destinations sit as chips in the In and Out bands (unknown ones in their "?" rows), every band
// grows to fit its content, so boxes and chips never overlap, and edges that cross columns are
// routed through free space.
import { MARGIN } from './constants';
import type { GraphNode, LayoutEdge } from './types';
import {
  GRAPH_LANE_GROUPS,
  type GraphBox,
  type GraphEndpoint,
  type GraphEndpoints,
  type GraphLane,
  type GraphOpenEnd,
} from '../../../../explorerContract';

/** Lane membership resolved by the host: the lanes in order and each transaction's lane id. */
export interface TimelineLanes {
  lanes: readonly GraphLane[];
  laneOf: ReadonlyMap<string, string>;
  /** Sources and destinations per wallet transaction, drawn as chips. */
  endpoints?: ReadonlyMap<string, GraphEndpoints>;
  /** Own outputs known to be unspent, per wallet transaction. */
  openEnds?: ReadonlyMap<string, readonly GraphOpenEnd[]>;
}

/** The coins of one transaction known to be unspent now, drawn right of its box. */
export interface TimelineOpenEnd {
  txid: string;
  x: number;
  y: number;
  w: number;
  h: number;
  amountSats: number;
  /** Unspent outputs it stands for. */
  count: number;
  /** Colour of the largest coin. */
  color: string;
  vouts: number[];
}

/** The amount an edge carries, at its end beside the receiving box. */
export interface TimelineEdgeAmount {
  /** "e-from-to", as edge styles are keyed. */
  key: string;
  /** Right edge and baseline of the text. */
  x: number;
  y: number;
  sats: number;
}

export type TimelineChipBand = 'in' | 'in-unknown' | 'out' | 'out-unknown';

/** A source or destination chip: one endpoint, or several of one counterparty at one time. */
export interface TimelineChip {
  /** Unique within the layout. */
  id: string;
  band: TimelineChipBand;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Column the chip stands in. */
  col: number;
  /** Text for labelled chips, with "×N" for grouped ones; unknown chips draw a "?" instead. */
  label: string;
  /** The label is a name from the workspace, which privacy mode hides. */
  named?: boolean;
  color: string;
  amountSats: number;
  /** Endpoints grouped into the chip. */
  count: number;
  unknown: boolean;
  suggestion?: GraphEndpoint['suggestion'];
  link?: GraphEndpoint['link'];
  /** Wallet transactions the chip belongs to, oldest first; the first opens on click. */
  txids: string[];
}

/** The line from a chip to one of its transactions. */
export interface TimelineChipEdge {
  id: string;
  chipId: string;
  txid: string;
  color: string;
  /** `drop`: a straight vertical run, drawn as a curve between the two points. `route`: around
   * boxes through the gap beside the column, drawn as a polyline. */
  kind: 'drop' | 'route';
  points: { x: number; y: number }[];
}

/** A link between two shown ends of one movement: a swap, or a possible own wallet. */
export interface TimelineLink {
  id: string;
  kind: 'swap' | 'own-wallet';
  label: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** Outflow and inflow transactions the link joins. */
  fromTxid: string;
  toTxid: string;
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

/** `in` and `out` hold labelled chips and outside transactions; the `-unknown` bands are the
 * "?" rows; `all` is the one band of a timeline without lanes. */
export type TimelineBandKind = 'in' | 'in-unknown' | 'lane' | 'out-unknown' | 'out' | 'all';

export interface TimelineBand {
  /** The host's lane id, or the band kind for outside bands. */
  id: string;
  kind: TimelineBandKind;
  /** Host label for lanes; empty for the explorer's own bands (the renderer names them). */
  label: string;
  color?: string;
  /** The lane's current balance, when known. */
  balanceSats?: number;
  /** A black box lane: its account, drawn as a balance line instead of transactions. */
  box?: GraphBox;
  y: number;
  height: number;
}

/** A black box lane's drawing: its balance line, the events on it and its edges. */
export interface TimelineBoxMark {
  laneId: string;
  color: string;
  /** The balance as a step line across the lane, left to right. */
  points: { x: number; y: number }[];
  /** Bottom of the area under the line. */
  baseY: number;
  events: { x: number; y: number; direction: 'in' | 'out' | 'inside'; sats: number }[];
  /** Deposits run from the wallet transaction into the box, withdrawals out of it. */
  edges: {
    txid: string;
    direction: 'in' | 'out';
    sats: number;
    from: { x: number; y: number };
    to: { x: number; y: number };
  }[];
}

/** A payment between two black box lanes (a Lightning transfer between own accounts). */
export interface TimelineLaneTransfer {
  fromLaneId: string;
  toLaneId: string;
  sats?: number;
  color: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

export interface TimelineLayout {
  columns: TimelineColumn[];
  gaps: TimelineGap[];
  bands: TimelineBand[];
  chips: TimelineChip[];
  /** Filled in by `routeChipEdges` once node positions are final, with the open ends. */
  chipEdges: TimelineChipEdge[];
  links: TimelineLink[];
  openEnds: TimelineOpenEnd[];
  /** Filled in by `placeEdgeAmounts`. */
  edgeAmounts: TimelineEdgeAmount[];
  /** Filled in by `placeBoxLanes`. */
  boxes: TimelineBoxMark[];
  /** Filled in by `placeBoxLanes`: payments between two shown black box lanes. */
  laneTransfers?: TimelineLaneTransfer[];
  /** Everything drawn: lanes, columns and markers. Fit frames this. */
  bounds: { x: number; y: number; w: number; h: number };
}

type Box = { x: number; y: number; w: number; h: number };

/** Gap between columns: room for an edge's amount or a box's open end. */
export const TIMELINE_COL_GAP = 104;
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
const RESERVED = new Set(['in', 'in-unknown', 'out-unknown', 'out', 'all']);
/** Height of a black box lane's balance chart under its head strip. */
export const TIMELINE_BOX_H = 46;
/** Chip size and the gap between stacked chips. */
export const TIMELINE_CHIP_W = 164;
export const TIMELINE_CHIP_H = 34;
const CHIP_GAP = 8;
/** Space above and below the chip rows of a band. */
const CHIP_PAD = 6;
/** Where a chip edge enters or leaves the side of a box, from its top or bottom. */
const CHIP_EDGE_INSET = 18;
/** First gap route sits this far beside its column; more step further out. */
const CHIP_GAP_ROUTE = 30;
const CHIP_GAP_STEP = 5;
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
    !hasLanes ? 'all' : (laneId(txid) ?? (feedsLane.has(txid) ? 'in' : 'out'));

  // ─── Chips: the host's sources and destinations ──────────
  const endpointsOf = new Map<string, GraphEndpoints>();
  if (hasLanes && lanes.endpoints)
    for (const node of visible) {
      const found = lanes.endpoints.get(node.txid);
      if (found && laneId(node.txid) !== undefined) endpointsOf.set(node.txid, found);
    }
  // A swap whose two ends are both shown becomes a connector instead of two chips.
  const swapEnds = new Map<string, { label: string; from: string[]; to: string[] }>();
  for (const [txid, { sources, destinations }] of endpointsOf)
    for (const [list, side] of [
      [destinations, 'from'],
      [sources, 'to'],
    ] as const)
      for (const endpoint of list)
        if (endpoint.link?.kind === 'swap') {
          const ends = swapEnds.get(endpoint.link.id) ?? {
            label: endpoint.link.label,
            from: [],
            to: [],
          };
          if (!ends[side].includes(txid)) ends[side].push(txid);
          swapEnds.set(endpoint.link.id, ends);
        }
  const joined = (endpoint: GraphEndpoint) => {
    const ends = endpoint.link?.kind === 'swap' ? swapEnds.get(endpoint.link.id) : undefined;
    return !!ends && ends.from.length > 0 && ends.to.length > 0;
  };

  const order: {
    id: string;
    kind: TimelineBandKind;
    label: string;
    color?: string;
    balanceSats?: number;
    box?: GraphBox;
  }[] = [];
  const used = new Set(visible.map((node) => bandOf(node.txid)));
  for (const { sources, destinations } of endpointsOf.values()) {
    for (const endpoint of sources)
      if (!joined(endpoint)) used.add(endpoint.unknown ? 'in-unknown' : 'in');
    for (const endpoint of destinations)
      if (!joined(endpoint)) used.add(endpoint.unknown ? 'out-unknown' : 'out');
  }
  const groupRank = (lane: GraphLane) => GRAPH_LANE_GROUPS.indexOf(lane.group ?? 'wallet');
  const laneOrder = (lanes?.lanes ?? [])
    .map((lane, i) => ({ lane, i }))
    .sort((a, b) => groupRank(a.lane) - groupRank(b.lane) || a.i - b.i)
    .map(({ lane }) => lane);
  for (const kind of ['in', 'in-unknown'] as const)
    if (used.has(kind)) order.push({ id: kind, kind, label: '' });
  // Before any chain transactions are loaded the workspace lanes stand on their own. A Liquid
  // wallet always has its lane: its movements are on another chain, so only a peg or swap link
  // would ever join one of them to a shown Bitcoin transaction.
  for (const lane of laneOrder)
    if (
      !keys.size ||
      lane.box?.kind === 'liquid' ||
      lane.box?.events.some((event) => event.txid && visibleIds.has(event.txid))
    )
      used.add(lane.id);
  // A lane paid by or paying a shown lane over Lightning is shown with it, so the transfer
  // between the two accounts is drawn.
  if (keys.size)
    for (const lane of laneOrder)
      for (const transfer of lane.box?.transfers ?? [])
        if (used.has(lane.id) !== used.has(transfer.toLaneId)) {
          used.add(lane.id);
          used.add(transfer.toLaneId);
        }
  for (const lane of laneOrder)
    if (used.has(lane.id) && !RESERVED.has(lane.id))
      order.push({
        id: lane.id,
        kind: 'lane',
        label: lane.label,
        color: lane.color,
        ...(lane.balanceSats !== undefined ? { balanceSats: lane.balanceSats } : {}),
        ...(lane.box ? { box: lane.box } : {}),
      });
  for (const kind of ['out-unknown', 'out', 'all'] as const)
    if (used.has(kind)) order.push({ id: kind, kind, label: '' });
  const bandRank = new Map(order.map((band, i) => [band.id, i]));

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
        if (endpointsOf.has(node.txid)) width = Math.max(width, offsetOf(s) + TIMELINE_CHIP_W);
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

  // ─── Chip stacks: per band and column, grouped by counterparty ─
  type Draft = Omit<TimelineChip, 'x' | 'y' | 'w' | 'h'> & { slot: number };
  const stacks = new Map<string, Draft[]>();
  const chipGroups = new Map<string, Draft>();
  const chipOrder = [...endpointsOf.keys()]
    .map((txid) => ({ txid, slot: slotOf.get(txid)!, band: bandRank.get(bandOf(txid))! }))
    .sort(
      (a, b) =>
        a.slot - b.slot ||
        a.band - b.band ||
        (rowOf.get(a.txid) ?? 0) - (rowOf.get(b.txid) ?? 0) ||
        (a.txid < b.txid ? -1 : 1),
    );
  for (const { txid, slot } of chipOrder) {
    const col = colOfSlot[slot]!;
    const { sources, destinations } = endpointsOf.get(txid)!;
    for (const [list, side] of [
      [sources, 'in'],
      [destinations, 'out'],
    ] as const)
      for (const endpoint of list) {
        if (joined(endpoint)) continue;
        const band: TimelineChipBand = endpoint.unknown ? `${side}-unknown` : side;
        // Unknowns group only within their transaction, which a click opens
        const key = endpoint.suggestion
          ? `s|${endpoint.suggestion.id}|${txid}`
          : endpoint.unknown
            ? `u|${txid}`
            : endpoint.link
              ? `l|${endpoint.link.id}|${endpoint.color}`
              : `c|${endpoint.counterpartyId ?? endpoint.label}|${endpoint.color}`;
        const groupKey = `${band}|${col}|${key}`;
        const existing = chipGroups.get(groupKey);
        if (existing) {
          existing.count++;
          existing.amountSats += endpoint.amountSats;
          if (!existing.txids.includes(txid)) existing.txids.push(txid);
          continue;
        }
        const draft: Draft = {
          id: `${band}:${col}:${key}`,
          band,
          col,
          slot,
          label: endpoint.link?.kind === 'swap' ? `⇄ ${endpoint.link.label}` : endpoint.label,
          ...(endpoint.named && !endpoint.link ? { named: true } : {}),
          color: endpoint.color,
          amountSats: endpoint.amountSats,
          count: 1,
          unknown: endpoint.unknown,
          ...(endpoint.suggestion ? { suggestion: endpoint.suggestion } : {}),
          ...(endpoint.link ? { link: endpoint.link } : {}),
          txids: [txid],
        };
        chipGroups.set(groupKey, draft);
        const stackKey = `${band}|${col}`;
        const stack = stacks.get(stackKey);
        if (stack) stack.push(draft);
        else stacks.set(stackKey, [draft]);
      }
  }
  const chipRows = new Map<TimelineChipBand, number>();
  for (const [key, stack] of stacks) {
    const band = key.slice(0, key.indexOf('|')) as TimelineChipBand;
    chipRows.set(band, Math.max(chipRows.get(band) ?? 0, stack.length));
  }

  // ─── Positions ────────────────────────────────────────────
  // Each band grows to fit its sub-rows of boxes and its rows of chips. Chips sit nearest the
  // lanes: below the In band's boxes, above the Out band's.
  const bands: TimelineBand[] = [];
  const rowTop = new Map<string, number[]>();
  const chipTop = new Map<string, number>();
  const CHIP_ROW = TIMELINE_CHIP_H + CHIP_GAP;
  let y = TOP;
  for (const band of order) {
    const top = y;
    y += TIMELINE_LANE_HEAD;
    const chips = chipRows.get(band.id as TimelineChipBand) ?? 0;
    const placeChips = () => {
      if (!chips) return;
      chipTop.set(band.id, y + CHIP_PAD);
      y += 2 * CHIP_PAD + chips * CHIP_ROW - CHIP_GAP;
    };
    if (band.kind === 'out') placeChips();
    const tops: number[] = [];
    for (const h of rowHeight.get(band.id) ?? []) {
      tops.push(y + ROW_TOP);
      y += ROW_TOP + h + ROW_BOTTOM;
    }
    if (band.kind !== 'out') placeChips();
    if (band.box && !tops.length) y += TIMELINE_BOX_H;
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
  const chips: TimelineChip[] = [];
  for (const [key, stack] of stacks) {
    const band = key.slice(0, key.indexOf('|'));
    stack.forEach(({ slot, ...draft }, i) =>
      chips.push({
        ...draft,
        x: columns[draft.col]!.x + offsetOf(slot),
        y: chipTop.get(band)! + i * CHIP_ROW,
        w: TIMELINE_CHIP_W,
        h: TIMELINE_CHIP_H,
      }),
    );
  }
  const links: TimelineLink[] = [];
  for (const [id, ends] of swapEnds)
    if (ends.from.length && ends.to.length)
      for (const fromTxid of ends.from)
        for (const toTxid of ends.to)
          links.push({
            id: `${id}:${fromTxid}:${toTxid}`,
            kind: 'swap',
            label: ends.label,
            from: { x: 0, y: 0 },
            to: { x: 0, y: 0 },
            fromTxid,
            toTxid,
          });
  // A possible own wallet shown at both ends: the destination chip joins the source chip
  const ownEnds = new Map<string, { from?: TimelineChip; to?: TimelineChip }>();
  for (const chip of chips)
    if (chip.link?.kind === 'own-wallet') {
      const ends = ownEnds.get(chip.link.id) ?? {};
      if (chip.band.startsWith('out')) ends.from ??= chip;
      else ends.to ??= chip;
      ownEnds.set(chip.link.id, ends);
    }
  for (const [id, { from, to }] of ownEnds)
    if (from && to)
      links.push({
        id,
        kind: 'own-wallet',
        label: from.link!.label,
        from: { x: from.x + from.w, y: from.y + from.h / 2 },
        to: { x: to.x, y: to.y + to.h / 2 },
        fromTxid: from.txids[0]!,
        toTxid: to.txids[0]!,
      });

  const lastCol = columns.at(-1);
  const left = MARGIN.left - BAND_PAD_X;
  const right =
    (lastCol ? lastCol.x + lastCol.width : MARGIN.left + (bands.length ? 480 : 0)) + BAND_PAD_X;
  return {
    positions,
    colOf,
    timeline: {
      columns,
      gaps,
      bands,
      chips,
      chipEdges: [],
      links,
      openEnds: [],
      edgeAmounts: [],
      boxes: [],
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
  chips: readonly TimelineChip[] = [],
): void {
  // Merged obstacle intervals per column, sorted by top
  const obstacles: [number, number][][] = columns.map(() => []);
  for (const [txid, pos] of positions) {
    const c = colOf.get(txid);
    if (c === undefined || moved?.has(txid)) continue;
    obstacles[c]!.push([pos.y - CLEAR_ABOVE, pos.y + pos.h + CLEAR_BELOW]);
  }
  for (const chip of chips) obstacles[chip.col]?.push([chip.y - 6, chip.y + chip.h + 6]);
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

// ─── Chip edges ─────────────────────────────────────────────────

/**
 * Lines from each chip to its transactions, and the ends of the links, once node positions are
 * final. A source chip drops straight down onto the top of its box and a destination chip hangs
 * straight below its box when nothing in the column is in the way; otherwise the line runs
 * through the gap beside the column, which holds no boxes, and meets the box's side. A dragged
 * box gets a direct line.
 */
export function routeChipEdges(
  timeline: TimelineLayout,
  positions: ReadonlyMap<string, Box>,
  colOf: ReadonlyMap<string, number>,
  moved?: ReadonlySet<string>,
  openEnds?: ReadonlyMap<string, readonly GraphOpenEnd[]>,
): void {
  timeline.openEnds = [];
  for (const [txid, ends] of openEnds ?? []) {
    const box = positions.get(txid);
    if (!box || !ends.length) continue;
    const largest = ends.reduce((a, b) => (b.amountSats > a.amountSats ? b : a));
    timeline.openEnds.push({
      txid,
      x: box.x + box.w + OPEN_END_DX,
      y: box.y + box.h - OPEN_END_H - 6,
      w: TIMELINE_OPEN_END_W,
      h: OPEN_END_H,
      amountSats: ends.reduce((sum, end) => sum + end.amountSats, 0),
      count: ends.length,
      color: largest.color,
      vouts: ends.map((end) => end.vout),
    });
  }
  const { columns, chips } = timeline;
  // Boxes and chips per column, the obstacles a straight run must miss
  const inColumn: { id: string; box: Box }[][] = columns.map(() => []);
  for (const [txid, box] of positions) {
    const c = colOf.get(txid);
    if (c !== undefined && !moved?.has(txid)) inColumn[c]!.push({ id: txid, box });
  }
  for (const chip of chips) inColumn[chip.col]!.push({ id: chip.id, box: chip });
  const sideRoutes = new Map<string, number>();
  const nextRoute = (key: string) => {
    const n = sideRoutes.get(key) ?? 0;
    sideRoutes.set(key, n + 1);
    return CHIP_GAP_ROUTE + (n % 6) * CHIP_GAP_STEP;
  };
  const clear = (col: number, x1: number, x2: number, y1: number, y2: number, skip: string[]) =>
    !inColumn[col]!.some(
      ({ id, box }) =>
        !skip.includes(id) &&
        box.x < Math.max(x1, x2) + 2 &&
        Math.min(x1, x2) - 2 < box.x + box.w &&
        box.y < y2 &&
        y1 < box.y + box.h,
    );
  const edges: TimelineChipEdge[] = [];
  for (const chip of chips)
    for (const txid of chip.txids) {
      const node = positions.get(txid);
      if (!node) continue;
      const col = columns[chip.col]!;
      const source = chip.band.startsWith('in');
      const id = `${chip.id}>${txid}`;
      const cx = chip.x + chip.w / 2;
      const nx = node.x + Math.min(node.w / 2, chip.w / 2);
      const direct = moved?.has(txid) || colOf.get(txid) !== chip.col;
      if (source) {
        const a = { x: cx, y: chip.y + chip.h };
        const b = { x: nx, y: node.y };
        if (direct || (a.y < b.y && clear(chip.col, a.x, b.x, a.y, b.y, [chip.id, txid]))) {
          edges.push({
            id,
            chipId: chip.id,
            txid,
            color: chip.color,
            kind: 'drop',
            points: [a, b],
          });
          continue;
        }
        const gx = col.x - nextRoute(`L${chip.col}`);
        const cy = chip.y + chip.h / 2;
        const ny = node.y + CHIP_EDGE_INSET;
        edges.push({
          id,
          chipId: chip.id,
          txid,
          color: chip.color,
          kind: 'route',
          points: [
            { x: chip.x, y: cy },
            { x: gx, y: cy },
            { x: gx, y: ny },
            { x: node.x, y: ny },
          ],
        });
      } else {
        const a = { x: nx, y: node.y + node.h };
        const b = { x: cx, y: chip.y };
        if (direct || (a.y < b.y && clear(chip.col, a.x, b.x, a.y, b.y, [chip.id, txid]))) {
          edges.push({
            id,
            chipId: chip.id,
            txid,
            color: chip.color,
            kind: 'drop',
            points: [a, b],
          });
          continue;
        }
        const gx = col.x + col.width + nextRoute(`R${chip.col}`);
        const ny = node.y + node.h - CHIP_EDGE_INSET;
        const cy = chip.y + chip.h / 2;
        edges.push({
          id,
          chipId: chip.id,
          txid,
          color: chip.color,
          kind: 'route',
          points: [
            { x: node.x + node.w, y: ny },
            { x: gx, y: ny },
            { x: gx, y: cy },
            { x: chip.x + chip.w, y: cy },
          ],
        });
      }
    }
  timeline.chipEdges = edges;
  // A swap leaves the outflow's box at its lower right and enters the inflow's at its upper left
  for (const link of timeline.links) {
    if (link.kind !== 'swap') continue;
    const from = positions.get(link.fromTxid);
    const to = positions.get(link.toTxid);
    if (from) link.from = { x: from.x + from.w, y: from.y + from.h - CHIP_EDGE_INSET };
    if (to) link.to = { x: to.x, y: to.y + CHIP_EDGE_INSET };
  }
}

// ─── Amounts ────────────────────────────────────────────────────

/** Open-end coin size, and its distance from the box. */
export const TIMELINE_OPEN_END_W = 80;
const OPEN_END_H = 18;
const OPEN_END_DX = 8;
/** Amount labels keep this far left of the receiving box, clear of its expand button. */
const AMOUNT_DX = 14;
/** Baseline of the first amount above the edge's end, and the step between stacked ones. */
const AMOUNT_DY = 9;
export const TIMELINE_AMOUNT_STEP = 12;
/** Amounts stacked at one box at most; edges past it keep their line only. */
const MAX_AMOUNTS = 5;
/** Font size of amounts. */
export const TIMELINE_AMOUNT_FONT = 9;

/**
 * Amounts the edges carry: the sum of the spent outputs on each edge, right-aligned just left of
 * the receiving box where every edge ends level with it, so the text sits in the column gap and
 * never on a box. Several edges into one box stack upwards, top source first. Edges into the
 * open box are left out: its ports list the amounts.
 */
export function placeEdgeAmounts(
  edges: readonly LayoutEdge[],
  txOf: (txid: string) => { vout: readonly { value: number }[] } | undefined,
  expandedTxid?: string | null,
): TimelineEdgeAmount[] {
  const byTarget = new Map<string, LayoutEdge[]>();
  for (const edge of edges) {
    if (edge.toTxid === expandedTxid || !edge.outputIndices?.length) continue;
    const list = byTarget.get(edge.toTxid);
    if (list) list.push(edge);
    else byTarget.set(edge.toTxid, [edge]);
  }
  const amounts: TimelineEdgeAmount[] = [];
  for (const list of byTarget.values()) {
    list.sort((a, b) => b.y1 - a.y1 || (a.fromTxid < b.fromTxid ? -1 : 1));
    list.slice(0, MAX_AMOUNTS).forEach((edge, i) => {
      const tx = txOf(edge.fromTxid);
      const sats = edge.outputIndices!.reduce((sum, vout) => sum + (tx?.vout[vout]?.value ?? 0), 0);
      amounts.push({
        key: `e-${edge.fromTxid}-${edge.toTxid}`,
        x: edge.x2 - AMOUNT_DX,
        y: edge.y2 - AMOUNT_DY - i * TIMELINE_AMOUNT_STEP,
        sats,
      });
    });
  }
  return amounts;
}

// ─── Black box lanes ────────────────────────────────────────────

/** Space above and below a box lane's balance chart. */
const BOX_PAD = 8;

/**
 * Draw each shown black box lane: its balance as a step line over time, and an edge between the
 * box and each shown wallet transaction that paid into it or received from it, at that
 * transaction. Times between columns are placed by the columns' block times.
 */
export function placeBoxLanes(timeline: TimelineLayout, positions: ReadonlyMap<string, Box>): void {
  const { columns, bounds } = timeline;
  const left = bounds.x;
  const right = bounds.x + bounds.w;
  // Column centres by block time (ms), for events whose transaction is not shown
  const anchors = columns
    .filter((col) => col.time !== undefined)
    .map((col) => ({ t: col.time! * 1000, x: col.x + col.width / 2 }));
  if (!columns.length) {
    let first = Infinity;
    let last = -Infinity;
    for (const band of timeline.bands) {
      for (const event of band.box?.events ?? []) {
        if (event.time === undefined) continue;
        first = Math.min(first, event.time);
        last = Math.max(last, event.time);
      }
    }
    if (first < last) anchors.push({ t: first, x: left }, { t: last, x: right });
    else if (Number.isFinite(first)) anchors.push({ t: first, x: (left + right) / 2 });
  }
  const timeX = (t: number) => {
    if (!anchors.length) return right;
    if (t <= anchors[0]!.t) return Math.max(left, anchors[0]!.x - (anchors[0]!.t - t > 0 ? 40 : 0));
    for (let i = 1; i < anchors.length; i++) {
      const [a, b] = [anchors[i - 1]!, anchors[i]!];
      if (t <= b.t) return b.t === a.t ? b.x : a.x + ((b.x - a.x) * (t - a.t)) / (b.t - a.t);
    }
    return Math.min(right, anchors.at(-1)!.x + 40);
  };
  timeline.boxes = [];
  for (const band of timeline.bands) {
    const box = band.box;
    if (!box) continue;
    const top = band.y + TIMELINE_LANE_HEAD + BOX_PAD;
    const baseY = band.y + band.height - BOX_PAD;
    const placed = box.events
      .filter((event) => event.time !== undefined)
      .map((event) => {
        const node = event.txid ? positions.get(event.txid) : undefined;
        return { event, node, x: node ? node.x + node.w / 2 : timeX(event.time!) };
      })
      .sort((a, b) => a.x - b.x || a.event.time! - b.event.time!);
    const max = Math.max(1, ...box.events.map((event) => event.balanceSats));
    const yOf = (balance: number) => baseY - (Math.max(0, balance) / max) * (baseY - top);
    const first = placed[0]?.event;
    let balance = first ? first.balanceSats - first.sats : box.balanceSats;
    const points = [{ x: left, y: yOf(balance) }];
    const events: TimelineBoxMark['events'] = [];
    const edges: TimelineBoxMark['edges'] = [];
    for (const { event, node, x } of placed) {
      const at = Math.min(right, Math.max(left, x));
      points.push({ x: at, y: yOf(balance) });
      balance = event.balanceSats;
      points.push({ x: at, y: yOf(balance) });
      events.push({ x: at, y: yOf(balance), direction: event.direction, sats: event.sats });
      if (node && event.txid && event.direction !== 'inside') {
        // From the box's nearer edge to the transaction's nearer edge
        const below = node.y > band.y;
        const boxEnd = { x: at, y: below ? band.y + band.height : band.y };
        const txEnd = { x: at, y: below ? node.y : node.y + node.h };
        edges.push({
          txid: event.txid,
          direction: event.direction,
          sats: Math.abs(event.sats),
          from: event.direction === 'in' ? txEnd : boxEnd,
          to: event.direction === 'in' ? boxEnd : txEnd,
        });
      }
    }
    points.push({ x: right, y: yOf(balance) });
    timeline.boxes.push({
      laneId: band.id,
      color: band.color ?? '#888888',
      points,
      baseY,
      events,
      edges,
    });
  }
  // Transfers between two shown box lanes: from the paying lane's nearer edge to the receiving
  // lane's, at the payment's time.
  const bands = new Map(timeline.bands.map((band) => [band.id, band]));
  const transfers: TimelineLaneTransfer[] = [];
  for (const band of timeline.bands)
    for (const transfer of band.box?.transfers ?? []) {
      const target = bands.get(transfer.toLaneId);
      if (!target?.box || target === band) continue;
      const x = Math.min(right, Math.max(left, timeX(transfer.time)));
      const down = target.y > band.y;
      transfers.push({
        fromLaneId: band.id,
        toLaneId: target.id,
        ...(transfer.sats !== undefined ? { sats: transfer.sats } : {}),
        color: band.color ?? '#888888',
        from: { x, y: down ? band.y + band.height : band.y },
        to: { x, y: down ? target.y : target.y + target.height },
      });
    }
  timeline.laneTransfers = transfers;
}
