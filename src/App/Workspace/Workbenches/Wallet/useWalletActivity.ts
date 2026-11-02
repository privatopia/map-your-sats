import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Wallet } from '../../../../Core/Workspace/Wallets/wallets';
import type { ChainDataAcquisition } from '../../../../Core/Workspace/Session/chainDataAcquisition';
import type { WorkspaceOperation } from '../../useWorkspaceOperation';
import type { WorkspaceCore } from '../../workspaceCore';
import {
  WATCHED_ADDRESSES,
  WalletScanQueue,
  type WalletScanRun,
  type WalletScanSnapshot,
} from './walletScanQueue';
import { DEFAULT_INTERVAL_SECONDS, MONITOR_DEFAULT_WALLET_LIMIT } from '../walletMonitoring';

export interface WalletDiscovery {
  gapLimit: number;
  setGapLimit: (value: number) => void;
  addressesPerBranch: number;
  setAddressesPerBranch: (value: number) => void;
  monitorActivity: boolean;
  setMonitorActivity: (value: boolean) => void;
  refreshIntervalSeconds: number;
  setRefreshIntervalSeconds: (value: number) => void;
  run: (wallet?: Wallet) => Promise<void>;
  coinChecks: WalletScanSnapshot['checks'];
  refresh: WalletScanSnapshot['refresh'];
  /** The current or last multi-wallet scan, with its controls. */
  scan: {
    run?: WalletScanRun;
    pause: () => void;
    resume: () => void;
    cancel: () => void;
    retry: (walletId: string) => void;
    dismiss: () => void;
  };
}
interface Inputs {
  core: WorkspaceCore;
  transactions: ChainDataAcquisition;
  operation: WorkspaceOperation;
  canLoadChainData: boolean;
  automatic: { walletId?: string; ready: boolean; busy: boolean };
}
export { DEFAULT_INTERVAL_SECONDS, MONITOR_DEFAULT_WALLET_LIMIT };
/** Monitoring refreshes at most one due wallet per tick. */
const MAX_TICK_MS = 60_000;

/** One UI refresh intention. Session owns all stages and accepted checkpoints; the scan
 * queue orders wallets and runs beside foreground work. */
export function useWalletActivity({
  core,
  transactions,
  operation,
  canLoadChainData,
  automatic,
}: Inputs): WalletDiscovery {
  const { workspaceId, workspaces, activeWorkspaceRef, setNotice } = core;
  const [gapLimit, setGapLimit] = useState(20);
  const [addressesPerBranch, setAddressesPerBranch] = useState(200);
  const walletCount = core.activeWorkspace?.wallets.definitions.length ?? 0;
  // A saved choice always wins; without one, large workspaces start with monitoring off.
  const monitorActivity =
    core.activeWorkspace?.view.automaticWalletRefresh ??
    walletCount <= MONITOR_DEFAULT_WALLET_LIMIT;
  const refreshIntervalSeconds =
    core.activeWorkspace?.view.walletRefreshIntervalSeconds ?? DEFAULT_INTERVAL_SECONDS;
  const interval = refreshIntervalSeconds * 1000;
  const setRefreshIntervalSeconds = (value: number) => {
    if (!Number.isInteger(value) || value < 10 || value > 86400) return;
    core.edit(
      (current) => ({ ...current, view: { ...current.view, walletRefreshIntervalSeconds: value } }),
      false,
    );
  };
  const setMonitorActivity = (value: boolean) =>
    core.edit(
      (current) => ({
        ...current,
        view: { ...current.view, automaticWalletRefresh: value },
      }),
      false,
    );
  const sessionScope = workspaceId ? workspaces.getUnlocked(workspaceId)?.fetchScope : undefined;
  // One queue per unlocked session; a lock or workspace switch disposes it and its scan.
  const queue = useMemo(() => {
    void sessionScope;
    return new WalletScanQueue();
  }, [sessionScope]);
  useEffect(() => {
    queue.activate();
    return () => queue.dispose();
  }, [queue]);
  const snapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot);
  useLayoutEffect(() => {
    const id = workspaceId;
    const scope = sessionScope;
    const session = () => (id ? workspaces.getUnlocked(id) : undefined);
    queue.configure({
      isCurrent: () =>
        !!scope &&
        session()?.fetchScope === scope &&
        activeWorkspaceRef.current?.id === id &&
        !scope.closed,
      wallet: (walletId) =>
        session()?.data.wallets.definitions.find((entry) => entry.id === walletId),
      refresh: (wallet, options) =>
        transactions.observe.walletRefresh(wallet, {
          gap: gapLimit,
          maxIndex: addressesPerBranch,
          ...options,
        }),
      analyze: (walletIds, signal) => transactions.observe.walletAnalysis(walletIds, { signal }),
      watchedAddresses: async (signal) => {
        const watched = session()?.data.chainData.watchedAddresses ?? [];
        if (watched.length) await transactions.observe.watchedAddresses(watched, { signal });
      },
      holdAutosave: () => {
        // Bound to the session that takes the hold, so a release after lock and unlock
        // cannot decrement a newer session's throttle.
        const held = session();
        if (!scope || held?.fetchScope !== scope) return () => {};
        held.throttleAutosave(true);
        let released = false;
        return () => {
          if (released) return;
          released = true;
          held.throttleAutosave(false);
        };
      },
      notify: setNotice,
    });
  });

  async function run(wallet?: Wallet) {
    const current = workspaceId ? workspaces.getUnlocked(workspaceId)?.data : undefined;
    if (!current || !canLoadChainData) return;
    await queue.scan(
      'refresh',
      wallet ? [wallet.id] : current.wallets.definitions.map((entry) => entry.id),
      { front: true },
    );
  }
  const poll = useEffectEvent(() => {
    if (
      !automatic.ready ||
      automatic.busy ||
      operation.isActive() ||
      !sessionScope ||
      document.visibilityState === 'hidden'
    )
      return;
    const current = workspaceId ? workspaces.getUnlocked(workspaceId)?.data : undefined;
    if (!current || sessionScope.closed) return;
    const selectedFirst = (a: Wallet, b: Wallet) =>
      Number(b.id === automatic.walletId) - Number(a.id === automatic.walletId);
    // Newly added wallets are scanned together, whatever the monitoring setting, and join a
    // scan that is already running.
    const added = current.wallets.definitions
      .filter((wallet) => !wallet.scannedAt && !queue.attempted.has(wallet.id))
      .sort(selectedFirst);
    if (added.length) {
      void queue.scan(
        'import',
        added.map((wallet) => wallet.id),
      );
      return;
    }
    if (queue.active) return;
    // A summary with failed or partial wallets stays until dismissed or retried.
    const summary = queue.getSnapshot().run;
    if (
      !monitorActivity ||
      (summary?.kind !== 'monitor' &&
        Object.values(summary?.wallets ?? {}).some(
          (state) => state.status === 'failed' || state.status === 'partial',
        ))
    )
      return;
    const now = Date.now();
    const lastCheck = (wallet: Wallet) =>
      Math.max(
        queue.attempted.get(wallet.id) ?? -Infinity,
        wallet.scannedAt ? Date.parse(wallet.scannedAt) || -Infinity : -Infinity,
      );
    const [due] = current.wallets.definitions
      .filter((wallet) => now - lastCheck(wallet) >= interval)
      .sort((a, b) => selectedFirst(a, b) || lastCheck(a) - lastCheck(b));
    const watchesDue =
      current.chainData.watchedAddresses.length > 0 &&
      now - (queue.attempted.get(WATCHED_ADDRESSES) ?? -Infinity) >= interval;
    if (due || watchesDue)
      void queue.scan('monitor', due ? [due.id] : [], { watchedAddresses: watchesDue });
  });
  const walletIds = core.activeWorkspace?.wallets.definitions.map((wallet) => wallet.id).join(',');
  const tick = Math.min(interval, MAX_TICK_MS);
  useEffect(() => {
    poll();
    const timer = setInterval(poll, tick);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [
    sessionScope,
    walletIds,
    automatic.walletId,
    automatic.ready,
    automatic.busy,
    monitorActivity,
    tick,
  ]);
  return {
    gapLimit,
    setGapLimit,
    addressesPerBranch,
    setAddressesPerBranch,
    monitorActivity,
    setMonitorActivity,
    refreshIntervalSeconds,
    setRefreshIntervalSeconds,
    run,
    coinChecks: snapshot.checks,
    refresh: snapshot.refresh,
    scan: {
      run: snapshot.run,
      pause: () => queue.pause(),
      resume: () => queue.resume(),
      cancel: () => queue.cancel(),
      retry: (walletId) => queue.retry(walletId),
      dismiss: () => queue.dismiss(),
    },
  };
}
