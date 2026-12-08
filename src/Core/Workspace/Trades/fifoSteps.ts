/**
 * German FIFO step by step: every movement the pooled FIFO processed, in its processing
 * order, with the lot it added or the lots it used, and the pool after it.
 *
 * The steps come from `computePooledFifo` itself through its observer, so they cannot differ
 * from the tax result: the same movements, order, slices, costs and proceeds. The pool after
 * a step is not copied; each step keeps the engine's compact pool shape (how many lots were
 * added, how many are open, and what is left of the oldest), and `poolAfter` expands it on
 * request. Memory stays linear in the number of movements.
 *
 * Pure: amounts are sats and EUR; nothing is read from the workspace beyond the row order.
 */

import { germanFifoYears, type TaxSlice } from './germanFifo';
import type { LedgerRow, PriceAt } from './ledger';
import { fifoInputRows } from './ledgerLots';
import { germanDate, taxFreeFrom } from './lots';
import {
  computePooledFifo,
  type PooledFifoMovement,
  type PooledFifoResult,
  type PooledFifoShape,
} from './pooledFifo';
import type { Workspace } from '../workspace';

/** An acquisition's lot, numbered in processing order. */
export interface FifoLot {
  /** 1 for the first acquisition processed. */
  number: number;
  /** The acquisition's trade ID. */
  lotId: string;
  acquiredAt: string;
  /** German civil day of the acquisition. */
  acquiredDay: string;
  /** First German day a sale of this lot is held over one year. */
  taxFreeFrom: string;
  sats: number;
  /** Total cost in EUR including fees; absent when unknown. */
  cost?: number;
  /** The cost is the market price of the day, not yet confirmed (`result.marketPriced`). */
  marketPriced?: true;
}

/** An open lot in the pool after a step. */
export interface FifoPoolLot extends FifoLot {
  remainingSats: number;
  remainingCost?: number;
  /** Cost per BTC of the lot; absent when its cost is unknown. */
  costPerBtc?: number;
  /** `new`: added in this step; `reduced`: partly used in this step. */
  change?: 'new' | 'reduced';
}

export interface FifoPoolTotals {
  /** Number of open lots. */
  openLots: number;
  sats: number;
  /** Sats whose cost is known, and their remaining cost in EUR. */
  knownSats: number;
  knownCost: number;
  /** Average cost per BTC of the known part, for information; FIFO does not use it. */
  averageCost?: number;
}

export interface FifoPool extends FifoPoolTotals {
  /** Oldest first, the order FIFO uses them. */
  lots: FifoPoolLot[];
}

/** The part of a disposal one lot supplied, as the tax report counts it. */
export interface FifoStepSlice {
  /** Absent for BTC sold beyond the recorded purchases (cost 0 assumed). */
  lot?: FifoLot;
  sats: number;
  cost?: number;
  /** Share of the disposal's proceeds, rounded as in the tax report. */
  proceeds?: number;
  gain?: number;
  heldDays?: number;
  period: TaxSlice['period'];
  assumedZeroCost?: boolean;
  /** The lot has nothing left after this step. */
  usedUp: boolean;
}

export interface FifoStepDisposal {
  proceeds?: number;
  cost?: number;
  gain?: number;
  slices: FifoStepSlice[];
  taxFreeSats: number;
  taxableSats: number;
  /** Sats beyond the recorded purchases, counted with cost 0 within one year. */
  uncoveredSats: number;
  /** The sale's proceeds, or a lot it used, are valued at an unconfirmed market price, so its
   * result is too. A BTC fee follows the trade it belongs to. */
  marketPriced?: true;
}

/** A lot a network fee used. */
export interface FifoStepOutflowSlice {
  lot: FifoLot;
  sats: number;
  cost?: number;
  /** The lot has nothing left after this step. */
  usedUp: boolean;
}

/** BTC that left the pool without a disposal (a withdrawal's network fee): no proceeds, no
 * gain, no holding period. */
export interface FifoStepOutflow {
  /** Cost of the lots used; absent when one of them has an unknown cost. */
  cost?: number;
  slices: FifoStepOutflowSlice[];
  /** Sats for which no lot was left. */
  uncoveredSats: number;
}

export interface FifoStep extends Omit<PooledFifoMovement, 'value'> {
  /** Position in processing order, from 0. */
  index: number;
  /** German civil day and its year. */
  day: string;
  year: number;
  /** Acquisition cost or disposal proceeds in EUR, as the calculation used it. */
  eur?: number;
  /** EUR per BTC of the unrounded value, so a sub-cent amount keeps its rate. */
  eurPerBtc?: number;
  /** The lot an acquisition added. */
  lot?: FifoLot;
  disposal?: FifoStepDisposal;
  /** The lots a network fee used, without a disposal. */
  outflow?: FifoStepOutflow;
}

export interface FifoTrace {
  steps: readonly FifoStep[];
  /** All lots in processing order. */
  lots: readonly FifoLot[];
  /** The calculation the steps come from. */
  result: PooledFifoResult;
  /** The pool after step `index`. */
  poolAfter(index: number): FifoPool;
  /** Pool totals after step `index`, without listing its lots. */
  totalsAfter(index: number): FifoPoolTotals;
}

const cents = (value: number) => Math.round(value * 100);

/** Steps of German FIFO for the ledger, with the rows in the order the tax view uses. */
export function ledgerFifoSteps(
  workspace: Pick<Workspace, 'trades'>,
  rows: readonly LedgerRow[],
  priceAt?: PriceAt,
): FifoTrace {
  return fifoSteps(fifoInputRows(workspace, rows), priceAt);
}

/** Steps of German FIFO over `rows`, which must be in import order as for `computePooledFifo`. */
export function fifoSteps(rows: readonly LedgerRow[], priceAt?: PriceAt): FifoTrace {
  const steps: FifoStep[] = [];
  const shapes: PooledFifoShape[] = [];
  const lots: FifoLot[] = [];
  const lotsById = new Map<string, FifoLot>();
  // Prefix sums over the lots in processing order, for O(1) pool totals. Exact integers: a
  // lifetime of large closed lots must not erase a small open balance.
  const prefixSats = [0n];
  const prefixKnownSats = [0n];
  const prefixKnownCents = [0n];

  const result = computePooledFifo(rows, priceAt, (movement, effect, pool) => {
    const { value: _value, eurPerBtc: _rate, ...rest } = movement;
    const day = germanDate(movement.at);
    const step: FifoStep = {
      ...rest,
      index: steps.length,
      day,
      year: Number(day.slice(0, 4)),
    };
    if ('lot' in effect) {
      const { lot: open } = effect;
      const lot: FifoLot = {
        number: lots.length + 1,
        lotId: open.lotId!,
        acquiredAt: open.acquiredAt!,
        acquiredDay: germanDate(open.acquiredAt!),
        taxFreeFrom: taxFreeFrom(open.acquiredAt!),
        sats: open.sats,
        ...(open.cost !== undefined && { cost: open.cost }),
        ...(movement.eurSource === 'market-price' && { marketPriced: true }),
      };
      lots.push(lot);
      lotsById.set(lot.lotId, lot);
      const known = lot.cost !== undefined;
      prefixSats.push(prefixSats[prefixSats.length - 1] + BigInt(lot.sats));
      prefixKnownSats.push(
        prefixKnownSats[prefixKnownSats.length - 1] + (known ? BigInt(lot.sats) : 0n),
      );
      prefixKnownCents.push(
        prefixKnownCents[prefixKnownCents.length - 1] + (known ? BigInt(cents(lot.cost!)) : 0n),
      );
      step.lot = lot;
      if (lot.cost !== undefined) step.eur = lot.cost;
    } else if ('outflow' in effect) {
      const { outflow } = effect;
      const usedBefore = pool.added - pool.open;
      step.outflow = {
        ...(outflow.cost !== undefined && { cost: outflow.cost }),
        slices: outflow.slices.flatMap((slice) => {
          const lot = slice.lotId === undefined ? undefined : lotsById.get(slice.lotId);
          return lot
            ? [
                {
                  lot,
                  sats: slice.sats,
                  ...(slice.cost !== undefined && { cost: slice.cost }),
                  usedUp: lot.number <= usedBefore,
                },
              ]
            : [];
        }),
        uncoveredSats: outflow.uncoveredSats,
      };
    } else {
      const { disposal } = effect;
      // The tax report's own allocation of proceeds to the slices.
      const taxSlices = germanFifoYears([disposal], [])[0]?.slices ?? [];
      const usedBefore = pool.added - pool.open;
      // Unconfirmed: the sale's own proceeds, or the cost of a lot it used.
      const marketPriced =
        (movement.movement === 'sell' && movement.eurSource === 'market-price') ||
        disposal.slices.some(
          (slice) => slice.lotId !== undefined && lotsById.get(slice.lotId)?.marketPriced,
        );
      step.disposal = {
        ...(disposal.proceeds !== undefined && { proceeds: disposal.proceeds }),
        ...(disposal.cost !== undefined && { cost: disposal.cost }),
        ...(disposal.gain !== undefined && { gain: disposal.gain }),
        taxFreeSats: disposal.taxFreeSats,
        taxableSats: disposal.taxableSats,
        uncoveredSats: disposal.slices.reduce(
          (sum, slice) => sum + (slice.assumedZeroCost ? slice.sats : 0),
          0,
        ),
        ...(marketPriced && { marketPriced: true }),
        slices: disposal.slices.map((slice, i) => {
          const lot = slice.lotId === undefined ? undefined : lotsById.get(slice.lotId);
          const tax = taxSlices[i];
          return {
            ...(lot && { lot }),
            sats: slice.sats,
            ...(tax?.cost !== undefined && { cost: tax.cost }),
            ...(tax?.proceeds !== undefined && { proceeds: tax.proceeds }),
            ...(tax?.gain !== undefined && { gain: tax.gain }),
            ...(slice.holdingDays !== undefined && { heldDays: slice.holdingDays }),
            period: tax?.period ?? 'Unknown',
            ...(slice.assumedZeroCost && { assumedZeroCost: true }),
            usedUp: !!lot && lot.number <= usedBefore,
          };
        }),
      };
      if (disposal.proceeds !== undefined) step.eur = disposal.proceeds;
    }
    // The rate of the unrounded value: a one-sat fee books €0.00 but keeps its market price.
    if (step.eur !== undefined && movement.eurPerBtc !== undefined)
      step.eurPerBtc = movement.eurPerBtc;
    else if (step.eur !== undefined && movement.value !== undefined && step.sats > 0)
      step.eurPerBtc = (movement.value * 1e8) / step.sats;
    steps.push(step);
    shapes.push(pool);
  });

  // A BTC fee is valued at its trade's rate: unconfirmed while the trade's value is.
  const unconfirmed = new Set(result.marketPriced);
  for (const step of steps)
    if (step.disposal && step.feeOf && unconfirmed.has(step.feeOf))
      step.disposal.marketPriced = true;

  const totalsAfter = (index: number): FifoPoolTotals => {
    const shape = shapes[index];
    if (!shape) return { openLots: 0, sats: 0, knownSats: 0, knownCost: 0 };
    const start = shape.added - shape.open;
    let openSats = prefixSats[shape.added] - prefixSats[start];
    let openKnownSats = prefixKnownSats[shape.added] - prefixKnownSats[start];
    let openKnownCents = prefixKnownCents[shape.added] - prefixKnownCents[start];
    const head = shape.head;
    const first = lots[start];
    if (head && first) {
      const used = BigInt(first.sats - head.sats);
      openSats -= used;
      if (first.cost !== undefined) {
        openKnownSats -= used;
        openKnownCents -= BigInt(cents(first.cost) - (head.costCents ?? 0));
      }
    }
    const sats = Number(openSats);
    const knownSats = Number(openKnownSats);
    const knownCents = Number(openKnownCents);
    return {
      openLots: shape.open,
      sats,
      knownSats,
      knownCost: knownCents / 100,
      ...(knownSats > 0 && { averageCost: (knownCents / 100 / knownSats) * 1e8 }),
    };
  };

  const poolAfter = (index: number): FifoPool => {
    const shape = shapes[index];
    const step = steps[index];
    if (!shape || !step) return { lots: [], openLots: 0, sats: 0, knownSats: 0, knownCost: 0 };
    const start = shape.added - shape.open;
    const reduced = new Set(
      [...(step.disposal?.slices ?? []), ...(step.outflow?.slices ?? [])].flatMap(
        (slice) => slice.lot?.number ?? [],
      ),
    );
    const open = lots.slice(start, shape.added).map((lot, k): FifoPoolLot => {
      const head = k === 0 ? shape.head : undefined;
      const remainingSats = head ? head.sats : lot.sats;
      const remainingCents =
        lot.cost === undefined ? undefined : head ? head.costCents : cents(lot.cost);
      const change =
        step.lot?.number === lot.number ? 'new' : reduced.has(lot.number) ? 'reduced' : undefined;
      return {
        ...lot,
        remainingSats,
        ...(remainingCents !== undefined && { remainingCost: remainingCents / 100 }),
        ...(lot.cost !== undefined && lot.sats > 0 && { costPerBtc: (lot.cost * 1e8) / lot.sats }),
        ...(change && { change }),
      };
    });
    return { lots: open, ...totalsAfter(index) };
  };

  return { steps, lots, result, poolAfter, totalsAfter };
}
