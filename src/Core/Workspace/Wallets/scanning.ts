import { MAX_SCAN_FLOOR, type DerivedAddress, type Wallet } from './wallets';
import { deriveWalletAddresses } from './walletDerivation';
import type { Network } from '../../Bitcoin';
import { type Transaction, withHistoryHeight } from '../../ChainData';

import {
  classifyRpcFailure,
  fetchHistory,
  fetchTransaction,
  historyObservationNow,
  mapLimit,
  MAX_SCAN_TRANSACTIONS,
  type ScanProgress,
} from '../../ChainData/api';
import {
  TRANSACTION_BATCH_CONCURRENCY,
  transactionScheduler,
  type TransactionFetchHints,
} from '../../ChainData/transactionScheduler';
function createAsyncLimiter(limit: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const pump = () => {
    while (active < limit) {
      const run = queue.shift();
      if (!run) return;
      run();
    }
  };
  return function runLimited<R>(fn: () => Promise<R>, signal?: AbortSignal): Promise<R> {
    signal?.throwIfAborted();
    return new Promise<R>((resolve, reject) => {
      let queued = true;
      const run = () => {
        queued = false;
        signal?.removeEventListener('abort', abortQueued);
        active++;
        Promise.resolve()
          .then(() => {
            signal?.throwIfAborted();
            return fn();
          })
          .then(resolve, reject)
          .finally(() => {
            active--;
            pump();
          });
      };
      const abortQueued = () => {
        if (!queued) return;
        queued = false;
        const index = queue.indexOf(run);
        if (index >= 0) queue.splice(index, 1);
        reject(signal?.reason ?? new DOMException('Request cancelled.', 'AbortError'));
      };
      if (active < limit) run();
      else {
        queue.push(run);
        signal?.addEventListener('abort', abortQueued, { once: true });
      }
    });
  };
}

/** Addresses this wallet must check on a branch regardless of the gap limit. */
export function walletScanFloor(wallet: Pick<Wallet, 'scanFloor'>, branch: 0 | 1): number {
  const floor = branch === 0 ? wallet.scanFloor?.receive : wallet.scanFloor?.change;
  return Math.min(MAX_SCAN_FLOOR, Math.max(0, Math.floor(floor ?? 0)));
}

/** The per-branch address limit: the session limit, raised to the wallet's scan floor. */
export function walletBranchLimit(
  wallet: Pick<Wallet, 'scanFloor'>,
  branch: 0 | 1,
  maxIndex: number,
): number {
  return Math.max(maxIndex, walletScanFloor(wallet, branch));
}

export interface WalletScanOptions {
  gap: number;
  maxIndex: number;
  signal?: AbortSignal;
  onProgress?: (p: ScanProgress) => void;
  fetchHints?: TransactionFetchHints;
  /** Recheck only addresses with history and the gap after the last used one.
   * Unused addresses below it keep their saved empty history. */
  activeOnly?: boolean;
}

/** How a wallet's addresses come about: derived per branch, or a fixed list per branch. */
export interface WalletScanDerivation {
  derive(branch: 0 | 1, start: number, count: number): DerivedAddress[];
  /** A fixed list (address-list wallets): the branch holds exactly this many addresses and
   * every one is checked on each scan, without gap limit, floor or session limit. */
  fixedLength?(branch: 0 | 1): number;
}

/** The fields a scan reads from any Bitcoin wallet kind. */
export type ScannableWallet = Pick<
  Wallet,
  'name' | 'addresses' | 'scanFloor' | 'pendingTransactionIds' | 'historyLimitAddresses'
>;

/** The fields a scan writes. */
export type WalletScanFields = Required<
  Pick<
    Wallet,
    | 'addresses'
    | 'scannedAt'
    | 'scanComplete'
    | 'scanLimit'
    | 'scanGap'
    | 'pendingTransactionIds'
    | 'lastActivity'
  >
> &
  Pick<Wallet, 'historyLimitAddresses'>;

export async function scanWallet(
  wallet: Wallet,
  network: Network,
  existing: Record<string, Transaction>,
  options: WalletScanOptions,
): Promise<{
  wallet: Wallet;
  transactions: Transaction[];
  truncated: boolean;
}> {
  return scanWalletAddresses(
    wallet,
    network,
    existing,
    {
      derive: (branch, start, count) =>
        deriveWalletAddresses(wallet, network, branch, start, count),
    },
    options,
  );
}

/** Scan any Bitcoin wallet kind whose addresses `derivation` supplies. */
export async function scanWalletAddresses<W extends ScannableWallet>(
  wallet: W,
  network: Network,
  existing: Record<string, Transaction>,
  derivation: WalletScanDerivation,
  options: WalletScanOptions,
): Promise<{
  wallet: W & WalletScanFields;
  transactions: Transaction[];
  truncated: boolean;
}> {
  if (
    !Number.isInteger(options.gap) ||
    options.gap < 1 ||
    options.gap > 100 ||
    !Number.isInteger(options.maxIndex) ||
    options.maxIndex < 1 ||
    options.maxIndex > 1000
  )
    throw new Error(
      'Use a gap between 1 and 100 and an address limit between 1 and 1,000 per branch.',
    );
  const fetchHints: TransactionFetchHints = {
    ...options.fetchHints,
    priority: 'background',
    observation: {},
  };
  const scanController = new AbortController();
  const fetchScope = fetchHints.scope ?? transactionScheduler.standalone;
  fetchScope.beginObservation(fetchHints.observation!);
  const scanSignal = options.signal
    ? AbortSignal.any([options.signal, scanController.signal, fetchScope.signal])
    : AbortSignal.any([scanController.signal, fetchScope.signal]);
  const limitHistoryFetch = createAsyncLimiter(4);
  const progressHistoryIds = new Set<string>();
  const previousBySlot = new Map(wallet.addresses.map((a) => [`${a.branch}/${a.index}`, a]));
  const historyLimitAddresses = new Set<string>();
  // An address over the server's history limit is skipped and reported, not a failed scan.
  // It is certainly used, so it closes the gap like any address with history.
  const readHistory = (address: string, scripthash: string) =>
    limitHistoryFetch(
      () =>
        fetchHistory(network, scripthash, scanSignal).catch((error: unknown) => {
          scanSignal.throwIfAborted();
          if (classifyRpcFailure(error) !== 'history-limit') throw error;
          historyLimitAddresses.add(address);
          return undefined;
        }),
      scanSignal,
    );
  let checked = 0;
  const scanBranch = async (
    branch: 0 | 1,
  ): Promise<{ addresses: Wallet['addresses']; complete: boolean }> => {
    const branchAddresses: Wallet['addresses'] = [];
    let gap = 0;
    let index = 0;
    const fixed = derivation.fixedLength?.(branch);
    const floor = fixed ?? walletScanFloor(wallet, branch);
    const limit = fixed ?? walletBranchLimit(wallet, branch, options.maxIndex);
    const knownUsed = Math.max(
      -1,
      ...wallet.addresses
        .filter((a) => a.branch === branch && a.history?.length)
        .map((a) => a.index),
    );
    const unfinished = () =>
      fixed !== undefined
        ? index < limit
        : gap < options.gap || index <= knownUsed || index < floor;
    while (index < limit && unfinished()) {
      scanSignal.throwIfAborted();
      const size = Math.min(10, limit - index);
      const derived = derivation.derive(branch, index, size);
      const histories = await Promise.all(
        derived.map((d) => {
          const previous = previousBySlot.get(`${branch}/${d.index}`);
          // Saved empty history below the last used address is kept as observed.
          if (
            options.activeOnly &&
            fixed === undefined &&
            d.index <= knownUsed &&
            previous?.address === d.address &&
            previous.history &&
            !previous.history.length
          )
            return null;
          return readHistory(d.address, d.scripthash);
        }),
      );
      for (let i = 0; i < derived.length; i++) {
        const history = histories[i];
        if (history === null) continue;
        if (history === undefined) {
          const previous = previousBySlot.get(`${branch}/${derived[i].index}`);
          branchAddresses.push({
            ...derived[i],
            ...(previous?.address === derived[i].address && previous.history
              ? { history: previous.history }
              : {}),
          });
          gap = 0;
          checked++;
          continue;
        }
        branchAddresses.push({ ...derived[i], history });
        gap = history.length ? 0 : gap + 1;
        for (const h of history) {
          progressHistoryIds.add(h.tx_hash);
        }
        checked++;
      }
      index += size;
      options.onProgress?.({
        done: checked,
        transactions: progressHistoryIds.size,
        message: `${wallet.name}: checked ${checked} addresses · ${progressHistoryIds.size} transactions`,
      });
    }
    return {
      addresses: branchAddresses,
      complete: !unfinished(),
    };
  };
  const branchPromises = ([0, 1] as const).map((branch) =>
    scanBranch(branch).catch((error: unknown) => {
      scanController.abort();
      throw error;
    }),
  );
  let branchResults: Awaited<ReturnType<typeof scanBranch>>[];
  try {
    branchResults = await Promise.all(branchPromises);
  } catch (error) {
    scanController.abort();
    await Promise.allSettled(branchPromises);
    throw error;
  }
  const skipped = new Set(historyLimitAddresses);
  const addresses = branchResults.flatMap((result) => result.addresses);
  const historyObservation = historyObservationNow();
  const complete = branchResults.every((result) => result.complete);
  const historyIds = new Set<string>();
  const heights = new Map<string, number>();
  for (const address of addresses) {
    if (skipped.has(address.address)) continue;
    for (const h of address.history ?? []) {
      historyIds.add(h.tx_hash);
      heights.set(h.tx_hash, h.height);
    }
  }
  const oldHeights = new Map(
    wallet.addresses.flatMap((a) => (a.history ?? []).map((h) => [h.tx_hash, h.height] as const)),
  );
  const scannedSlots = new Set(addresses.map((a) => `${a.branch}/${a.index}`));
  const retainedAddresses = wallet.addresses.filter(
    (a) => !scannedSlots.has(`${a.branch}/${a.index}`),
  );
  // A smaller scan bound cannot establish that an older, unvisited address
  // lost its history. Preserve its queued lookups instead of dropping them.
  const relevantHistoryIds = new Set([
    ...historyIds,
    ...[...retainedAddresses, ...addresses.filter((a) => skipped.has(a.address))].flatMap((a) =>
      (a.history ?? []).map((h) => h.tx_hash),
    ),
  ]);
  const allIds = [...historyIds];
  // Saved history heights advance even when the fetch budget is exhausted.
  // Carry that skipped work explicitly, and rotate it ahead of recurring
  // unconfirmed refreshes so a busy mempool cannot starve discovery forever.
  const pending = [
    ...new Set([
      ...(wallet.pendingTransactionIds ?? []).filter((id) => relevantHistoryIds.has(id)),
      ...allIds.filter((id) => !existing[id]),
      ...allIds.filter(
        (id) =>
          existing[id] &&
          ((existing[id].status?.blockHeight === undefined &&
            (existing[id].status?.confirmations ?? 0) <= 0) ||
            (existing[id].status?.blockHeight !== undefined &&
              existing[id].status?.blockHeight !== heights.get(id)) ||
            heights.get(id) !== oldHeights.get(id) ||
            (heights.get(id) ?? 0) <= 0),
      ),
    ]),
  ];
  if (pending.length - MAX_SCAN_TRANSACTIONS > 10000) {
    throw new Error(
      'Scan exceeds the 10,000 pending transaction limit. Reduce scan bounds or use separate workspaces.',
    );
  }
  const toLoad = pending.slice(0, MAX_SCAN_TRANSACTIONS);
  let loaded = 0;
  const transactions = await mapLimit(toLoad, TRANSACTION_BATCH_CONCURRENCY, async (id) => {
    const tx = await fetchTransaction(network, id, options.signal, heights.get(id), fetchHints);
    options.onProgress?.({
      done: checked,
      transactions: historyIds.size,
      message: `${wallet.name}: loading transactions ${++loaded}/${toLoad.length}`,
    });
    return tx;
  });
  // Downloads are bounded by MAX_SCAN_TRANSACTIONS; observation-only updates below are not,
  // so the activity summary counts downloads only and always fits the saved record.
  const loadedCount = transactions.length;
  const pendingSet = new Set(pending);
  for (const id of allIds) {
    if (!existing[id] || pendingSet.has(id)) continue;
    const observed = fetchScope.markObservation(
      withHistoryHeight(existing[id], heights.get(id)!, historyObservation),
      fetchHints.observation!,
    );
    if (observed !== existing[id]) transactions.push(observed);
  }
  const truncated = pending.length > MAX_SCAN_TRANSACTIONS;
  options.signal?.throwIfAborted();
  const addedTransactionCount = transactions.filter((tx) => !existing[tx.txid]).length;
  // Absence from a refreshed history is an observation, not authorization to
  // erase the user's graph or conclude that an output is unspent.
  const missingTransactionCount = [...oldHeights.keys()].filter(
    (id) => !relevantHistoryIds.has(id),
  ).length;
  const { historyLimitAddresses: _previousLimit, ...unchanged } = wallet;
  return {
    wallet: {
      ...(unchanged as W),
      ...(skipped.size ? { historyLimitAddresses: [...skipped].sort() } : {}),
      addresses: [...addresses, ...retainedAddresses],
      scannedAt: new Date().toISOString(),
      scanComplete: complete && !truncated,
      scanLimit: options.maxIndex,
      scanGap: options.gap,
      pendingTransactionIds: pending.slice(MAX_SCAN_TRANSACTIONS),
      lastActivity: {
        addedTransactionCount,
        refreshedTransactionCount: loadedCount - addedTransactionCount,
        missingTransactionCount,
      },
    },
    transactions,
    truncated,
  };
}
