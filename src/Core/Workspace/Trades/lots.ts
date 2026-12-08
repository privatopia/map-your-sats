/**
 * Cost basis lots: FIFO (first in, first out) and the Austrian moving average, following the
 * method of rp2 (Apache-2.0; see docs/references.md). Original code, no rp2 source copied.
 *
 * The ledger supplies a pool for each holding location for the moving average. German FIFO
 * runs over one pool in `pooledFifo.ts`; the FIFO pool here only moves the oldest lots with
 * their dates on a transfer between pools. A cost or proceeds value that is not known stays
 * `undefined` all the way through: an unknown basis is never treated as zero.
 *
 * Pure: amounts are in sats and in one fiat currency; nothing is read from the workspace.
 */

import type { CostBasisMethod } from './tradeRecords';

export type { CostBasisMethod };

/** EUR in whole cents, half a cent away from zero. The product is corrected to 15
 * significant digits first, so 0.575 becomes 58 cents, not 57 (`0.575 * 100` is 57.4999...). */
export function eurCents(value: number): number {
  const cents = Math.round(Number(Math.abs(value * 100).toPrecision(15)));
  return value < 0 ? -cents : cents;
}

/** `cents * part / whole` in whole cents, half a cent away from zero, computed exactly in
 * integers: a cumulative share of a total (allocated by sats) does not depend on how floating
 * point represents the product. `cents`, `part` and `whole` are integers; `whole` is not 0. */
export function shareOfCents(cents: number, part: number, whole: number): number {
  const product = BigInt(cents) * BigInt(part);
  const divisor = BigInt(whole);
  const negative = product < 0n !== divisor < 0n;
  const numerator = product < 0n ? -product : product;
  const denominator = divisor < 0n ? -divisor : divisor;
  const quotient = numerator / denominator;
  const rounded = 2n * (numerator % denominator) >= denominator ? quotient + 1n : quotient;
  return Number(negative ? -rounded : rounded);
}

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
  /** An unidentified endpoint has no pool of known holdings. */
  from?: string;
  to?: string;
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
  /** The transfer that brought bitcoin of unknown origin into the pool. */
  originId?: string;
  lotId?: string;
  acquiredAt?: string;
  sats: number;
  cost?: number;
  holdingDays?: number;
  /** Sold after the first anniversary of the acquisition (German private sale rule). */
  heldOverOneYear?: boolean;
  /** Sold beyond the recorded purchases: assumed cost 0, held within one year. */
  assumedZeroCost?: boolean;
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
  /** German FIFO: what left the pool, a sale, a trade's BTC fee or BTC sent to someone else. */
  movement?: 'sell' | 'btc-fee' | 'sent';
  /** German FIFO: for a BTC fee, the buy, sale or credit it belongs to (also when booked
   * separately as its own fee booking). */
  feeOf?: string;
  /** German FIFO: the venue account (`account:<id>`) or wallets (`wallet:<id>`) it left. */
  places?: readonly string[];
}

/** A disposal as an observer sees it: it reads the result and cannot change it. */
export type ReadonlyLotDisposal = Readonly<Omit<LotDisposal, 'slices'>> & {
  readonly slices: readonly Readonly<DisposalSlice>[];
};

export interface LotResult {
  method: CostBasisMethod;
  disposals: LotDisposal[];
  open: OpenLot[];
  /** Sats consumed by bitcoin fees, with their cost where known. */
  fees: { eventId: string; sats: number; cost?: number }[];
}

const DAY_MS = 86_400_000;

const timeOf = (at: string) => Date.parse(at.length === 10 ? `${at}T00:00:00Z` : at);

const berlin = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Date-only records already represent the user's civil day. */
export const germanDate = (at: string) => (at.length === 10 ? at : berlin.format(timeOf(at)));

function holdingDays(from: string, to: string): number {
  return (Date.parse(germanDate(to)) - Date.parse(germanDate(from))) / DAY_MS;
}

/** The first anniversary of an acquisition's German day, in UTC milliseconds; the 29th of
 * February falls on the 28th. */
function firstAnniversary(acquiredAt: string): number {
  const [year, month, day] = germanDate(acquiredAt).split('-').map(Number);
  const lastDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate();
  return Date.UTC(year + 1, month - 1, Math.min(day, lastDay));
}

export function heldOverOneYear(acquiredAt: string, soldAt: string): boolean {
  return Date.parse(germanDate(soldAt)) > firstAnniversary(acquiredAt);
}

/** The first German day (`YYYY-MM-DD`) on which a sale counts as held over one year: the day
 * after the first anniversary (`heldOverOneYear`). */
export function taxFreeFrom(acquiredAt: string): string {
  const iso = new Date(firstAnniversary(acquiredAt) + DAY_MS).toISOString();
  // An expanded year (`+010000-…`) keeps all its digits.
  return iso.slice(0, iso.indexOf('T'));
}

const roundFiat = (value: number | undefined) =>
  value === undefined ? undefined : Math.round(value * 100) / 100;

interface Lot {
  originId?: string;
  /** Earliest observed ownership, used only to order lots without an acquisition date. */
  observedAt?: string;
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
  const key = (lot: Lot) => {
    const at = lot.acquiredAt ?? lot.observedAt;
    return at ? timeOf(at) : Number.POSITIVE_INFINITY;
  };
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
          const cost = head.cost === undefined ? undefined : roundFiat(head.cost * share);
          taken.push({ ...head, sats: left, cost });
          head.sats -= left;
          if (head.cost !== undefined) head.cost = roundFiat(head.cost - cost!);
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
  const consumeFee = (event: LotEvent, name: string, sats: number) => {
    if (!sats) return;
    const taken = pool(name).take(sats);
    fees.push({
      eventId: event.id,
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
          {
            lotId: event.id,
            observedAt: event.at,
            acquiredAt: event.at,
            sats: event.sats,
            cost: event.cost,
          },
        ]);
        break;
      case 'transfer': {
        const moved = event.from
          ? pool(event.from).take(event.sats)
          : [{ sats: event.sats, originId: event.id }];
        if (event.from) consumeFee(event, event.from, event.feeSats ?? 0);
        else if (event.feeSats) fees.push({ eventId: event.id, sats: event.feeSats });
        if (event.to)
          pool(event.to).put(
            moved.map((lot) => ({ ...lot, observedAt: lot.observedAt ?? event.at })),
          );
        break;
      }
      case 'fee':
        consumeFee(event, event.pool, event.sats);
        break;
      case 'dispose': {
        const taken = pool(event.pool).take(event.sats);
        consumeFee(event, event.pool, event.feeSats ?? 0);
        const slices: DisposalSlice[] = taken.map((lot) => {
          const days =
            method === 'fifo' && lot.acquiredAt ? holdingDays(lot.acquiredAt, event.at) : undefined;
          return {
            ...(lot.lotId ? { lotId: lot.lotId } : {}),
            ...(lot.originId && { originId: lot.originId }),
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
