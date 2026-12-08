import type { CompactRecords } from '../../../../explorerContract';
import { MARGIN, NODE_H, NODE_W, ROW_GAP } from './constants';
import type { Box } from './types';

const stepX = NODE_W + 64;
const stepY = NODE_H + ROW_GAP + 20;

/** A withdrawal and its matched deposit share a row. Other chains get their own space.
 * Wrap whole components into banks so a large import stays within reach. */
export function compactRecordPositions(records: CompactRecords) {
  const result = new Map<string, { x: number; y: number }>();
  const groups = new Map<string, typeof records.nodes>();
  for (const n of records.nodes) {
    if (n.contextPosition) {
      result.set(n.id, { x: n.contextPosition.col * stepX, y: n.contextPosition.row * stepY });
      continue;
    }
    if (n.chainTxid) continue;
    const key = n.movementId ?? n.id;
    const group = groups.get(key) ?? [];
    group.push(n);
    groups.set(key, group);
  }
  const owner = new Map(records.nodes.map((n) => [n.id, n.movementId ?? n.id]));
  const peers = new Map<string, string[]>();
  for (const link of records.links) {
    const from = owner.get(link.from),
      to = owner.get(link.to);
    if (!link.path || !from || !to || from === to || !groups.has(from) || !groups.has(to)) continue;
    for (const [a, b] of [
      [from, to],
      [to, from],
    ]) {
      const list = peers.get(a) ?? [];
      list.push(b);
      peers.set(a, list);
    }
  }
  const components: string[][] = [];
  const seen = new Set<string>();
  for (const id of groups.keys()) {
    if (seen.has(id)) continue;
    const chain = [id];
    seen.add(id);
    for (const key of chain)
      for (const next of peers.get(key) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          chain.push(next);
        }
      }
    components.push(chain);
  }
  const wide = components.some((c) => c.length > 1);
  const inboundStart = records.nodes.reduce((max, n) => Math.max(max, (n.column ?? 0) + 1), 3);
  const columns = wide ? inboundStart + 3 : records.nodes.some((n) => n.movementId) ? 3 : 1;
  const rowsPerBank = Math.max(
    2,
    Math.ceil(Math.sqrt((groups.size * (columns + 1) * stepX) / stepY)),
  );
  let bank = 0,
    row = 0;
  for (const chain of components) {
    const sides = [
      chain.filter((id) => groups.get(id)![0].venue?.section !== 'in'),
      chain.filter((id) => groups.get(id)![0].venue?.section === 'in'),
    ];
    const blocks = sides.map((side) =>
      side.map((id) => {
        const nodes = groups.get(id)!;
        const counts = new Map<number, number>();
        for (const n of nodes) {
          const col = n.column ?? 0;
          counts.set(col, (counts.get(col) ?? 0) + 1);
        }
        return { nodes, height: Math.max(...counts.values()) };
      }),
    );
    const height = Math.max(...blocks.map((side) => side.reduce((sum, b) => sum + b.height, 0)));
    if (row && row + height > rowsPerBank) {
      bank++;
      row = 0;
    }
    blocks.forEach((side, index) => {
      let y = row;
      for (const block of side) {
        const used = new Map<number, number>();
        for (const n of block.nodes) {
          const col = n.column ?? 0;
          const offset = used.get(col) ?? 0;
          used.set(col, offset + 1);
          const half = chain.length > 1 && index === 1 ? inboundStart : 0;
          result.set(n.id, {
            x: (bank * (columns + 1) + half + col) * stepX,
            y: (y + offset) * stepY,
          });
        }
        y += block.height;
      }
    });
    row += height;
  }
  return result;
}

export function placeCompactCenters(
  centers: ReadonlyMap<string, { x: number; y: number }>,
  transactions: ReadonlyMap<string, Box>,
  nodes: CompactRecords['nodes'],
  overrides?: ReadonlyMap<string, { x: number; y: number }>,
) {
  let top = MARGIN.top,
    left = Infinity,
    right = -Infinity,
    minY = Infinity,
    bottom = -Infinity;
  for (const tx of transactions.values()) top = Math.max(top, tx.y + tx.h + 2 * ROW_GAP);
  const positions = new Map<string, Box>();
  const origins = new Map<string, { x: number; y: number }>();
  const counts = new Map<string, number>();
  for (const n of nodes) {
    if (!n.chainTxid) continue;
    const parent = transactions.get(n.chainTxid);
    if (!parent) continue;
    const left = n.column === 0,
      key = n.chainTxid + ':' + n.column;
    const row = counts.get(key) ?? 0;
    counts.set(key, row + 1);
    top = Math.max(top, parent.y + row * stepY + NODE_H + 2 * ROW_GAP);
    origins.set(n.id, {
      x: left ? parent.x - stepX : parent.x + parent.w + 64,
      y: parent.y + row * stepY,
    });
  }
  for (const [id, p] of centers) origins.set(id, { x: MARGIN.left + p.x, y: top + p.y });
  for (const [id, origin] of origins) {
    const pos = overrides?.get(id) ?? origin;
    positions.set(id, { ...pos, w: NODE_W, h: NODE_H });
    left = Math.min(left, pos.x);
    right = Math.max(right, pos.x + NODE_W);
    minY = Math.min(minY, pos.y);
    bottom = Math.max(bottom, pos.y + NODE_H);
  }
  return {
    positions,
    bounds: positions.size ? { x: left, y: minY, w: right - left, h: bottom - minY } : undefined,
  };
}
