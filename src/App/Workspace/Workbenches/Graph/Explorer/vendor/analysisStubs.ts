// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
//
// Upstream's explorer calls into a privacy analysis engine (CoinJoin and entity detection, change
// detection, Boltzmann linkability, a scoring heat map). None of it is vendored. Every remaining
// call site goes through the one interface below, whose stub answers conservatively:
//   - no transaction is classified as a CoinJoin or attributed to an entity (no badges);
//   - change is never inferred; auto-trace only follows a transaction with a single spendable
//     output and otherwise stops as ambiguous;
//   - the heat map is a no-op (always empty).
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

export const analysis: ExplorerAnalysis = {
  classifyTx: () => NOT_CLASSIFIED,
  isCoinJoinTx: () => false,
  identifyChangeOutput(tx) {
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
