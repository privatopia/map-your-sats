import { z } from 'zod';
import type { Network } from '../../Bitcoin';
import type { Transaction } from '../../ChainData/transaction';
import {
  transactionSchema,
  validateTransactionAddresses,
} from '../../ChainData/transactionValidation';

/**
 * What the deep search for possible own wallets keeps in the encrypted workspace, apart from
 * `chainData`: transactions it fetched from the node that cannot change any more, the ones on
 * paths it found, a summary of the last run and, after Pause, a compact checkpoint to resume
 * from. None of it is workspace evidence: the transactions are read-only context for
 * `findPossibleOwnWallets` until confirming a suggestion admits its path into `chainData`.
 */

/** Transactions kept between runs, oldest use evicted first. */
export const MAX_DEEP_SEARCH_TRANSACTIONS = 5_000;
/** Inputs plus outputs of the kept transactions, checked cheaply on every edit. */
export const MAX_DEEP_SEARCH_IO_RECORDS = 150_000;
/** Serialized size of the kept transactions; older entries are evicted to stay below it. */
export const MAX_DEEP_SEARCH_TRANSACTION_BYTES = 4 * 1024 * 1024;
/** Transactions known to end a path, kept so a re-run need not fetch them again. */
export const MAX_DEEP_SEARCH_STOPS = 5_000;
/** Each list in a checkpoint. A larger search is restarted instead of resumed. */
export const MAX_DEEP_SEARCH_CHECKPOINT_IDS = 5_000;
/** Serialized size of a checkpoint. A larger search is restarted instead of resumed. */
export const MAX_DEEP_SEARCH_CHECKPOINT_BYTES = 512 * 1024;
/** A transaction with this many confirmations is treated as immutable and may be cached. */
export const IMMUTABLE_CONFIRMATIONS = 6;

/** Most intermediate addresses on a path that passes a deep search transaction. */
export const MAX_CONTEXT_HOPS = 6;

export const DEEP_SEARCH_DEPTH = Object.freeze({ min: 1, max: 4, default: 3 });
export const DEEP_SEARCH_BUDGET = Object.freeze({ min: 100, max: 10_000, default: 3_000 });

export type DeepSearchStopReason = 'coinbase' | 'large' | 'coinjoin';

export interface DeepSearchCounters {
  /** Transactions requested from the node, including failed requests. */
  fetched: number;
  /** Transactions looked at, including loaded and cached ones. */
  examined: number;
  /** Transactions the node could not supply. */
  failed: number;
  coinjoin: number;
  large: number;
  coinbase: number;
  /** Parents left out because a depth reached its fan-out cap. */
  fanOut: number;
}

export interface DeepSearchOptions {
  /** Levels of parent transactions to fetch, 1 to 4. */
  depth: number;
  /** Most transactions fetched from the node in one run. */
  budget: number;
  /** Also take one hop forward from wallet payments when the node has a spender index. */
  forward: boolean;
}

export interface DeepSearchCheckpoint {
  version: 1;
  savedAt: string;
  /** Wallets and confirmed unknown wallets the search ran for; a change restarts it. */
  fingerprint: string;
  options: DeepSearchOptions;
  phase: 'backward' | 'forward';
  /** Depth of `pending`. */
  level: number;
  pending: string[];
  next: string[];
  visited: string[];
  /** Parent txid to the txids that led to it. */
  links: Record<string, string[]>;
  endpoints: string[];
  counters: DeepSearchCounters;
}

export interface DeepSearchRunSummary {
  finishedAt: string;
  /** `budget`: the search stopped at its transaction budget before covering every level. */
  outcome: 'complete' | 'budget' | 'failed';
  options: DeepSearchOptions;
  /** Whether the forward hop ran, was not available on this node, or was not asked for. */
  forward: 'done' | 'unavailable' | 'off';
  counters: DeepSearchCounters;
  /** Wallet transactions reached through at least one transaction that is not loaded. */
  candidates: number;
  /** Suggestions found by the deep search when the run ended. */
  found: number;
  maxContextHops: number;
}

export interface DeepSearchRecords {
  version: 1;
  /** Immutable fetched transactions and the transactions on found paths, oldest use first. */
  transactions: Record<string, Transaction>;
  /** Transactions on paths the last run found; each is kept in `transactions`. */
  pathTransactionIds: string[];
  stops?: Record<string, DeepSearchStopReason>;
  lastRun?: DeepSearchRunSummary;
  checkpoint?: DeepSearchCheckpoint;
}

const txid = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.number().int().min(0).max(1_000_000);
const timestamp = z.iso.datetime({ offset: true });
const ids = z.array(txid).max(MAX_DEEP_SEARCH_CHECKPOINT_IDS);
const countersSchema = z.object({
  fetched: count,
  examined: count,
  failed: count,
  coinjoin: count,
  large: count,
  coinbase: count,
  fanOut: count,
});
const optionsSchema = z.object({
  depth: z.number().int().min(DEEP_SEARCH_DEPTH.min).max(DEEP_SEARCH_DEPTH.max),
  budget: z.number().int().min(DEEP_SEARCH_BUDGET.min).max(DEEP_SEARCH_BUDGET.max),
  forward: z.boolean(),
});
const checkpointSchema = z.object({
  version: z.literal(1),
  savedAt: timestamp,
  fingerprint: z.string().min(1).max(64),
  options: optionsSchema,
  phase: z.enum(['backward', 'forward']),
  level: z.number().int().min(1).max(DEEP_SEARCH_DEPTH.max),
  pending: ids,
  next: ids,
  visited: ids,
  links: z
    .record(txid, z.array(txid).max(MAX_DEEP_SEARCH_CHECKPOINT_IDS))
    .refine(
      (value) => Object.keys(value).length <= MAX_DEEP_SEARCH_CHECKPOINT_IDS,
      'Too many deep search links.',
    ),
  endpoints: ids,
  counters: countersSchema,
});

export const deepSearchRecordsSchema: z.ZodType<DeepSearchRecords> = z.object({
  version: z.literal(1),
  transactions: z.record(txid, transactionSchema),
  pathTransactionIds: z.array(txid).max(MAX_DEEP_SEARCH_TRANSACTIONS),
  stops: z.record(txid, z.enum(['coinbase', 'large', 'coinjoin'])).optional(),
  lastRun: z
    .object({
      finishedAt: timestamp,
      outcome: z.enum(['complete', 'budget', 'failed']),
      options: optionsSchema,
      forward: z.enum(['done', 'unavailable', 'off']),
      counters: countersSchema,
      candidates: count,
      found: count,
      maxContextHops: z.number().int().min(0).max(MAX_CONTEXT_HOPS),
    })
    .optional(),
  checkpoint: checkpointSchema.optional(),
});

export class DeepSearchBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeepSearchBudgetError';
  }
}

/** Cheap structural limits, run before schema parsing and on every edit. */
export function assertDeepSearchBudget(records: unknown) {
  if (!records || typeof records !== 'object' || Array.isArray(records)) return;
  const { transactions, stops } = records as { transactions?: unknown; stops?: unknown };
  if (transactions && typeof transactions === 'object' && !Array.isArray(transactions)) {
    const values = Object.values(transactions);
    if (values.length > MAX_DEEP_SEARCH_TRANSACTIONS)
      throw new DeepSearchBudgetError(
        `Deep search keeps at most ${MAX_DEEP_SEARCH_TRANSACTIONS.toLocaleString('en-US')} transactions.`,
      );
    let records = 0;
    for (const item of values) {
      if (!item || typeof item !== 'object') continue;
      const tx = item as { vin?: unknown; vout?: unknown };
      records +=
        (Array.isArray(tx.vin) ? tx.vin.length : 0) + (Array.isArray(tx.vout) ? tx.vout.length : 0);
      if (records > MAX_DEEP_SEARCH_IO_RECORDS)
        throw new DeepSearchBudgetError('Deep search transactions exceed their record limit.');
    }
  }
  if (
    stops &&
    typeof stops === 'object' &&
    !Array.isArray(stops) &&
    Object.keys(stops).length > MAX_DEEP_SEARCH_STOPS
  )
    throw new DeepSearchBudgetError('Deep search keeps too many stop records.');
}

/** Network and reference checks after the schema. */
export function validateDeepSearchRecords(
  records: DeepSearchRecords,
  network: Network,
): DeepSearchRecords {
  for (const [id, transaction] of Object.entries(records.transactions)) {
    if (transaction.txid !== id) throw new Error('Deep search has invalid transaction records.');
    validateTransactionAddresses(transaction, network);
  }
  if (new Set(records.pathTransactionIds).size !== records.pathTransactionIds.length)
    throw new Error('Deep search lists a path transaction twice.');
  if (records.pathTransactionIds.some((id) => !records.transactions[id]))
    throw new Error('Deep search path transactions must be kept.');
  return records;
}

/** A confirmed transaction deep enough that it will not change. */
export function isImmutableTransaction(transaction: Transaction): boolean {
  return (
    transaction.status?.kind === 'confirmed' &&
    (transaction.status.confirmations ?? 0) >= IMMUTABLE_CONFIRMATIONS
  );
}

/** Context for `findPossibleOwnWallets` from the kept paths of the last run. */
export function deepSearchContext(
  records: Pick<DeepSearchRecords, 'transactions' | 'pathTransactionIds' | 'lastRun'> | undefined,
): { context?: Record<string, Transaction>; maxContextHops?: number } {
  if (!records?.pathTransactionIds.length) return {};
  const context: Record<string, Transaction> = {};
  for (const id of records.pathTransactionIds) {
    const transaction = records.transactions[id];
    if (transaction) context[id] = transaction;
  }
  return { context, maxContextHops: records.lastRun?.maxContextHops };
}

const transactionBytes = (transaction: Transaction) => JSON.stringify(transaction).length + 70;

/**
 * Records after a run. Transactions used by this run move to the newest end; path
 * transactions are always kept; older entries are evicted to stay within the limits.
 */
export function mergeDeepSearchRecords(
  previous: DeepSearchRecords | undefined,
  update: {
    /** Transactions this run used, immutable ones and path ones. */
    transactions: readonly Transaction[];
    pathTransactionIds?: readonly string[];
    stops?: Readonly<Record<string, DeepSearchStopReason>>;
    lastRun?: DeepSearchRunSummary;
    checkpoint?: DeepSearchCheckpoint;
  },
): DeepSearchRecords {
  const paths = new Set(update.pathTransactionIds ?? previous?.pathTransactionIds ?? []);
  const entries = new Map<string, Transaction>();
  for (const [id, transaction] of Object.entries(previous?.transactions ?? {}))
    if (!paths.has(id)) entries.set(id, transaction);
  for (const transaction of update.transactions) {
    if (paths.has(transaction.txid)) continue;
    entries.delete(transaction.txid);
    if (isImmutableTransaction(transaction)) entries.set(transaction.txid, transaction);
  }
  // Path transactions last, so eviction reaches them only if nothing else is left.
  const byId = new Map(update.transactions.map((transaction) => [transaction.txid, transaction]));
  const kept: Transaction[] = [];
  for (const id of paths) {
    const transaction = byId.get(id) ?? previous?.transactions[id];
    if (transaction) kept.push(transaction);
  }
  const ordered = [...entries.values(), ...kept];
  let bytes = 0;
  let io = 0;
  let start = ordered.length;
  // Walk from the newest end so the most recent use survives.
  while (start > 0) {
    const transaction = ordered[start - 1];
    const size = transactionBytes(transaction);
    const records = transaction.vin.length + transaction.vout.length;
    if (
      ordered.length - start + 1 > MAX_DEEP_SEARCH_TRANSACTIONS ||
      bytes + size > MAX_DEEP_SEARCH_TRANSACTION_BYTES ||
      io + records > MAX_DEEP_SEARCH_IO_RECORDS
    )
      break;
    bytes += size;
    io += records;
    start--;
  }
  const transactions: Record<string, Transaction> = {};
  for (const transaction of ordered.slice(start)) transactions[transaction.txid] = transaction;
  const stops = { ...previous?.stops, ...update.stops };
  const stopIds = Object.keys(stops);
  for (const id of stopIds.slice(0, Math.max(0, stopIds.length - MAX_DEEP_SEARCH_STOPS)))
    delete stops[id];
  const lastRun = update.lastRun ?? previous?.lastRun;
  return {
    version: 1,
    transactions,
    pathTransactionIds: [...paths].filter((id) => transactions[id]),
    ...(stopIds.length && { stops }),
    ...(lastRun && { lastRun }),
    ...(update.checkpoint && { checkpoint: update.checkpoint }),
  };
}

/** Records without a checkpoint, or undefined when nothing else is kept either. */
export function withoutDeepSearchCheckpoint(
  records: DeepSearchRecords | undefined,
): DeepSearchRecords | undefined {
  if (!records?.checkpoint) return records;
  const { checkpoint: _checkpoint, ...rest } = records;
  return rest;
}

/** Bytes of a checkpoint as it would be saved. */
export function checkpointBytes(checkpoint: DeepSearchCheckpoint): number {
  return JSON.stringify(checkpoint).length;
}
