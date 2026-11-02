/**
 * Cost basis lots: FIFO (first in, first out) and the Austrian moving average, following the
 * method of rp2 (Apache-2.0; see docs/references.md). Original code, no rp2 source copied.
 *
 * Pools hold bitcoin: each venue account has its own queue, and all own wallets share one,
 * so a move between own wallets keeps the acquisition date. A transfer between pools moves
 * the oldest lots with their dates. A cost or proceeds value that is not known stays
 * `undefined` all the way through: an unknown basis is never treated as zero.
 *
 * Pure: amounts are in sats and in one fiat currency; nothing is read from the workspace.
 */

import type { CostBasisMethod } from './tradeRecords';

export type { CostBasisMethod };

export interface LotAcquisition {
  kind: 'acquire';
  id: string;
  /** ISO timestamp or `YYYY-MM-DD`. */
  at: string;
  pool: string;
  sats: number;
  /** Total cost including fees; `undefined` when unknown (a gift, an unrecorded inflow). */
  cost?: number;
}

export interface LotDisposalEvent {
  kind: 'dispose';
  id: string;
  at: string;
  pool: string;
  sats: number;
  /** Proceeds after fees; `undefined` when unknown (a payment for goods, an unrecorded sale). */
  proceeds?: number;
  /** Bitcoin fee paid on top of `sats`; consumed without proceeds. */
  feeSats?: number;
}

export interface LotTransfer {
  kind: 'transfer';
  id: string;
  at: string;
  from: string;
  to: string;
  sats: number;
  /** Bitcoin fee paid on top of `sats` (e.g. a withdrawal fee); consumed without proceeds. */
  feeSats?: number;
}

export interface LotFee {
  kind: 'fee';
  id: string;
  at: string;
  pool: string;
  sats: number;
}

export type LotEvent = LotAcquisition | LotDisposalEvent | LotTransfer | LotFee;

export interface OpenLot {
  /** ID of the acquisition the lot comes from; absent for bitcoin of unknown origin. */
  lotId?: string;
  pool: string;
  acquiredAt?: string;
  sats: number;
  cost?: number;
}

export interface DisposalSlice {
  lotId?: string;
  acquiredAt?: string;
  sats: number;
  cost?: number;
  holdingDays?: number;
  /** Sold after the first anniversary of the acquisition (German private sale rule). */
  heldOverOneYear?: boolean;
}

export interface LotDisposal {
  eventId: string;
  at: string;
  pool: string;
  sats: number;
  proceeds?: number;
  /** Known only when every sat sold has a known cost. */
  cost?: number;
  /** Proceeds minus cost; known only when both are. */
  gain?: number;
  slices: DisposalSlice[];
  /** Shortest holding period among the slices (FIFO only). */
  holdingDays?: number;
  /** FIFO: sats sold after the first anniversary of their acquisition, and within it. */
  taxFreeSats: number;
  taxableSats: number;
  /** FIFO: sats whose acquisition date is unknown (sold beyond the recorded holdings). */
  unknownDateSats: number;
  /** Sats whose cost is unknown. */
  unknownBasisSats: number;
}

export interface LotResult {
  method: CostBasisMethod;
  disposals: LotDisposal[];
  open: OpenLot[];
  /** Sats consumed by bitcoin fees, with their cost where known. */
  fees: { eventId: string; sats: number; cost?: number }[];
}

const DAY_MS = 86_400_000;

const timeOf = (at: string) => Date.parse(at.length === 10 ? `${at}T00:00:00Z` : at);

/** Whole days between two dates. */
function holdingDays(from: string, to: string): number {
  return Math.floor((timeOf(to) - timeOf(from)) / DAY_MS);
}

/** Sold strictly after the first anniversary (calendar), as §23 EStG counts "one year". */
export function heldOverOneYear(acquiredAt: string, soldAt: string): boolean {
  const acquired = new Date(timeOf(acquiredAt));
  const anniversary = Date.UTC(
    acquired.getUTCFullYear() + 1,
    acquired.getUTCMonth(),
    acquired.getUTCDate(),
  );
  // 29 February rolls over to 1 March in a common year, which Date.UTC does by itself.
  const sold = new Date(timeOf(soldAt));
  const soldDay = Date.UTC(sold.getUTCFullYear(), sold.getUTCMonth(), sold.getUTCDate());
  return soldDay > anniversary;
}

const roundFiat = (value: number | undefined) =>
  value === undefined ? undefined : Math.round(value * 100) / 100;

interface Lot {
  lotId?: string;
  acquiredAt?: string;
  sats: number;
  cost?: number;
}

/** A pool under one method: take sats out (returning slices) and put lots in. */
interface Pool {
  take(sats: number): Lot[];
  put(lots: readonly Lot[]): void;
  open(): Lot[];
}

function fifoPool(): Pool {
  const queue: Lot[] = [];
  const key = (lot: Lot) => (lot.acquiredAt ? timeOf(lot.acquiredAt) : Number.POSITIVE_INFINITY);
  return {
    take(sats) {
      const taken: Lot[] = [];
      let left = sats;
      while (left > 0 && queue.length) {
        const head = queue[0];
        if (head.sats <= left) {
          taken.push(head);
          queue.shift();
          left -= head.sats;
        } else {
          const share = left / head.sats;
          const cost = head.cost === undefined ? undefined : head.cost * share;
          taken.push({ ...head, sats: left, cost });
          head.sats -= left;
          if (head.cost !== undefined) head.cost -= cost!;
          left = 0;
        }
      }
      // Sold or moved more than the pool holds: the rest has no known lot.
      if (left > 0) taken.push({ sats: left });
      return taken;
    },
    put(lots) {
      for (const lot of lots) {
        // Keep the queue in acquisition order so moved lots are sold in date order.
        let index = queue.length;
        while (index > 0 && key(queue[index - 1]) > key(lot)) index--;
        queue.splice(index, 0, { ...lot });
      }
    },
    open: () => queue.map((lot) => ({ ...lot })),
  };
}

/** Austrian moving average: one average cost per pool; unknown-cost sats are tracked apart
 * and taken proportionally, so a pool with any unknown share yields an unknown cost. */
function averagePool(): Pool {
  let knownSats = 0;
  let knownCost = 0;
  let unknownSats = 0;
  return {
    take(sats) {
      const held = knownSats + unknownSats;
      const fromPool = Math.min(sats, held);
      const unknownShare = held > 0 ? (fromPool * unknownSats) / held : 0;
      const knownShare = fromPool - unknownShare;
      const cost = knownSats > 0 ? (knownCost * knownShare) / knownSats : 0;
      knownCost -= cost;
      knownSats -= knownShare;
      unknownSats -= unknownShare;
      const taken: Lot[] = [];
      if (knownShare > 0) taken.push({ sats: knownShare, cost });
      const unknown = unknownShare + (sats - fromPool);
      if (unknown > 0) taken.push({ sats: unknown });
      return taken;
    },
    put(lots) {
      for (const lot of lots) {
        if (lot.cost === undefined) unknownSats += lot.sats;
        else {
          knownSats += lot.sats;
          knownCost += lot.cost;
        }
      }
    },
    open() {
      const lots: Lot[] = [];
      if (knownSats > 0.5) lots.push({ sats: knownSats, cost: knownCost });
      if (unknownSats > 0.5) lots.push({ sats: unknownSats });
      return lots;
    },
  };
}

const ORDER: Record<LotEvent['kind'], number> = { acquire: 0, transfer: 1, fee: 2, dispose: 3 };

/** Compute lots, disposals and open positions. Events on the same instant run acquisitions
 * first, then transfers, fees and disposals; otherwise in the order given. */
export function computeLots(events: readonly LotEvent[], method: CostBasisMethod): LotResult {
  const pools = new Map<string, Pool>();
  const pool = (name: string) => {
    let found = pools.get(name);
    if (!found) {
      found = method === 'fifo' ? fifoPool() : averagePool();
      pools.set(name, found);
    }
    return found;
  };
  const ordered = events
    .map((event, index) => ({ event, index, time: timeOf(event.at) }))
    .filter((entry) => !Number.isNaN(entry.time) && entry.event.sats > 0)
    .sort(
      (a, b) => a.time - b.time || ORDER[a.event.kind] - ORDER[b.event.kind] || a.index - b.index,
    );
  const disposals: LotDisposal[] = [];
  const fees: LotResult['fees'] = [];
  const consumeFee = (eventId: string, name: string, sats: number) => {
    if (!sats) return;
    const taken = pool(name).take(sats);
    fees.push({
      eventId,
      sats,
      cost: taken.every((lot) => lot.cost !== undefined)
        ? roundFiat(taken.reduce((sum, lot) => sum + lot.cost!, 0))
        : undefined,
    });
  };
  for (const { event } of ordered) {
    switch (event.kind) {
      case 'acquire':
        pool(event.pool).put([
          { lotId: event.id, acquiredAt: event.at, sats: event.sats, cost: event.cost },
        ]);
        break;
      case 'transfer': {
        const moved = pool(event.from).take(event.sats);
        consumeFee(event.id, event.from, event.feeSats ?? 0);
        pool(event.to).put(moved);
        break;
      }
      case 'fee':
        consumeFee(event.id, event.pool, event.sats);
        break;
      case 'dispose': {
        const taken = pool(event.pool).take(event.sats);
        consumeFee(event.id, event.pool, event.feeSats ?? 0);
        const slices: DisposalSlice[] = taken.map((lot) => {
          const days =
            method === 'fifo' && lot.acquiredAt ? holdingDays(lot.acquiredAt, event.at) : undefined;
          return {
            ...(lot.lotId ? { lotId: lot.lotId } : {}),
            ...(lot.acquiredAt ? { acquiredAt: lot.acquiredAt } : {}),
            sats: lot.sats,
            ...(lot.cost !== undefined ? { cost: roundFiat(lot.cost) } : {}),
            ...(days !== undefined ? { holdingDays: days } : {}),
            ...(method === 'fifo' && lot.acquiredAt
              ? { heldOverOneYear: heldOverOneYear(lot.acquiredAt, event.at) }
              : {}),
          };
        });
        const knownCost = taken.every((lot) => lot.cost !== undefined);
        const cost = knownCost
          ? roundFiat(taken.reduce((sum, lot) => sum + lot.cost!, 0))
          : undefined;
        const unknownBasisSats = taken.reduce(
          (sum, lot) => sum + (lot.cost === undefined ? lot.sats : 0),
          0,
        );
        // The holding period depends on the acquisition date only, not on a known cost.
        const dated = method === 'fifo' ? slices.filter((slice) => slice.acquiredAt) : [];
        const taxFreeSats = dated.reduce(
          (sum, slice) => sum + (slice.heldOverOneYear ? slice.sats : 0),
          0,
        );
        const taxableSats =
          method === 'fifo'
            ? dated.reduce((sum, slice) => sum + (slice.heldOverOneYear ? 0 : slice.sats), 0)
            : event.sats;
        const days = slices.flatMap((slice) =>
          slice.holdingDays === undefined ? [] : [slice.holdingDays],
        );
        disposals.push({
          eventId: event.id,
          at: event.at,
          pool: event.pool,
          sats: event.sats,
          ...(event.proceeds !== undefined ? { proceeds: roundFiat(event.proceeds) } : {}),
          ...(cost !== undefined ? { cost } : {}),
          ...(cost !== undefined && event.proceeds !== undefined
            ? { gain: roundFiat(event.proceeds - cost) }
            : {}),
          slices,
          ...(days.length && days.length === slices.length
            ? { holdingDays: Math.min(...days) }
            : {}),
          taxFreeSats,
          taxableSats,
          unknownDateSats: method === 'fifo' ? event.sats - taxFreeSats - taxableSats : 0,
          unknownBasisSats,
        });
        break;
      }
    }
  }
  const open: OpenLot[] = [];
  for (const [name, entry] of pools)
    for (const lot of entry.open())
      open.push({
        ...(lot.lotId ? { lotId: lot.lotId } : {}),
        pool: name,
        ...(lot.acquiredAt ? { acquiredAt: lot.acquiredAt } : {}),
        sats: lot.sats,
        ...(lot.cost !== undefined ? { cost: roundFiat(lot.cost) } : {}),
      });
  return { method, disposals, open, fees };
}
