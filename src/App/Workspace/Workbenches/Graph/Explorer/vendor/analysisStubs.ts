// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
//
// Upstream's explorer calls into a privacy analysis engine (CoinJoin and entity detection, change
// detection, Boltzmann linkability, a scoring heat map). Every remaining call site goes through
// the one interface below:
//   - CoinJoins are detected by the shared Core detector (re-vendored from upstream's
//     heuristics/coinjoin.ts), so the engine and the explorer agree; no transaction is attributed
//     to an entity;
//   - change is never inferred; auto-trace stops at a CoinJoin, follows a transaction with a
//     single spendable output and otherwise stops as ambiguous;
//   - the heat map is a no-op (always empty).
import {
  COINJOIN_KIND_NAMES,
  detectCoinJoin,
  mayBeCoinJoin,
  type CoinJoinKind,
  type CoinJoinScriptType,
} from '../../../../../../Core/ChainData/coinJoin';
import { getAddressedOutputs } from './lib/analysis/heuristics/tx-utils';
import type { MempoolTransaction } from './lib/api/types';
import type { ScoringResult } from './lib/types';

export type EntityCategory =
  'exchange' | 'darknet' | 'scam' | 'gambling' | 'payment' | 'mining' | 'mixer' | 'p2p';

export interface EntityMatch {
  address: string;
  entityName: string;
  category: EntityCategory;
  ofac: boolean;
  confidence: 'high' | 'medium';
}

export interface TxClassification {
  isCoinJoin: boolean;
  coinJoinType?: string;
  entity: EntityMatch | null;
}

/** Result of identifying the output auto-trace should follow. */
export interface ChangeOutputResult {
  /** The vout index to follow, or null when ambiguous or terminal. */
  changeOutputIndex: number | null;
  reason:
    | 'change-detected'
    | 'same-address-io'
    | 'self-send'
    | 'single-spendable'
    | 'ambiguous'
    | 'coinjoin'
    | 'entity'
    | 'no-spendable'
    | 'unspent';
  confidence: 'deterministic' | 'high' | 'medium' | 'low' | 'none';
}

export type ChangeConfidence = 'high' | 'medium' | 'low';

export interface ExplorerAnalysis {
  /** CoinJoin and entity classification for node colouring, filters and badges. */
  classifyTx(tx: MempoolTransaction): TxClassification;
  isCoinJoinTx(tx: MempoolTransaction): boolean;
  /** Which output auto-trace follows next. */
  identifyChangeOutput(tx: MempoolTransaction): ChangeOutputResult;
  /** A change-output hypothesis, used to score connection paths. */
  changeHint(tx: MempoolTransaction): { index: number; confidence: ChangeConfidence } | null;
}

const NOT_CLASSIFIED: TxClassification = { isCoinJoin: false, entity: null };

function scriptType(type: string | undefined): CoinJoinScriptType | undefined {
  if (type === undefined) return undefined;
  return type === 'v0_p2wpkh'
    ? 'p2wpkh'
    : type === 'v1_p2tr'
      ? 'p2tr'
      : type === 'op_return'
        ? 'op_return'
        : 'other';
}

const detected = new WeakMap<MempoolTransaction, CoinJoinKind | null>();

/** The CoinJoin kind of an explorer transaction, cached per transaction object. */
export function coinJoinKindOf(tx: MempoolTransaction): CoinJoinKind | undefined {
  let kind = detected.get(tx);
  if (kind === undefined) {
    kind = mayBeCoinJoin(
      tx.vin.length,
      tx.vout.map((o) => o.value),
    )
      ? (detectCoinJoin({
          locktime: tx.locktime,
          vin: tx.vin.map((v) => ({
            coinbase: v.is_coinbase,
            sequence: v.sequence,
            prevout: v.prevout
              ? {
                  valueSats: v.prevout.value,
                  address: v.prevout.scriptpubkey_address || v.prevout.scriptpubkey || undefined,
                  scriptType: scriptType(v.prevout.scriptpubkey_type),
                }
              : undefined,
          })),
          vout: tx.vout.map((o) => ({
            valueSats: o.value,
            address: o.scriptpubkey_address || o.scriptpubkey || undefined,
            script: o.scriptpubkey || undefined,
            scriptType: scriptType(o.scriptpubkey_type),
          })),
        }) ?? null)
      : null;
    detected.set(tx, kind);
  }
  return kind ?? undefined;
}

export const analysis: ExplorerAnalysis = {
  classifyTx(tx) {
    const kind = coinJoinKindOf(tx);
    return kind
      ? { isCoinJoin: true, coinJoinType: COINJOIN_KIND_NAMES[kind], entity: null }
      : NOT_CLASSIFIED;
  },
  isCoinJoinTx: (tx) => coinJoinKindOf(tx) !== undefined,
  identifyChangeOutput(tx) {
    if (coinJoinKindOf(tx))
      return { changeOutputIndex: null, reason: 'coinjoin', confidence: 'none' };
    const spendable = getAddressedOutputs(tx.vout).map((o) => tx.vout.indexOf(o));
    if (spendable.length === 0)
      return { changeOutputIndex: null, reason: 'no-spendable', confidence: 'none' };
    if (spendable.length === 1)
      return { changeOutputIndex: spendable[0]!, reason: 'single-spendable', confidence: 'high' };
    return { changeOutputIndex: null, reason: 'ambiguous', confidence: 'none' };
  },
  changeHint: () => null,
};

/** The heat map never has entries. */
export const EMPTY_HEAT_MAP: ReadonlyMap<string, ScoringResult> = new Map();
