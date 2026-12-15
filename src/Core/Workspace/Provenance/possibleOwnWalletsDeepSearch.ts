import { isOpReturn, outputScriptHash, sats, type TxInput, type TxOutput } from '../../Bitcoin';
import type { Transaction } from '../../ChainData/transaction';
import type { SpendingOutpoint } from '../../ChainData/api';
import { detectTransactionCoinJoin } from '../../ChainData/coinJoin';
import { TRANSACTION_BATCH_CONCURRENCY } from '../../ChainData/transactionScheduler';
import { canonicalTransactionId, validOutputIndex } from '../Wallets/walletRelationships';
import { activeTransactions } from './activeTransactions';
import {
  knownWalletScripts,
  POSSIBLE_OWN_WALLET_LIMITS,
  type PossibleOwnWalletWorkspace,
} from './possibleOwnWallets';
import {
  checkpointBytes,
  MAX_CONTEXT_HOPS,
  MAX_DEEP_SEARCH_CHECKPOINT_BYTES,
  MAX_DEEP_SEARCH_CHECKPOINT_IDS,
  isImmutableTransaction,
  type DeepSearchCheckpoint,
  type DeepSearchCounters,
  type DeepSearchOptions,
  type DeepSearchStopReason,
} from './possibleOwnWalletsDeepSearchRecords';
import { bitcoinWalletViews } from '../Wallets/walletKinds';

/**
 * Possible own wallets, Tier 1 and Tier 2: hidden transfers between known wallets through
 * transactions that are not loaded.
 *
 * Backward: for every wallet transaction that received coins with an outside input, the parents
 * of those inputs are fetched through the session read path (Core verbosity 2 carries the
 * previous outputs), level by level up to `depth`. A path is found when an ancestor spends from a
 * known wallet. CoinJoins, coinbase transactions and transactions with more than 20 inputs or
 * 10 outputs end a path, like in Tier 0. A loaded ancestor one level past `depth` is checked for
 * free. The address history size is not checked: that needs an Electrum history request per
 * address, which costs more than the transaction it would save.
 *
 * Forward (optional): when the node has a spender index, outside outputs of wallet payments are
 * looked up one hop forward in batches, and only spending transactions that meet a parent the
 * backward search left unexpanded are downloaded.
 *
 * Nothing here edits the workspace. The result is read-only context for
 * `findPossibleOwnWallets`; the caller decides what to keep.
 */

export interface DeepSearchTransport {
  /** One transaction through the session read path, at background priority. */
  transaction: (txid: string, signal: AbortSignal) => Promise<Transaction>;
  /**
   * Spending transactions of outpoints through the node's spender index. Only spenders for
   * which `wanted` returns true are downloaded. `available` is false when the node has no
   * spender index or the lookup failed.
   */
  spenders?: (
    points: SpendingOutpoint[],
    signal: AbortSignal,
    wanted: (txid: string) => boolean,
  ) => Promise<{ available: boolean; transactions: Transaction[] }>;
}

export interface DeepSearchProgress {
  phase: 'backward' | 'forward' | 'done';
  /** Depth currently searched. */
  level: number;
  counters: DeepSearchCounters;
  /** Wallet transactions reached so far through a transaction that is not loaded. */
  candidates: number;
}

export interface DeepSearchResult {
  outcome: 'complete' | 'budget' | 'failed';
  forward: 'done' | 'unavailable' | 'off';
  /** Transactions on found paths that are not loaded in the workspace. */
  context: Record<string, Transaction>;
  /** Every transaction this run fetched or reused from the cache. */
  used: Transaction[];
  /** Immutable transactions found to end a path. */
  stops: Record<string, DeepSearchStopReason>;
  counters: DeepSearchCounters;
  candidates: number;
  maxContextHops: number;
}

export interface DeepSearchCache {
  transactions?: ReadonlyMap<string, Transaction> | Readonly<Record<string, Transaction>>;
  stops?: Readonly<Record<string, DeepSearchStopReason>>;
}

/** Parents admitted per depth; more are counted as `fanOut` and left out. */
export const DEEP_SEARCH_FAN_OUT = 1_500;
const FORWARD_BATCH = 200;
const MAX_FORWARD_POINTS = 5_000;
/** Consecutive transactions the node cannot supply before the run is ended as failed. */
const MAX_CONSECUTIVE_FAILURES = 25;

const EMPTY_COUNTERS: DeepSearchCounters = Object.freeze({
  fetched: 0,
  examined: 0,
  failed: 0,
  coinjoin: 0,
  large: 0,
  coinbase: 0,
  fanOut: 0,
});

const abortError = () => new DOMException('Deep search cancelled.', 'AbortError');
const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

/** A short stable fingerprint of what counts as your own; a change restarts a checkpoint. */
export function deepSearchFingerprint(
  workspace: Pick<PossibleOwnWalletWorkspace, 'network' | 'wallets' | 'annotations'>,
): string {
  const parts = [
    workspace.network,
    ...bitcoinWalletViews(workspace.wallets).map(
      (wallet) => `${wallet.id}:${wallet.addresses.length}`,
    ),
    ...(workspace.annotations.ownWallets ?? [])
      .filter((decision) => decision.status === 'confirmed')
      .map((decision) => `${decision.id}:${decision.addresses.length}`),
  ].sort();
  // FNV-1a over the joined parts; collisions only cost a restart.
  let hash = 0x811c9dc5;
  for (const char of parts.join('|')) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${parts.length}-${hash.toString(16)}`;
}

type Examined = 'done' | 'budget';

export class PossibleOwnWalletDeepSearch {
  readonly options: DeepSearchOptions;
  readonly fingerprint: string;
  private readonly network: PossibleOwnWalletWorkspace['network'];
  private readonly own: Map<string, string[]>;
  private readonly loaded: Map<string, Transaction>;
  private readonly cache: Map<string, Transaction>;
  private readonly knownStops: Readonly<Record<string, DeepSearchStopReason>>;
  private readonly store = new Map<string, Transaction>();
  private readonly stops: Record<string, DeepSearchStopReason> = {};
  private readonly fanOut: number;
  private phase: DeepSearchProgress['phase'] = 'backward';
  private level = 1;
  private pending: string[] = [];
  private next: string[] = [];
  private readonly visited = new Set<string>();
  private readonly queued = new Set<string>();
  private readonly links = new Map<string, string[]>();
  private readonly endpoints = new Set<string>();
  private readonly viaFetched = new Set<string>();
  private counters: DeepSearchCounters = { ...EMPTY_COUNTERS };
  private candidates = 0;
  private inFlight = 0;
  private budgetReached = false;
  private failedRun = false;
  private consecutiveFailures = 0;
  private forwardState: DeepSearchResult['forward'] = 'off';

  private constructor(
    workspace: PossibleOwnWalletWorkspace,
    options: DeepSearchOptions,
    cache: DeepSearchCache,
    fanOut: number,
  ) {
    this.options = options;
    this.network = workspace.network;
    this.own = knownWalletScripts(workspace);
    this.fingerprint = deepSearchFingerprint(workspace);
    this.loaded = activeTransactions(workspace);
    const cached = cache.transactions;
    this.cache = new Map(
      cached instanceof Map
        ? cached
        : Object.entries((cached ?? {}) as Record<string, Transaction>),
    );
    this.knownStops = cache.stops ?? {};
    this.fanOut = fanOut;
  }

  /** A new search from the wallet transactions loaded in `workspace`. */
  static start(
    workspace: PossibleOwnWalletWorkspace,
    options: DeepSearchOptions,
    cache: DeepSearchCache = {},
    fanOut = DEEP_SEARCH_FAN_OUT,
  ): PossibleOwnWalletDeepSearch {
    const search = new PossibleOwnWalletDeepSearch(workspace, options, cache, fanOut);
    search.seed();
    return search;
  }

  /** Continues a saved checkpoint, or undefined when your wallets changed since it was saved. */
  static resume(
    workspace: PossibleOwnWalletWorkspace,
    checkpoint: DeepSearchCheckpoint,
    cache: DeepSearchCache = {},
    fanOut = DEEP_SEARCH_FAN_OUT,
  ): PossibleOwnWalletDeepSearch | undefined {
    if (checkpoint.fingerprint !== deepSearchFingerprint(workspace)) return undefined;
    const search = new PossibleOwnWalletDeepSearch(workspace, checkpoint.options, cache, fanOut);
    search.phase = checkpoint.phase;
    search.level = checkpoint.level;
    search.pending = [...checkpoint.pending];
    search.next = [...checkpoint.next];
    for (const id of checkpoint.visited) search.visited.add(id);
    for (const id of [...checkpoint.pending, ...checkpoint.next, ...checkpoint.visited])
      search.queued.add(id);
    for (const [parent, children] of Object.entries(checkpoint.links))
      search.links.set(parent, [...children]);
    for (const id of checkpoint.endpoints) search.endpoints.add(id);
    search.counters = { ...checkpoint.counters };
    search.candidates = search.pathEndpoints().length;
    return search;
  }

  /** Transactions fetched so far, for the session cache and a checkpoint. */
  fetchedTransactions(): Transaction[] {
    return [...this.store.values()];
  }

  progress(): DeepSearchProgress {
    return {
      phase: this.phase,
      level: this.level,
      counters: { ...this.counters },
      candidates: this.candidates,
    };
  }

  /** Compact state to resume from, or undefined when it would exceed the checkpoint limits. */
  checkpoint(): DeepSearchCheckpoint | undefined {
    if (this.phase === 'done') return undefined;
    if (
      [
        this.pending,
        this.next,
        [...this.visited],
        [...this.links.keys()],
        [...this.endpoints],
      ].some((list) => list.length > MAX_DEEP_SEARCH_CHECKPOINT_IDS)
    )
      return undefined;
    const checkpoint: DeepSearchCheckpoint = {
      version: 1,
      savedAt: new Date().toISOString(),
      fingerprint: this.fingerprint,
      options: this.options,
      phase: this.phase,
      level: this.level,
      pending: [...this.pending],
      next: [...this.next],
      visited: [...this.visited],
      links: Object.fromEntries(this.links),
      endpoints: [...this.endpoints],
      counters: { ...this.counters },
    };
    return checkpointBytes(checkpoint) <= MAX_DEEP_SEARCH_CHECKPOINT_BYTES ? checkpoint : undefined;
  }

  /**
   * Runs until the search ends. Aborting rejects with an AbortError and keeps the state, so a
   * later `run` continues where this one stopped (Pause and Resume).
   */
  async run(
    transport: DeepSearchTransport,
    { signal, onProgress }: { signal: AbortSignal; onProgress?: (p: DeepSearchProgress) => void },
  ): Promise<DeepSearchResult> {
    signal.throwIfAborted();
    if (this.phase === 'backward') {
      await this.backward(transport, signal, onProgress);
      if (!this.failedRun) this.phase = 'forward';
    }
    if (this.phase === 'forward') {
      await this.forward(transport, signal, onProgress);
      this.phase = 'done';
    }
    this.phase = 'done';
    const context = await this.pathContext(transport, signal);
    onProgress?.(this.progress());
    return {
      outcome: this.failedRun ? 'failed' : this.budgetReached ? 'budget' : 'complete',
      forward: this.forwardState,
      context,
      used: [...new Map([...this.store, ...Object.entries(context)]).values()],
      stops: { ...this.stops },
      counters: { ...this.counters },
      candidates: this.candidates,
      maxContextHops: Math.min(
        MAX_CONTEXT_HOPS,
        this.options.depth + (this.forwardState === 'done' ? 2 : 1),
      ),
    };
  }

  // Facts.

  private transactionOf(txid: string): Transaction | undefined {
    return this.loaded.get(txid) ?? this.store.get(txid) ?? this.cache.get(txid);
  }

  private previousOutput(input: TxInput): TxOutput | undefined {
    if (input.prevout) return { n: input.vout ?? 0, ...input.prevout };
    const parent = canonicalTransactionId(input.txid);
    if (!parent || !validOutputIndex(input.vout)) return undefined;
    return this.transactionOf(parent)?.vout.find((output) => output.n === input.vout);
  }

  private isOwn(output: TxOutput | undefined): boolean {
    if (!output) return false;
    const hash = outputScriptHash(output, this.network);
    return !!hash && this.own.has(hash);
  }

  private hasOwnInput(transaction: Transaction): boolean {
    return transaction.vin.some(
      (input) => input.coinbase === undefined && this.isOwn(this.previousOutput(input)),
    );
  }

  private stopReason(transaction: Transaction): DeepSearchStopReason | undefined {
    if (transaction.vin.some((input) => input.coinbase !== undefined)) return 'coinbase';
    if (
      transaction.vin.length > POSSIBLE_OWN_WALLET_LIMITS.maxInputs ||
      transaction.vout.length > POSSIBLE_OWN_WALLET_LIMITS.maxOutputs
    )
      return 'large';
    return detectTransactionCoinJoin(transaction, this.network, (input) =>
      this.previousOutput(input),
    )
      ? 'coinjoin'
      : undefined;
  }

  private countStop(reason: DeepSearchStopReason) {
    this.counters = { ...this.counters, [reason]: this.counters[reason] + 1 };
  }

  private link(parent: string, child: string) {
    const children = this.links.get(parent);
    if (!children) this.links.set(parent, [child]);
    else if (!children.includes(child)) children.push(child);
  }

  /** Admits a parent to the next level within the fan-out cap. */
  private admit(parent: string, into: string[]) {
    if (this.queued.has(parent)) return;
    if (into.length >= this.fanOut) {
      this.counters = { ...this.counters, fanOut: this.counters.fanOut + 1 };
      return;
    }
    into.push(parent);
    this.queued.add(parent);
  }

  private markEndpoint(txid: string) {
    if (this.endpoints.has(txid)) return;
    this.endpoints.add(txid);
    if (this.viaFetched.has(txid)) this.candidates++;
  }

  /** Remembers whether a node was reached through a transaction that is not loaded. */
  private noteFetchedChain(txid: string) {
    if (!this.loaded.has(txid) || this.links.get(txid)?.some((id) => this.viaFetched.has(id)))
      this.viaFetched.add(txid);
  }

  // Backward search.

  private seed() {
    for (const [txid, transaction] of this.loaded) {
      // Inflows: wallet outputs paid by outside inputs only.
      const receives = transaction.vout.some((output) => this.isOwn(output));
      if (!receives || this.hasOwnInput(transaction) || this.stopReason(transaction)) continue;
      this.visited.add(txid);
      this.queued.add(txid);
      for (const input of transaction.vin) {
        if (input.coinbase !== undefined || this.isOwn(this.previousOutput(input))) continue;
        const parent = canonicalTransactionId(input.txid);
        if (!parent || parent === txid) continue;
        this.link(parent, txid);
        this.admit(parent, this.pending);
      }
    }
  }

  private async backward(
    transport: DeepSearchTransport,
    signal: AbortSignal,
    onProgress?: (p: DeepSearchProgress) => void,
  ) {
    for (;;) {
      signal.throwIfAborted();
      if (!this.pending.length) {
        if (!this.next.length || this.level >= this.options.depth) return;
        this.level++;
        this.pending = this.next;
        this.next = [];
      }
      const batch = this.pending.slice(0, TRANSACTION_BATCH_CONCURRENCY);
      const settled = await Promise.allSettled(
        batch.map((txid) => this.examine(txid, transport, signal)),
      );
      // Completed transactions leave the level even when the rest was interrupted by Pause.
      const done = new Set<string>();
      let budget = false;
      settled.forEach((result, index) => {
        if (result.status === 'fulfilled' && result.value === 'done') done.add(batch[index]);
        else if (result.status === 'fulfilled') budget = true;
      });
      this.pending = this.pending.filter((txid) => !done.has(txid));
      signal.throwIfAborted();
      onProgress?.(this.progress());
      if (budget) {
        this.budgetReached = true;
        return;
      }
      if (this.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        this.failedRun = true;
        return;
      }
    }
  }

  private async load(
    txid: string,
    transport: DeepSearchTransport,
    signal: AbortSignal,
  ): Promise<Transaction | 'budget' | undefined> {
    const known = this.transactionOf(txid);
    if (known) return known;
    if (this.counters.fetched + this.inFlight >= this.options.budget) return 'budget';
    this.inFlight++;
    try {
      const transaction = await transport.transaction(txid, signal);
      signal.throwIfAborted();
      if (transaction.txid !== txid) throw new Error('Unexpected transaction.');
      this.counters = { ...this.counters, fetched: this.counters.fetched + 1 };
      this.store.set(txid, transaction);
      this.consecutiveFailures = 0;
      return transaction;
    } catch (error) {
      if (signal.aborted || isAbort(error)) throw signal.reason ?? abortError();
      // A failed request still costs a request and counts toward the budget.
      this.counters = {
        ...this.counters,
        fetched: this.counters.fetched + 1,
        failed: this.counters.failed + 1,
      };
      this.consecutiveFailures++;
      return undefined;
    } finally {
      this.inFlight--;
    }
  }

  private async examine(
    txid: string,
    transport: DeepSearchTransport,
    signal: AbortSignal,
  ): Promise<Examined> {
    const knownStop = this.knownStops[txid];
    if (knownStop && !this.loaded.has(txid)) {
      this.visited.add(txid);
      this.counters = { ...this.counters, examined: this.counters.examined + 1 };
      this.countStop(knownStop);
      return 'done';
    }
    const transaction = await this.load(txid, transport, signal);
    if (transaction === 'budget') return 'budget';
    this.visited.add(txid);
    this.counters = { ...this.counters, examined: this.counters.examined + 1 };
    if (!transaction) return 'done';
    if (!this.loaded.has(txid) && !this.store.has(txid)) this.store.set(txid, transaction);
    const stop = this.stopReason(transaction);
    if (stop) {
      this.countStop(stop);
      if (isImmutableTransaction(transaction)) this.stops[txid] = stop;
      return 'done';
    }
    this.noteFetchedChain(txid);
    if (this.hasOwnInput(transaction)) {
      this.markEndpoint(txid);
      return 'done';
    }
    for (const input of transaction.vin) {
      const parent = canonicalTransactionId(input.txid);
      if (!parent || parent === txid) continue;
      this.link(parent, txid);
      if (this.level < this.options.depth) {
        this.admit(parent, this.next);
        continue;
      }
      // Past the last level only a loaded ancestor is checked, which costs nothing.
      const loaded = this.loaded.get(parent);
      if (
        loaded &&
        !this.visited.has(parent) &&
        !this.stopReason(loaded) &&
        this.hasOwnInput(loaded)
      ) {
        this.visited.add(parent);
        this.noteFetchedChain(parent);
        this.markEndpoint(parent);
      }
    }
    return 'done';
  }

  // Forward hop.

  private async forward(
    transport: DeepSearchTransport,
    signal: AbortSignal,
    onProgress?: (p: DeepSearchProgress) => void,
  ) {
    if (!this.options.forward) {
      this.forwardState = 'off';
      return;
    }
    if (!transport.spenders) {
      this.forwardState = 'unavailable';
      return;
    }
    // Parents the backward search linked but did not expand.
    const boundary = new Set(
      [...this.links.keys()].filter((id) => !this.visited.has(id) && !this.loaded.has(id)),
    );
    const spent = new Set<string>();
    for (const transaction of this.loaded.values())
      for (const input of transaction.vin)
        if (input.txid !== undefined && input.vout !== undefined)
          spent.add(`${input.txid}:${input.vout}`);
    const points: SpendingOutpoint[] = [];
    const parents = new Map<string, string>();
    for (const [txid, transaction] of this.loaded) {
      if (!boundary.size || points.length >= MAX_FORWARD_POINTS) break;
      if (!this.hasOwnInput(transaction) || this.stopReason(transaction)) continue;
      for (const output of transaction.vout) {
        if (
          !validOutputIndex(output.n) ||
          this.isOwn(output) ||
          isOpReturn(output.scriptPubKey.hex) ||
          !(Number.isFinite(output.value) && sats(output.value) > 0) ||
          spent.has(`${txid}:${output.n}`)
        )
          continue;
        points.push({ txid, vout: output.n });
        parents.set(`${txid}:${output.n}`, txid);
        if (points.length >= MAX_FORWARD_POINTS) break;
      }
    }
    this.forwardState = 'done';
    for (let start = 0; start < points.length; start += FORWARD_BATCH) {
      signal.throwIfAborted();
      let allowance = this.options.budget - this.counters.fetched;
      if (allowance <= 0) {
        this.budgetReached = true;
        return;
      }
      const batch = points.slice(start, start + FORWARD_BATCH);
      let reply: Awaited<ReturnType<NonNullable<DeepSearchTransport['spenders']>>>;
      try {
        reply = await transport.spenders(batch, signal, (txid) => {
          if (!boundary.has(txid) || this.store.has(txid) || allowance <= 0) return false;
          allowance--;
          return true;
        });
      } catch (error) {
        if (signal.aborted || isAbort(error)) throw signal.reason ?? abortError();
        reply = { available: false, transactions: [] };
      }
      signal.throwIfAborted();
      if (!reply.available) {
        this.forwardState = 'unavailable';
        return;
      }
      for (const transaction of reply.transactions) {
        const txid = transaction.txid;
        if (!boundary.has(txid) || this.store.has(txid)) continue;
        this.store.set(txid, transaction);
        this.visited.add(txid);
        this.counters = {
          ...this.counters,
          fetched: this.counters.fetched + 1,
          examined: this.counters.examined + 1,
        };
        const stop = this.stopReason(transaction);
        if (stop) {
          this.countStop(stop);
          if (isImmutableTransaction(transaction)) this.stops[txid] = stop;
          continue;
        }
        this.noteFetchedChain(txid);
        for (const input of transaction.vin) {
          const parent = parents.get(`${input.txid}:${input.vout}`);
          if (!parent) continue;
          this.link(parent, txid);
          this.viaFetched.add(parent);
          this.markEndpoint(parent);
        }
      }
      onProgress?.(this.progress());
    }
  }

  // Results.

  /** Endpoints reached through at least one transaction that is not loaded, with their paths. */
  private pathEndpoints(): { endpoint: string; nodes: Set<string> }[] {
    const found: { endpoint: string; nodes: Set<string> }[] = [];
    for (const endpoint of this.endpoints) {
      const nodes = new Set<string>([endpoint]);
      const queue = [endpoint];
      while (queue.length)
        for (const child of this.links.get(queue.pop()!) ?? [])
          if (!nodes.has(child)) {
            nodes.add(child);
            queue.push(child);
          }
      if ([...nodes].some((id) => !this.loaded.has(id))) found.push({ endpoint, nodes });
    }
    return found;
  }

  private async pathContext(
    transport: DeepSearchTransport,
    signal: AbortSignal,
  ): Promise<Record<string, Transaction>> {
    const endpoints = this.pathEndpoints();
    this.candidates = endpoints.length;
    const context: Record<string, Transaction> = {};
    for (const { nodes } of endpoints)
      for (const id of nodes) {
        if (this.loaded.has(id) || context[id]) continue;
        let transaction = this.store.get(id) ?? this.cache.get(id);
        if (!transaction) {
          // A path found before a checkpoint whose transaction is not cached.
          try {
            transaction = await transport.transaction(id, signal);
            this.counters = { ...this.counters, fetched: this.counters.fetched + 1 };
          } catch (error) {
            if (signal.aborted || isAbort(error)) throw signal.reason ?? abortError();
            continue;
          }
        }
        context[id] = transaction;
      }
    return context;
  }
}
