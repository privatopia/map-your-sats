// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
//
// Structural CoinJoin detection: upstream's `isCoinJoinTx` from lib/analysis/heuristics/coinjoin.ts
// with the detectors it calls (coinjoin-detectors.ts, wabisabi.ts, the tx0 check from
// coinjoin-premix.ts) and the pure helpers from tx-utils.ts. Findings, scores, Stonewall and the
// single-entity hints are left out. A detection is a heuristic hypothesis about the
// transaction's shape, never proof that several people took part.
import { isOpReturn, outputScriptAddress, outputScriptType, sats, type Network } from '../Bitcoin';
import type { TxInput, TxOutput, TxOutputDetails } from '../Bitcoin';
import type { Transaction } from './transaction';

export type CoinJoinKind = 'whirlpool' | 'wasabi1' | 'wabisabi' | 'joinmarket' | 'generic';

/** Short display names, as upstream labels its CoinJoin badge. */
export const COINJOIN_KIND_NAMES: Readonly<Record<CoinJoinKind, string>> = Object.freeze({
  whirlpool: 'Whirlpool',
  wasabi1: 'Wasabi 1.x',
  wabisabi: 'WabiSabi',
  joinmarket: 'JoinMarket',
  generic: 'CoinJoin',
});

/** Script types the detectors distinguish; anything else is `other`. */
export type CoinJoinScriptType = 'p2wpkh' | 'p2tr' | 'op_return' | 'other';

export interface CoinJoinPrevout {
  valueSats: number;
  /** Address or another stable script identity; compared for equality only. */
  address?: string;
  scriptType?: CoinJoinScriptType;
}

export interface CoinJoinInput {
  coinbase?: boolean;
  sequence?: number;
  /** Undefined when the previous output is not known. */
  prevout?: CoinJoinPrevout;
}

export interface CoinJoinOutput {
  valueSats: number;
  address?: string;
  /** Raw script hex, used to find outputs that pay the same script. */
  script?: string;
  scriptType?: CoinJoinScriptType;
}

/** The transaction shape the detectors read, with integer satoshi values. */
export interface CoinJoinCandidate {
  locktime?: number;
  vin: readonly CoinJoinInput[];
  vout: readonly CoinJoinOutput[];
}

// tx-utils.ts

const isOpReturnOutput = (o: CoinJoinOutput) =>
  o.scriptType === 'op_return' || (o.script !== undefined && o.script.startsWith('6a'));

function inputAddressSet(vin: readonly CoinJoinInput[]): Set<string> {
  const addresses = new Set<string>();
  for (const v of vin) if (v.prevout?.address) addresses.add(v.prevout.address);
  return addresses;
}

const getSpendableOutputs = (vout: readonly CoinJoinOutput[]) =>
  vout.filter((o) => !isOpReturnOutput(o));

const getValuedOutputs = (vout: readonly CoinJoinOutput[]) =>
  vout.filter((o) => !isOpReturnOutput(o) && o.valueSats > 0);

function countOutputValues(outputs: readonly { valueSats: number }[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const o of outputs) counts.set(o.valueSats, (counts.get(o.valueSats) ?? 0) + 1);
  return counts;
}

// constants.ts: Whirlpool pool denominations (Samourai era and Ashigaru era).

const WHIRLPOOL_DENOMS: readonly number[] = [
  100_000, 1_000_000, 5_000_000, 50_000_000, 2_500_000, 25_000_000,
];

// coinjoin-detectors.ts

/** Minimum denomination for CoinJoin equal outputs (below this, likely noise/dust). */
const MIN_COINJOIN_DENOM = 10_000;

/** Fixed Wasabi 1.0 coordinator fee addresses used until early 2020. */
const WASABI1_COORDINATOR_ADDRESSES = new Set([
  'bc1qs604c7jv6amk4cxqlnvuxv26hv3e48cds4m0ew',
  'bc1qa24tsgchvuxsaccp8vrnkfd85hrcpafg20kmjw',
]);

/**
 * Wasabi 1.x (ZeroLink): one base denomination (~0.1 BTC) shared by many outputs, plus mixing
 * levels for larger inputs: level 1 is just under 2x the base, each further level exactly
 * doubles the last. Rounds paying a fixed coordinator address match directly.
 */
function detectWasabi1(spendable: readonly CoinJoinOutput[]): boolean {
  const counts = countOutputValues(spendable);
  let denomination = 0;
  let equalCount = 0;
  for (const [value, count] of counts)
    if (count > equalCount && value >= MIN_COINJOIN_DENOM) {
      denomination = value;
      equalCount = count;
    }
  if (equalCount < 10) return false;
  let levels = 1;
  let level = [...counts.keys()].find(
    (v) => (counts.get(v) ?? 0) >= 2 && v >= denomination * 1.99 && v < denomination * 2,
  );
  while (level !== undefined) {
    levels++;
    level = (counts.get(level * 2) ?? 0) >= 2 ? level * 2 : undefined;
  }
  const paysCoordinator = spendable.some(
    (o) => o.address !== undefined && WASABI1_COORDINATOR_ADDRESSES.has(o.address),
  );
  return levels >= 2 || paysCoordinator;
}

/**
 * Whirlpool: 5, 8 or 9 equal outputs at a pool denomination; at most one other output (an
 * OP_RETURN marker). Coordinator fees are paid in the separate tx0.
 */
function detectWhirlpool(values: readonly number[]): boolean {
  if (values.length < 5 || values.length > 10) return false;
  for (const denomination of WHIRLPOOL_DENOMS) {
    const matchCount = values.filter((v) => v === denomination).length;
    if (
      (matchCount === 5 || matchCount === 8 || matchCount === 9) &&
      values.length - matchCount <= 1
    )
      return true;
  }
  return false;
}

/** The most common value with 5+ occurrences (3-4 equal outputs are ordinary batches). */
function detectEqualOutputs(
  values: readonly number[],
): { count: number; denomination: number; total: number } | null {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let bestValue = 0;
  let bestCount = 0;
  for (const [value, count] of counts)
    if (count > bestCount && count >= 5) {
      bestCount = count;
      bestValue = value;
    }
  if (bestCount < 5) return null;
  return { count: bestCount, denomination: bestValue, total: values.length };
}

/**
 * JoinMarket participant arithmetic: n equal outputs need n input owners (at most the distinct
 * input addresses) and leave at most 2n outputs.
 */
function fitsJoinMarketParticipants(
  distinctInputAddresses: number,
  equalCount: number,
  outputCount: number,
): boolean {
  return equalCount <= distinctInputAddresses && outputCount <= 2 * equalCount;
}

/**
 * Small JoinMarket rounds: 2-10 inputs from 2+ addresses, 3-8 spendable outputs, 2-4 equal
 * outputs at a non-Whirlpool denomination above dust, paid to distinct addresses, plus change.
 */
function detectJoinMarket(vin: readonly CoinJoinInput[], spendable: readonly CoinJoinOutput[]) {
  if (vin.length < 2 || vin.length > 10) return false;
  if (spendable.length < 3 || spendable.length > 8) return false;
  const inputAddresses = inputAddressSet(vin);
  if (inputAddresses.size < 2) return false;
  const counts = countOutputValues(spendable);
  let bestValue = 0;
  let bestCount = 0;
  for (const [value, count] of counts)
    if (count >= 2 && count <= 4 && count > bestCount) {
      if (WHIRLPOOL_DENOMS.includes(value)) continue;
      bestCount = count;
      bestValue = value;
    }
  if (bestCount < 2 || bestCount === spendable.length || bestValue < MIN_COINJOIN_DENOM)
    return false;
  const equalAddresses = new Set<string>();
  for (const o of spendable)
    if (o.valueSats === bestValue && o.address) equalAddresses.add(o.address);
  if (equalAddresses.size < bestCount) return false;
  return fitsJoinMarketParticipants(inputAddresses.size, bestCount, spendable.length);
}

// wabisabi.ts

/** Lowest standard denomination considered (coordinators may lower the 5,000 sat default). */
const MIN_DENOMINATION = 1_000;
/** Default MaxRegistrableAmount (43,000 BTC). */
const MAX_DENOMINATION = 43_000 * 100_000_000;

function buildDenominations(): { all: Set<number>; decimal: Set<number> } {
  const all = new Set<number>();
  const decimal = new Set<number>();
  const series = (base: number, times: number, into: Set<number>[]) => {
    for (let p = 1; p * times <= MAX_DENOMINATION; p *= base)
      if (p * times >= MIN_DENOMINATION) for (const s of into) s.add(p * times);
  };
  series(2, 1, [all]);
  series(3, 1, [all]);
  series(3, 2, [all]);
  series(10, 1, [all, decimal]);
  series(10, 2, [all, decimal]);
  series(10, 5, [all, decimal]);
  return { all, decimal };
}

const DENOMS = buildDenominations();
const isStandardDenomination = (value: number) => DENOMS.all.has(value);
/** Powers of 2, 3 and 2*3^n: nobody pays such amounts, so they fingerprint the denomination set. */
const isNonDecimalDenomination = (value: number) =>
  DENOMS.all.has(value) && !DENOMS.decimal.has(value);

const WABISABI_TYPES = new Set<CoinJoinScriptType>(['p2wpkh', 'p2tr']);
const FINAL_SEQUENCE = 0xffffffff;

function isDescending(values: readonly number[]): boolean {
  for (let i = 1; i < values.length; i++) if (values[i - 1] < values[i]) return false;
  return true;
}

/**
 * WabiSabi (Wasabi 2.x) round: every input a known P2WPKH or P2TR prevout, final nSequence and
 * zero nLockTime, inputs and outputs in descending value order, no two outputs to one script,
 * no OP_RETURN; 5+ inputs and outputs, 60%+ of outputs at exact standard denominations, 2+
 * standard tiers and 2+ outputs at non-decimal denominations.
 */
function isWabiSabi(tx: CoinJoinCandidate): boolean {
  const outs = tx.vout;
  const values = outs.map((o) => o.valueSats);
  const counts = new Map<number, number>();
  for (const v of values) if (isStandardDenomination(v)) counts.set(v, (counts.get(v) ?? 0) + 1);
  let standardOutputs = 0;
  let nonDecimalOutputs = 0;
  for (const [value, count] of counts) {
    standardOutputs += count;
    if (isNonDecimalDenomination(value)) nonDecimalOutputs += count;
  }
  if (tx.vin.length < 5 || outs.length < 5) return false;
  if (tx.vin.some((v) => v.coinbase || !v.prevout)) return false;
  if (tx.vin.some((v) => !WABISABI_TYPES.has(v.prevout?.scriptType ?? 'other'))) return false;
  if (tx.vin.some((v) => v.sequence !== undefined && v.sequence !== FINAL_SEQUENCE)) return false;
  if (tx.locktime !== undefined && tx.locktime !== 0) return false;
  if (outs.some((o) => isOpReturnOutput(o) || o.valueSats <= 0)) return false;
  if (!isDescending(tx.vin.map((v) => v.prevout?.valueSats ?? 0)) || !isDescending(values))
    return false;
  const scripts = outs.flatMap((o) => (o.script ? [o.script] : []));
  if (new Set(scripts).size !== scripts.length) return false;
  if (
    outs.some(
      (o) =>
        isStandardDenomination(o.valueSats) &&
        o.scriptType !== undefined &&
        !WABISABI_TYPES.has(o.scriptType),
    )
  )
    return false;
  if (standardOutputs < outs.length * 0.6) return false;
  return counts.size >= 2 && nonDecimalOutputs >= 2;
}

// coinjoin-premix.ts

/** Premix outputs may carry a miner-fee reserve above the pool denomination. */
const PREMIX_FEE_TOLERANCE = 20_000;

/** A Whirlpool tx0 (premix): its equal outputs have not been mixed yet. */
function isTx0(tx: CoinJoinCandidate): boolean {
  if (tx.vin.length < 1 || tx.vin.length > 3) return false;
  if (tx.vin.some((v) => v.coinbase)) return false;
  const spendable = getValuedOutputs(tx.vout);
  if (spendable.length < 3) return false;
  const hasOpReturn = tx.vout.some(isOpReturnOutput);
  const valueCounts = countOutputValues(spendable);
  for (const denomination of WHIRLPOOL_DENOMS) {
    let premixValue = 0;
    for (const [value, count] of valueCounts) {
      if (count < 2) continue;
      const inRange =
        value === denomination ||
        (hasOpReturn && value > denomination && value <= denomination + PREMIX_FEE_TOLERANCE);
      if (inRange && count > (valueCounts.get(premixValue) ?? 0)) premixValue = value;
    }
    if (premixValue === 0) continue;
    const others = spendable.filter((o) => o.valueSats !== premixValue);
    if (others.length < 1 || others.length > 2) continue;
    const fee = others.reduce((smallest, o) => (o.valueSats < smallest.valueSats ? o : smallest));
    if (fee.valueSats < denomination * 0.5 && fee.valueSats > 0) return true;
  }
  return false;
}

// coinjoin.ts

/**
 * Outputs that can belong to an anonymity set (not paying back to an input address), and
 * whether every input comes from one address (then no equal-output round can be multi-party).
 */
function coinJoinCandidates(tx: CoinJoinCandidate) {
  const inputAddresses = inputAddressSet(tx.vin);
  return {
    outputs: getSpendableOutputs(tx.vout).filter(
      (o) => !o.address || !inputAddresses.has(o.address),
    ),
    singleOwner: inputAddresses.size === 1 && tx.vin.every((v) => v.prevout?.address),
  };
}

/** 5+ equal outputs: JoinMarket when one denomination dominates and the counts fit its
 * participant arithmetic, generic for several tiers or all outputs equal, otherwise none. */
function classifyEqualOutputs(
  vin: readonly CoinJoinInput[],
  outputs: readonly CoinJoinOutput[],
  { count, denomination, total }: { count: number; denomination: number; total: number },
): 'joinmarket' | 'generic' | null {
  const denomTiers = [...countOutputValues(outputs).entries()].filter(([, c]) => c >= 2);
  const nonDenomTiers = denomTiers.filter(([v]) => v !== denomination);
  const hasLargeSecondaryTier = nonDenomTiers.some(([, c]) => c >= 3);
  const isDominantSingleDenom =
    !hasLargeSecondaryTier &&
    (denomTiers.length === 1 ||
      (denomTiers.length >= 2 && count >= 2 * nonDenomTiers.reduce((sum, [, c]) => sum + c, 0)));
  if (!isDominantSingleDenom || count >= total) return 'generic';
  return fitsJoinMarketParticipants(inputAddressSet(vin).size, count, total) ? 'joinmarket' : null;
}

/**
 * Cheap pre-check: every detector needs 2+ inputs and outputs and either a repeated output
 * value or a WabiSabi-sized round.
 */
export function mayBeCoinJoin(inputCount: number, outputValues: readonly number[]): boolean {
  if (inputCount < 2 || outputValues.length < 2) return false;
  if (inputCount >= 5 && outputValues.length >= 5) return true;
  return new Set(outputValues).size < outputValues.length;
}

/**
 * The CoinJoin implementation a transaction's structure matches, or undefined. Same detectors
 * and order as upstream `isCoinJoinTx`, without Stonewall: a Stonewall is usually built by one
 * wallet, and its two-equal-outputs shape is too common to stop a trace at.
 */
export function detectCoinJoin(tx: CoinJoinCandidate): CoinJoinKind | undefined {
  if (tx.vin.length < 2 || tx.vout.length < 2) return undefined;
  if (isTx0(tx)) return undefined;
  if (detectWhirlpool(getSpendableOutputs(tx.vout).map((o) => o.valueSats))) return 'whirlpool';
  const { outputs: spendable, singleOwner } = coinJoinCandidates(tx);
  if (!singleOwner && detectWasabi1(spendable)) return 'wasabi1';
  if (!singleOwner && isWabiSabi(tx)) return 'wabisabi';
  const equalOutput = singleOwner ? null : detectEqualOutputs(spendable.map((o) => o.valueSats));
  if (equalOutput) {
    const kind = classifyEqualOutputs(tx.vin, spendable, equalOutput);
    if (kind) return kind;
  }
  if (detectJoinMarket(tx.vin, spendable)) return 'joinmarket';
  return undefined;
}

// Map Your Sats transaction model.

function scriptTypeOf(output: TxOutputDetails): CoinJoinScriptType {
  if (isOpReturn(output.scriptPubKey.hex)) return 'op_return';
  const type = outputScriptType({ n: 0, ...output });
  return type === 'witness_v0_keyhash'
    ? 'p2wpkh'
    : type === 'witness_v1_taproot'
      ? 'p2tr'
      : 'other';
}

function satsOf(value: number) {
  return Number.isFinite(value) ? sats(value) : 0;
}

/**
 * Detect a CoinJoin in a loaded transaction. `previousOutput` resolves an input's spent output
 * (the input's attached prevout is used when it returns undefined). Addresses are decoded only
 * for transactions that pass the cheap shape check.
 */
export function detectTransactionCoinJoin(
  transaction: Pick<Transaction, 'vin' | 'vout'>,
  network: Network,
  previousOutput?: (input: TxInput) => TxOutputDetails | undefined,
): CoinJoinKind | undefined {
  if (
    !mayBeCoinJoin(
      transaction.vin.length,
      transaction.vout.map((output) => satsOf(output.value)),
    )
  )
    return undefined;
  const identity = (output: TxOutputDetails) =>
    outputScriptAddress({ n: 0, ...output }, network) ?? output.scriptPubKey.hex?.toLowerCase();
  return detectCoinJoin({
    vin: transaction.vin.map((input) => {
      const prevout = previousOutput?.(input) ?? input.prevout;
      return {
        coinbase: input.coinbase !== undefined,
        sequence: input.sequence,
        prevout: prevout && {
          valueSats: satsOf(prevout.value),
          address: identity(prevout),
          scriptType: scriptTypeOf(prevout),
        },
      };
    }),
    vout: transaction.vout.map((output: TxOutput) => ({
      valueSats: satsOf(output.value),
      address: identity(output),
      script: output.scriptPubKey.hex?.toLowerCase(),
      scriptType: scriptTypeOf(output),
    })),
  });
}
