import type { ScanProgress } from '../../../../Core/ChainData/api';
import type { AnalysisScan } from '../../../../Core/Workspace/Analysis/analysisScan';
import type { WalletRefreshResult } from '../../../../Core/Workspace/Session/chainDataAcquisition';
import { walletActivitySummary } from '../../../../Core/Workspace/Wallets/walletActivity';
import type { WalletUtxoBatch } from '../../../../Core/Workspace/Wallets/WalletUtxos/fetchWalletUtxos';
import type { Wallet } from '../../../../Core/Workspace/Wallets/wallets';

/** Why wallets are scanned: newly added wallets, an explicit refresh, or background monitoring. */
export type WalletScanKind = 'import' | 'refresh' | 'monitor';

export type WalletScanState =
  | { status: 'queued' }
  | { status: 'scanning'; message: string; checked: number; transactions?: number }
  | { status: 'done'; summary: string; warning?: string }
  | { status: 'partial'; summary: string; reason: string }
  | { status: 'failed'; reason: string }
  | { status: 'not-scanned' };

export interface WalletScanRun {
  kind: WalletScanKind;
  /** Wallets in scan order. */
  walletIds: string[];
  wallets: Record<string, WalletScanState>;
  startedAt: number;
  paused: boolean;
  cancelled: boolean;
  finished: boolean;
  /** Analysis deferred to the end of an import, over every wallet the run completed. */
  analysis: 'none' | 'deferred' | 'running' | 'done' | 'failed';
}

export interface WalletRefreshStatus {
  walletId?: string;
  loading: boolean;
  message: string;
  error: string;
}

export interface WalletScanSnapshot {
  run?: WalletScanRun;
  refresh: WalletRefreshStatus;
  checks: Record<string, { wallet: Wallet; coins: WalletUtxoBatch }>;
}

/** What the queue needs from the unlocked session. Supplied on every render, read per step. */
export interface WalletScanEnvironment {
  isCurrent: () => boolean;
  wallet: (id: string) => Wallet | undefined;
  refresh: (
    wallet: Wallet,
    options: {
      activeOnly: boolean;
      analysis: boolean;
      signal: AbortSignal;
      onProgress: (progress: ScanProgress) => void;
    },
  ) => Promise<WalletRefreshResult>;
  analyze: (walletIds: string[], signal: AbortSignal) => Promise<AnalysisScan | undefined>;
  watchedAddresses: (signal: AbortSignal) => Promise<unknown>;
  /** Throttles autosave of the current session; the release applies to that same session. */
  holdAutosave: () => () => void;
  notify: (message: string) => void;
}

const IDLE: WalletRefreshStatus = { loading: false, message: '', error: '' };
const RANK: Record<WalletScanKind, number> = { monitor: 0, refresh: 1, import: 2 };

function failureReason(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Refresh failed.';
}

const droppedFindingsMessage = (count: number) =>
  `Finding limit reached: ${count.toLocaleString('en-US')} analysis ${count === 1 ? 'finding was' : 'findings were'} not saved`;

/** A wallet whose refresh completed, described for its status row and the wallet header. */
function completedState(result: WalletRefreshResult): {
  state: WalletScanState;
  message: string;
  error: string;
} {
  const failedTools =
    result.analysis?.reports.filter((report) => report.status === 'error').length ?? 0;
  const skipped = result.wallet.historyLimitAddresses?.length ?? 0;
  const summary = walletActivitySummary(result.wallet);
  const reasons = [
    ...(!result.wallet.scanComplete ? ['Partial refresh'] : []),
    ...(result.coins.errors.length ? [`${result.coins.errors.length} address checks failed`] : []),
    ...(failedTools ? [`${failedTools} analysis tools failed`] : []),
  ];
  const dropped = result.analysis?.droppedFindings ?? 0;
  const warnings = [
    ...(skipped
      ? [
          `${skipped} ${skipped === 1 ? 'address' : 'addresses'} skipped: history exceeds the server limit`,
        ]
      : []),
    ...(dropped ? [droppedFindingsMessage(dropped)] : []),
  ];
  const warning = warnings.length ? warnings.join(' · ') : undefined;
  const message = [summary, ...reasons, ...warnings].join(' · ');
  return {
    state: reasons.length
      ? { status: 'partial', summary, reason: reasons.join(' · ') }
      : { status: 'done', summary, warning },
    message,
    error: reasons.length ? message : '',
  };
}

/**
 * Wallet refreshes of one unlocked session, one wallet at a time.
 *
 * Runs beside the workspace operation, so selection and foreground work never cancel them.
 * A failing wallet records its reason and the run continues. Pause stops the current wallet
 * and resumes it from the start; completed wallets stay accepted. Cancel stops the run.
 */
export class WalletScanQueue {
  private environment?: WalletScanEnvironment;
  private snapshot: WalletScanSnapshot = { refresh: IDLE, checks: {} };
  private listeners = new Set<() => void>();
  private draining?: Promise<void>;
  private current?: { id: string; controller: AbortController; pausing: boolean };
  private wake?: () => void;
  private modes = new Map<string, { activeOnly: boolean }>();
  private watchesDue = false;
  /** Wallets scanned with deferred analysis that the next analysis pass covers. */
  private analysisDue = new Set<string>();
  /** An import joined while analysis was running, so another pass follows it. */
  private analysisAgain = false;
  private disposed = false;
  private lastProgress = { id: '', at: -Infinity };
  /** Last attempt per wallet in this session, including failures, for monitoring cadence. */
  readonly attempted = new Map<string, number>();

  configure(environment: WalletScanEnvironment) {
    this.environment = environment;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.snapshot;
  /** True while a run is scanning, analysing or paused. */
  get active() {
    return !!this.snapshot.run && !this.snapshot.run.finished;
  }

  private publish(update: Partial<WalletScanSnapshot>) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...update };
    for (const listener of this.listeners) listener();
  }
  private updateRun(update: (run: WalletScanRun) => WalletScanRun) {
    if (this.snapshot.run) this.publish({ run: update(this.snapshot.run) });
  }
  private setWallet(id: string, state: WalletScanState) {
    this.updateRun((run) => ({ ...run, wallets: { ...run.wallets, [id]: state } }));
  }

  /**
   * Adds wallets to the running scan, or starts one. An explicit refresh moves its wallets
   * to the front instead of waiting behind queued work. Resolves when the run ends.
   */
  scan(
    kind: WalletScanKind,
    walletIds: readonly string[],
    options: { front?: boolean; watchedAddresses?: boolean } = {},
  ): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (options.watchedAddresses) this.watchesDue = true;
    for (const id of walletIds) this.modes.set(id, { activeOnly: kind === 'monitor' });
    const existing = this.snapshot.run;
    if (existing && !existing.finished) {
      this.updateRun((run) => {
        const added = walletIds.filter(
          (id) =>
            !run.walletIds.includes(id) ||
            !['queued', 'scanning'].includes(run.wallets[id]?.status ?? ''),
        );
        const rest = run.walletIds.filter((id) => !added.includes(id));
        const scanned = rest.filter((id) => run.wallets[id]?.status !== 'queued');
        const queued = rest.filter((id) => run.wallets[id]?.status === 'queued');
        if (kind === 'import' && run.analysis === 'running') this.analysisAgain = true;
        return {
          ...run,
          kind: RANK[kind] > RANK[run.kind] ? kind : run.kind,
          analysis: kind === 'import' && run.analysis !== 'running' ? 'deferred' : run.analysis,
          walletIds: options.front
            ? [...scanned, ...added, ...queued]
            : [...scanned, ...queued, ...added],
          wallets: {
            ...run.wallets,
            ...Object.fromEntries(added.map((id) => [id, { status: 'queued' as const }])),
          },
        };
      });
      return this.draining ?? Promise.resolve();
    }
    this.analysisDue.clear();
    this.analysisAgain = false;
    this.publish({
      run: {
        kind,
        walletIds: [...walletIds],
        wallets: Object.fromEntries(walletIds.map((id) => [id, { status: 'queued' as const }])),
        startedAt: Date.now(),
        paused: false,
        cancelled: false,
        finished: false,
        analysis: kind === 'import' ? 'deferred' : 'none',
      },
    });
    return this.start();
  }

  pause() {
    const run = this.snapshot.run;
    if (!run || run.finished || run.paused) return;
    this.updateRun((value) => ({ ...value, paused: true }));
    if (this.current) {
      this.current.pausing = true;
      this.current.controller.abort();
    }
  }
  resume() {
    if (!this.snapshot.run?.paused) return;
    this.updateRun((value) => ({ ...value, paused: false }));
    this.wake?.();
  }
  cancel() {
    const run = this.snapshot.run;
    if (!run || run.finished) return;
    this.watchesDue = false;
    this.updateRun((value) => ({ ...value, cancelled: true, paused: false }));
    this.current?.controller.abort();
    this.wake?.();
  }
  /** Scans a wallet again within the shown run, restarting it if it has ended. */
  retry(id: string) {
    const run = this.snapshot.run;
    if (!run) return;
    this.modes.set(id, { activeOnly: false });
    this.updateRun((value) => ({
      ...value,
      walletIds: [...value.walletIds.filter((entry) => entry !== id), id],
      wallets: { ...value.wallets, [id]: { status: 'queued' } },
      finished: false,
      cancelled: false,
    }));
    if (run.finished) void this.start();
  }
  /** Closes the summary of an ended run. */
  dismiss() {
    if (this.snapshot.run?.finished) this.publish({ run: undefined });
  }
  /** Accepts scans while its owner is mounted; a remount after `dispose` revives it. */
  activate() {
    this.disposed = false;
  }
  /** Stops the running scan when its session or owner goes away. */
  dispose() {
    this.disposed = true;
    this.current?.controller.abort();
    this.wake?.();
  }

  private start(): Promise<void> {
    const environment = this.environment;
    if (!environment) return Promise.resolve();
    // One hold for the whole run, released on the session that took it.
    const release = environment.holdAutosave();
    const draining = this.drain()
      .catch(() => {})
      .finally(() => {
        release();
        if (this.draining === draining) this.draining = undefined;
        this.updateRun((run) => ({
          ...run,
          finished: true,
          paused: false,
          wallets: Object.fromEntries(
            Object.entries(run.wallets).map(([id, state]) => [
              id,
              state.status === 'queued' || state.status === 'scanning'
                ? { status: 'not-scanned' as const }
                : state,
            ]),
          ),
        }));
      });
    this.draining = draining;
    return draining;
  }

  /**
   * Scans queued wallets, then runs deferred analysis and watched-address checks. Wallets
   * queued meanwhile, or work interrupted by Pause, start another pass, so a request that
   * arrives late in a run is never dropped.
   */
  private async drain() {
    for (;;) {
      if (!(await this.scanQueued())) return;
      const environment = this.environment;
      const run = this.snapshot.run;
      if (!environment || !run || run.cancelled || this.disposed || !environment.isCurrent())
        return;
      if (run.analysis === 'deferred') await this.analyzeDeferred(environment, run);
      else if (this.watchesDue) await this.checkWatchedAddresses(environment);
      if (!this.hasWork()) return;
    }
  }

  /** True when a queued wallet, deferred analysis or watched-address check remains. */
  private hasWork() {
    const run = this.snapshot.run;
    if (!run || run.cancelled || this.disposed) return false;
    return (
      run.paused ||
      run.analysis === 'deferred' ||
      this.watchesDue ||
      run.walletIds.some((id) => run.wallets[id]?.status === 'queued')
    );
  }

  private async analyzeDeferred(environment: WalletScanEnvironment, run: WalletScanRun) {
    const ids = run.walletIds.filter(
      (id) =>
        this.analysisDue.has(id) && ['done', 'partial'].includes(run.wallets[id]?.status ?? ''),
    );
    if (!ids.length) {
      this.updateRun((value) => ({ ...value, analysis: 'none' }));
      return;
    }
    this.analysisAgain = false;
    this.updateRun((value) => ({ ...value, analysis: 'running' }));
    const controller = new AbortController();
    const current = { id: '', controller, pausing: false };
    this.current = current;
    try {
      const analysis = await environment.analyze(ids, controller.signal);
      for (const id of ids) this.analysisDue.delete(id);
      if (analysis?.droppedFindings)
        environment.notify(droppedFindingsMessage(analysis.droppedFindings));
      this.updateRun((value) => ({ ...value, analysis: 'done' }));
    } catch {
      // Pause keeps the analysis due and runs it again on resume.
      if (current.pausing) this.updateRun((value) => ({ ...value, analysis: 'deferred' }));
      else {
        for (const id of ids) this.analysisDue.delete(id);
        this.updateRun((value) => ({ ...value, analysis: 'failed' }));
      }
    } finally {
      if (this.current === current) this.current = undefined;
    }
    if (this.analysisAgain && this.snapshot.run?.analysis !== 'deferred')
      this.updateRun((value) => ({ ...value, analysis: 'deferred' }));
    this.analysisAgain = false;
  }

  private async checkWatchedAddresses(environment: WalletScanEnvironment) {
    this.watchesDue = false;
    this.attempted.set(WATCHED_ADDRESSES, Date.now());
    const controller = new AbortController();
    const current = { id: '', controller, pausing: false };
    this.current = current;
    try {
      await environment.watchedAddresses(controller.signal);
    } catch {
      // Completed address checks are retained by the observation owner; Pause checks again.
      if (current.pausing) this.watchesDue = true;
    } finally {
      if (this.current === current) this.current = undefined;
    }
  }

  /** Scans queued wallets one at a time. False when the run should stop. */
  private async scanQueued(): Promise<boolean> {
    for (;;) {
      const environment = this.environment;
      const run = this.snapshot.run;
      if (this.disposed || !environment || !run || run.cancelled || !environment.isCurrent())
        return false;
      if (run.paused) {
        await new Promise<void>((resolve) => (this.wake = resolve));
        this.wake = undefined;
        continue;
      }
      const id = run.walletIds.find((entry) => run.wallets[entry]?.status === 'queued');
      if (!id) return true;
      const wallet = environment.wallet(id);
      if (!wallet) {
        this.setWallet(id, { status: 'not-scanned' });
        continue;
      }
      this.attempted.set(id, Date.now());
      const controller = new AbortController();
      const current = { id, controller, pausing: false };
      this.current = current;
      this.setWallet(id, { status: 'scanning', message: `Refreshing ${wallet.name}`, checked: 0 });
      this.publish({
        refresh: { walletId: id, loading: true, message: `Refreshing ${wallet.name}`, error: '' },
      });
      // During an import, analysis runs once at the end over every completed wallet.
      const deferred = run.analysis === 'deferred';
      try {
        const result = await environment.refresh(wallet, {
          activeOnly: this.modes.get(id)?.activeOnly ?? false,
          analysis: !deferred,
          signal: controller.signal,
          onProgress: (progress) => this.progress(id, progress),
        });
        if (!environment.isCurrent()) return false;
        const outcome = completedState(result);
        if (deferred) this.analysisDue.add(id);
        this.setWallet(id, outcome.state);
        this.publish({
          checks: { ...this.snapshot.checks, [id]: { wallet: result.wallet, coins: result.coins } },
          refresh: { walletId: id, loading: false, message: outcome.message, error: outcome.error },
        });
        if (this.snapshot.run?.kind === 'refresh' && this.snapshot.run.walletIds.length === 1)
          environment.notify(outcome.message);
      } catch (error) {
        if (!environment.isCurrent() || this.disposed) return false;
        if (current.pausing) {
          this.setWallet(id, { status: 'queued' });
          this.publish({ refresh: { walletId: id, loading: false, message: 'Paused', error: '' } });
        } else if (controller.signal.aborted) {
          this.setWallet(id, { status: 'not-scanned' });
          this.publish({
            refresh: {
              walletId: id,
              loading: false,
              message: 'Refresh interrupted · completed observations retained',
              error: '',
            },
          });
        } else if (!environment.wallet(id)) {
          this.setWallet(id, { status: 'not-scanned' });
        } else {
          const reason = failureReason(error);
          this.setWallet(id, { status: 'failed', reason });
          this.publish({
            refresh: { walletId: id, loading: false, message: 'Refresh failed', error: reason },
          });
        }
      } finally {
        if (this.current === current) this.current = undefined;
      }
    }
  }

  private progress(id: string, progress: ScanProgress) {
    const now = Date.now();
    if (this.lastProgress.id === id && now - this.lastProgress.at < 250) return;
    this.lastProgress = { id, at: now };
    const previous = this.snapshot.run?.wallets[id];
    if (previous?.status !== 'scanning') return;
    const discovering = progress.transactions !== undefined && !progress.total;
    this.setWallet(id, {
      status: 'scanning',
      message: progress.message,
      checked: discovering ? progress.done : previous.checked,
      transactions: progress.transactions ?? previous.transactions,
    });
    this.publish({
      refresh: { walletId: id, loading: true, message: progress.message, error: '' },
    });
  }
}

/** Attempt key for the watched-address check in `WalletScanQueue.attempted`. */
export const WATCHED_ADDRESSES = 'watched-addresses';
