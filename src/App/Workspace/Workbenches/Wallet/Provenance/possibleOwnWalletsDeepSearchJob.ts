import type { Transaction } from '../../../../../Core/ChainData';
import {
  PossibleOwnWalletDeepSearch,
  type DeepSearchProgress,
  type DeepSearchResult,
  type DeepSearchTransport,
} from '../../../../../Core/Workspace/Provenance/possibleOwnWalletsDeepSearch';
import {
  isImmutableTransaction,
  mergeDeepSearchRecords,
  withoutDeepSearchCheckpoint,
  type DeepSearchOptions,
} from '../../../../../Core/Workspace/Provenance/possibleOwnWalletsDeepSearchRecords';
import { findPossibleOwnWallets } from '../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import type { Workspace } from '../../../../../Core/Workspace/workspace';

export type DeepSearchJobStatus = 'idle' | 'running' | 'paused' | 'finished' | 'cancelled';

export interface DeepSearchJobSnapshot {
  status: DeepSearchJobStatus;
  options?: DeepSearchOptions;
  progress?: DeepSearchProgress;
  /** A restart, a pause that could not be kept, or a failure, in plain words. */
  notice?: string;
}

/** What the job needs from the unlocked session. Supplied on every render, read per step. */
export interface DeepSearchEnvironment {
  isCurrent: () => boolean;
  workspace: () => Workspace | undefined;
  transport: DeepSearchTransport;
  /** One edit of the current session that is not an Undo step; false when not accepted. */
  commit: (update: (workspace: Workspace) => Workspace) => boolean;
}

/** Immutable transactions kept in memory for the session, beside the workspace cache. */
const MAX_SESSION_CACHE = 10_000;
const PROGRESS_INTERVAL_MS = 250;

/**
 * The possible own wallets deep search of one unlocked session.
 *
 * Runs beside the workspace operation and the wallet scan queue; its reads use background
 * priority, so navigation is never starved. It makes no workspace edit while it runs: the
 * result is accepted in one edit at the end. Pause stops the requests in flight and keeps the
 * search in memory, and saves a compact checkpoint so it can also resume after lock or reload.
 * Cancel discards the run.
 */
export class PossibleOwnWalletDeepSearchJob {
  private environment?: DeepSearchEnvironment;
  private snapshot: DeepSearchJobSnapshot = { status: 'idle' };
  private listeners = new Set<() => void>();
  private search?: PossibleOwnWalletDeepSearch;
  private controller?: AbortController;
  private stopping?: 'pause' | 'cancel';
  private disposed = false;
  private lastProgress = -Infinity;
  private readonly cache = new Map<string, Transaction>();

  configure(environment: DeepSearchEnvironment) {
    this.environment = environment;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.snapshot;
  get running() {
    return this.snapshot.status === 'running';
  }

  private publish(snapshot: DeepSearchJobSnapshot) {
    if (this.disposed) return;
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  /** Shows a search paused in an earlier session as paused, ready to resume. */
  restore() {
    if (this.snapshot.status !== 'idle') return;
    const checkpoint = this.environment?.workspace()?.deepSearch?.checkpoint;
    if (!checkpoint) return;
    this.publish({
      status: 'paused',
      options: checkpoint.options,
      progress: {
        phase: checkpoint.phase,
        level: checkpoint.level,
        counters: checkpoint.counters,
        candidates: 0,
      },
    });
  }

  start(options: DeepSearchOptions): Promise<void> {
    const environment = this.environment;
    const workspace = environment?.workspace();
    if (this.disposed || this.running || !environment || !workspace) return Promise.resolve();
    this.search = PossibleOwnWalletDeepSearch.start(workspace, options, this.cacheFor(workspace));
    return this.run();
  }

  pause() {
    if (!this.running || this.stopping) return;
    this.stopping = 'pause';
    this.controller?.abort();
  }

  resume(): Promise<void> {
    const environment = this.environment;
    const workspace = environment?.workspace();
    if (this.snapshot.status !== 'paused' || !environment || !workspace) return Promise.resolve();
    if (!this.search) {
      const checkpoint = workspace.deepSearch?.checkpoint;
      if (!checkpoint) {
        this.publish({ status: 'idle' });
        return Promise.resolve();
      }
      const resumed = PossibleOwnWalletDeepSearch.resume(
        workspace,
        checkpoint,
        this.cacheFor(workspace),
      );
      this.search =
        resumed ??
        PossibleOwnWalletDeepSearch.start(workspace, checkpoint.options, this.cacheFor(workspace));
      if (!resumed)
        return this.run('Your wallets changed since the search was paused, so it started again.');
    }
    return this.run();
  }

  cancel() {
    if (this.running) {
      this.stopping = 'cancel';
      this.controller?.abort();
      return;
    }
    if (this.snapshot.status !== 'paused') return;
    this.search = undefined;
    this.dropCheckpoint();
    this.publish({ status: 'cancelled', options: this.snapshot.options });
  }

  /** Accepts searches while its owner is mounted; a remount after `dispose` revives it. */
  activate() {
    this.disposed = false;
  }
  /** Stops the running search when its session or owner goes away. */
  dispose() {
    this.disposed = true;
    this.controller?.abort();
  }

  private cacheFor(workspace: Workspace) {
    const records = workspace.deepSearch;
    const transactions = new Map(Object.entries(records?.transactions ?? {}));
    for (const [id, transaction] of this.cache) transactions.set(id, transaction);
    return { transactions, stops: records?.stops };
  }

  private remember(transactions: readonly Transaction[]) {
    for (const transaction of transactions) {
      if (!isImmutableTransaction(transaction)) continue;
      this.cache.delete(transaction.txid);
      this.cache.set(transaction.txid, transaction);
    }
    for (const id of this.cache.keys()) {
      if (this.cache.size <= MAX_SESSION_CACHE) break;
      this.cache.delete(id);
    }
  }

  private dropCheckpoint() {
    const environment = this.environment;
    if (!environment?.isCurrent() || !environment.workspace()?.deepSearch?.checkpoint) return;
    environment.commit((current) => ({
      ...current,
      deepSearch: withoutDeepSearchCheckpoint(current.deepSearch),
    }));
  }

  private async run(notice?: string) {
    const environment = this.environment;
    const search = this.search;
    if (!environment || !search) return;
    const controller = new AbortController();
    this.controller = controller;
    this.stopping = undefined;
    this.publish({
      status: 'running',
      options: search.options,
      progress: search.progress(),
      notice,
    });
    try {
      const result = await search.run(environment.transport, {
        signal: controller.signal,
        onProgress: (progress) => {
          const now = Date.now();
          if (now - this.lastProgress < PROGRESS_INTERVAL_MS) return;
          this.lastProgress = now;
          this.publish({ ...this.snapshot, progress });
        },
      });
      if (this.disposed || !environment.isCurrent()) return;
      this.finish(environment, search, result);
    } catch (error) {
      if (this.disposed || !environment.isCurrent()) return;
      const stopping = this.stopping;
      if (stopping === 'pause') this.paused(environment, search);
      else if (stopping === 'cancel') {
        this.remember(search.fetchedTransactions());
        this.search = undefined;
        this.dropCheckpoint();
        this.publish({ status: 'cancelled', options: search.options, progress: search.progress() });
      } else {
        this.remember(search.fetchedTransactions());
        this.search = undefined;
        this.publish({
          status: 'idle',
          options: search.options,
          notice:
            error instanceof Error && error.message
              ? `The search stopped: ${error.message}`
              : 'The search stopped.',
        });
      }
    } finally {
      if (this.controller === controller) this.controller = undefined;
      this.stopping = undefined;
    }
  }

  private paused(environment: DeepSearchEnvironment, search: PossibleOwnWalletDeepSearch) {
    const fetched = search.fetchedTransactions();
    this.remember(fetched);
    const checkpoint = search.checkpoint();
    if (checkpoint)
      environment.commit((current) => ({
        ...current,
        deepSearch: mergeDeepSearchRecords(current.deepSearch, {
          transactions: fetched,
          checkpoint,
        }),
      }));
    else this.dropCheckpoint();
    this.publish({
      status: 'paused',
      options: search.options,
      progress: search.progress(),
      notice: checkpoint
        ? undefined
        : 'This search is too large to keep after locking; it resumes only while the workspace stays open.',
    });
  }

  private finish(
    environment: DeepSearchEnvironment,
    search: PossibleOwnWalletDeepSearch,
    result: DeepSearchResult,
  ) {
    this.remember(result.used);
    this.search = undefined;
    const workspace = environment.workspace();
    const found = workspace
      ? findPossibleOwnWallets(workspace, {
          context: result.context,
          maxContextHops: result.maxContextHops,
        }).clusters.filter((cluster) => cluster.foundByDeepSearch).length
      : 0;
    environment.commit((current) => ({
      ...current,
      deepSearch: mergeDeepSearchRecords(current.deepSearch, {
        transactions: result.used,
        pathTransactionIds: Object.keys(result.context),
        stops: result.stops,
        lastRun: {
          finishedAt: new Date().toISOString(),
          outcome: result.outcome,
          options: search.options,
          forward: result.forward,
          counters: result.counters,
          candidates: result.candidates,
          found,
          maxContextHops: result.maxContextHops,
        },
      }),
    }));
    this.publish({
      status: 'finished',
      options: search.options,
      progress: search.progress(),
      notice:
        result.outcome === 'failed'
          ? 'Your node could not supply many transactions, so the search ended early.'
          : undefined,
    });
  }
}
