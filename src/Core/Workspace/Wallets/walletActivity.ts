import { type Transaction, mergeTransactionObservations } from '../../ChainData';
import type { Wallet } from './wallets';
import type { Workspace } from '../workspace';

import { clearContextProvenance } from '../transactionContext';
import { sameWalletDerivation } from './walletDerivation';
import { findWalletKind, sameWalletKindBinding } from './walletViews';

/** Immutable wallet evidence used by analyses, excluding refresh/UI bookkeeping. */
export function walletEvidenceChanged(previous: Wallet[], next: Wallet[]): boolean {
  return (
    previous.length !== next.length ||
    previous.some((wallet, index) => {
      const other = next[index];
      return (
        wallet.id !== other.id ||
        wallet.key !== other.key ||
        wallet.name !== other.name ||
        !sameWalletDerivation(wallet, other) ||
        wallet.addresses !== other.addresses
      );
    })
  );
}

/** Same derivation slots, addresses and histories, in any order. A refresh that rechecks
 * only active addresses returns them in a different order than a full scan. */
export function sameWalletAddresses(
  previous: Wallet['addresses'],
  next: Wallet['addresses'],
): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  const bySlot = new Map(
    previous.map((address) => [`${address.branch}/${address.index}`, address]),
  );
  if (bySlot.size !== previous.length) return JSON.stringify(previous) === JSON.stringify(next);
  return next.every((address) => {
    const other = bySlot.get(`${address.branch}/${address.index}`);
    return (
      !!other &&
      other.address === address.address &&
      other.scripthash === address.scripthash &&
      other.path === address.path &&
      JSON.stringify(other.history) === JSON.stringify(address.history)
    );
  });
}

export const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/** Accept a scan's transactions into the latest workspace and promote those its addresses'
 * histories list out of automatic context. Shared by every Bitcoin wallet kind. */
export function withScannedTransactions(
  current: Workspace,
  addresses: readonly Pick<Wallet['addresses'][number], 'history'>[],
  transactions: Transaction[],
): Workspace {
  let mergedTransactions = current.chainData.transactions;
  for (const transaction of transactions) {
    const previous = current.chainData.transactions[transaction.txid];
    const merged = mergeTransactionObservations(previous, transaction, current.network);
    // Parsed transaction records are plain JSON. Include every field so future
    // script/raw metadata changes cannot accidentally keep an old finding valid.
    if (previous && JSON.stringify(previous) === JSON.stringify(merged)) continue;
    if (mergedTransactions === current.chainData.transactions)
      mergedTransactions = { ...current.chainData.transactions };
    mergedTransactions[transaction.txid] = merged;
  }
  // Quiet checks may reuse confirmed transactions without returning downloads.
  // Promote only records observed in this wallet's histories, never unrelated parents.
  const discoveredIds = new Set(transactions.map((transaction) => transaction.txid));
  if (current.view.inputContext || current.chainData.contextTransactionIds?.length)
    for (const address of addresses)
      for (const item of address.history ?? [])
        if (current.chainData.transactions[item.tx_hash]) discoveredIds.add(item.tx_hash);
  const promoted = clearContextProvenance(current, discoveredIds);
  return {
    ...promoted,
    chainData: { ...promoted.chainData, transactions: mergedTransactions },
  };
}

/** Merge only scan-owned fields into the latest workspace, preserving edits made during I/O. */
export function applyWalletScan(
  current: Workspace,
  scanned: Wallet,
  transactions: Transaction[],
): Workspace {
  // A deleted wallet must not be resurrected by a late result.
  if (
    !current.wallets.definitions.some(
      (wallet) => wallet.id === scanned.id && sameWalletDerivation(wallet, scanned),
    )
  )
    return current;
  const promoted = withScannedTransactions(current, scanned.addresses, transactions);
  return {
    ...promoted,
    wallets: {
      ...promoted.wallets,
      definitions: current.wallets.definitions.map((wallet) => {
        if (wallet.id !== scanned.id) return wallet;
        return {
          ...wallet,
          // Preserve evidence identity for a quiet check, including histories and
          // derivation bindings. Refresh timing and queues are separate metadata.
          addresses: sameWalletAddresses(wallet.addresses, scanned.addresses)
            ? wallet.addresses
            : scanned.addresses,
          scannedAt: scanned.scannedAt,
          scanComplete: scanned.scanComplete,
          scanLimit: scanned.scanLimit,
          scanGap: scanned.scanGap,
          pendingTransactionIds: sameList(
            wallet.pendingTransactionIds,
            scanned.pendingTransactionIds,
          )
            ? wallet.pendingTransactionIds
            : scanned.pendingTransactionIds,
          lastActivity: scanned.lastActivity,
          historyLimitAddresses: sameList(
            wallet.historyLimitAddresses,
            scanned.historyLimitAddresses,
          )
            ? wallet.historyLimitAddresses
            : scanned.historyLimitAddresses,
        };
      }),
    },
  };
}

/** Refresh a retained undo snapshot with the latest scan-owned metadata.
 * Undo may restore user edits (names, colors, tags, annotations, views) but must
 * not roll back scan timestamps, bounds or work queues. Wallet membership stays
 * with the snapshot so an explicit Undo can still restore a user-deleted wallet. */
export function carryScanMetadata(snapshot: Workspace, latest: Workspace): Workspace {
  const latestById = new Map(latest.wallets.definitions.map((wallet) => [wallet.id, wallet]));
  let changed = false;
  const wallets = snapshot.wallets.definitions.map((wallet) => {
    const current = latestById.get(wallet.id);
    if (!current || !sameWalletDerivation(current, wallet)) return wallet;
    if (
      wallet.scannedAt === current.scannedAt &&
      wallet.refreshedAt === current.refreshedAt &&
      wallet.scanComplete === current.scanComplete &&
      wallet.scanLimit === current.scanLimit &&
      wallet.scanGap === current.scanGap &&
      wallet.pendingTransactionIds === current.pendingTransactionIds &&
      wallet.lastActivity === current.lastActivity &&
      wallet.historyLimitAddresses === current.historyLimitAddresses
    )
      return wallet;
    changed = true;
    return {
      ...wallet,
      scannedAt: current.scannedAt,
      refreshedAt: current.refreshedAt,
      scanComplete: current.scanComplete,
      scanLimit: current.scanLimit,
      scanGap: current.scanGap,
      pendingTransactionIds: current.pendingTransactionIds,
      lastActivity: current.lastActivity,
      historyLimitAddresses: current.historyLimitAddresses,
    };
  });
  const multisig = carryKindScanMetadata(snapshot, latest, 'multisig');
  const addressSets = carryKindScanMetadata(snapshot, latest, 'addressSets');
  if (
    !changed &&
    multisig === snapshot.wallets.multisig &&
    addressSets === snapshot.wallets.addressSets
  )
    return snapshot;
  return {
    ...snapshot,
    wallets: {
      ...snapshot.wallets,
      definitions: changed ? wallets : snapshot.wallets.definitions,
      ...(multisig && { multisig }),
      ...(addressSets && { addressSets }),
    },
  };
}

const KIND_SCAN_FIELDS = [
  'scannedAt',
  'refreshedAt',
  'scanComplete',
  'scanLimit',
  'scanGap',
  'pendingTransactionIds',
  'lastActivity',
  'historyLimitAddresses',
] as const;

/** The same scan-owned fields for multisig and address-list wallets the snapshot still holds
 * with the same keys or list. */
function carryKindScanMetadata<K extends 'multisig' | 'addressSets'>(
  snapshot: Workspace,
  latest: Workspace,
  key: K,
): Workspace['wallets'][K] {
  const list = snapshot.wallets[key];
  if (!list || snapshot.wallets[key] === latest.wallets[key]) return list;
  let changed = false;
  const next = list.map((wallet) => {
    const own = findWalletKind(snapshot.wallets, wallet.id);
    const current = findWalletKind(latest.wallets, wallet.id);
    if (!own || !current || !sameWalletKindBinding(current, own)) return wallet;
    const from = current.wallet as unknown as Record<string, unknown>;
    const to = wallet as unknown as Record<string, unknown>;
    if (KIND_SCAN_FIELDS.every((field) => to[field] === from[field])) return wallet;
    changed = true;
    const result: Record<string, unknown> = { ...wallet };
    for (const field of KIND_SCAN_FIELDS) {
      if (from[field] === undefined) delete result[field];
      else result[field] = from[field];
    }
    return result as unknown as typeof wallet;
  });
  return (changed ? next : list) as Workspace['wallets'][K];
}

export function walletCheckAge(scannedAt?: string, now = Date.now()): string {
  if (!scannedAt) return 'Not checked yet';
  const minutes = Math.max(0, Math.floor((now - Date.parse(scannedAt)) / 60_000));
  if (minutes < 1) return 'Checked just now';
  if (minutes < 60) return `Checked ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Checked ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return `Checked ${days} ${days === 1 ? 'day' : 'days'} ago`;
}

export function walletActivitySummary(wallet: Wallet): string {
  const activity = wallet.lastActivity;
  if (!activity) return 'Refresh to check for new transactions.';
  return `${activity.addedTransactionCount} added to workspace · ${activity.refreshedTransactionCount} ${activity.refreshedTransactionCount === 1 ? 'transaction' : 'transactions'} refreshed`;
}
