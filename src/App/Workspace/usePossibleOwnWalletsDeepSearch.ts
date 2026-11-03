import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { BUILD_MODE } from '../../buildMode';
import { decideOwnWallet } from '../../Core/Workspace/Annotations/ownWallets';
import type { PossibleOwnWallet } from '../../Core/Workspace/Provenance/possibleOwnWallets';
import type { DeepSearchOptions } from '../../Core/Workspace/Provenance/possibleOwnWalletsDeepSearchRecords';
import type { ChainDataAcquisition } from '../../Core/Workspace/Session/chainDataAcquisition';
import type { WorkspaceCore } from './workspaceCore';
import {
  PossibleOwnWalletDeepSearchJob,
  type DeepSearchJobSnapshot,
} from './Workbenches/Wallet/Provenance/possibleOwnWalletsDeepSearchJob';

export interface PossibleOwnWalletDeepSearchController {
  snapshot: DeepSearchJobSnapshot;
  /** The hosted browser-only build, which has no node to search. */
  hosted: boolean;
  /** Why a search cannot start now, or undefined when it can. */
  unavailableReason?: string;
  start: (options: DeepSearchOptions) => void;
  pause: () => void;
  resume: () => void;
  cancel: () => void;
  /**
   * Confirms a suggestion the deep search found and admits the transactions on its paths into
   * the workspace, together as one Undo step. False when the session did not accept it.
   */
  confirm: (cluster: PossibleOwnWallet, name?: string) => boolean;
}

interface Inputs {
  core: Pick<WorkspaceCore, 'workspaceId' | 'workspaces' | 'activeWorkspaceRef'>;
  transactions: ChainDataAcquisition;
  canLoadChainData: boolean;
  chainDataDisabledReason?: string;
}

/** One deep search job per unlocked session; a lock or workspace switch disposes it. */
export function usePossibleOwnWalletsDeepSearch({
  core,
  transactions,
  canLoadChainData,
  chainDataDisabledReason,
}: Inputs): PossibleOwnWalletDeepSearchController {
  const { workspaceId, workspaces, activeWorkspaceRef } = core;
  const sessionScope = workspaceId ? workspaces.getUnlocked(workspaceId)?.fetchScope : undefined;
  const job = useMemo(() => {
    void sessionScope;
    return new PossibleOwnWalletDeepSearchJob();
  }, [sessionScope]);
  useEffect(() => {
    job.activate();
    return () => job.dispose();
  }, [job]);
  const snapshot = useSyncExternalStore(job.subscribe, job.getSnapshot);
  useLayoutEffect(() => {
    const id = workspaceId;
    const scope = sessionScope;
    const session = () => (id ? workspaces.getUnlocked(id) : undefined);
    const isCurrent = () =>
      !!scope &&
      session()?.fetchScope === scope &&
      activeWorkspaceRef.current?.id === id &&
      !scope.closed;
    job.configure({
      isCurrent,
      workspace: () => (isCurrent() ? session()?.data : undefined),
      transport: {
        transaction: (txid, signal) => transactions.read.transaction(txid, signal, 'background'),
        spenders: (points, signal, wanted) =>
          transactions.read.indexedSpenders(points, signal, wanted),
      },
      commit: (update) => {
        const current = session();
        if (!isCurrent() || !current || current.locking) return false;
        current.edit(update, false);
        return true;
      },
    });
    job.restore();
  });

  const unavailableReason = BUILD_MODE.hosted
    ? 'Searching deeper needs your own Map Your Sats installation with a Bitcoin node.'
    : !canLoadChainData
      ? (chainDataDisabledReason ?? 'Connect to your node to search deeper.')
      : undefined;
  return {
    snapshot,
    hosted: BUILD_MODE.hosted,
    unavailableReason,
    start: (options) => {
      if (!unavailableReason) void job.start(options);
    },
    pause: () => job.pause(),
    resume: () => {
      if (!unavailableReason) void job.resume();
    },
    cancel: () => job.cancel(),
    confirm: (cluster, name) => {
      const session = workspaceId ? workspaces.getUnlocked(workspaceId) : undefined;
      if (!workspaceId || !session) return false;
      const kept = session.data.deepSearch?.transactions ?? {};
      const ids = [...new Set(cluster.paths.flatMap((path) => path.contextTransactionIds))];
      const admitted = ids.flatMap((txid) => (kept[txid] ? [kept[txid]] : []));
      return transactions.observe.transactions(workspaceId, admitted, {
        edit: (current) =>
          decideOwnWallet(current, { addresses: cluster.addresses, status: 'confirmed', name }),
      });
    },
  };
}
