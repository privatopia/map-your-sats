import type { Network } from '../../Bitcoin/index';
import type { Transaction } from '../../ChainData';
import {
  deriveMultisigAddresses,
  multisigPolicyKey,
  verifyMultisigAddresses,
  type MultisigPolicy,
} from './multisig';
import type { MultisigImport } from './multisigImport';
import type { AddressListEntry } from './addressList';
import { scanWalletAddresses, type WalletScanFields, type WalletScanOptions } from './scanning';
import { sameList, withScannedTransactions } from './walletActivity';
import {
  MAX_ADDRESS_SET_ADDRESSES,
  MAX_ADDRESS_SETS,
  MAX_MULTISIG_WALLETS,
  MAX_WORKSPACE_WALLET_ADDRESSES,
  type AddressSetWallet,
  type MultisigWallet,
  type Wallet,
  type WalletAddress,
} from './wallets';
import type { Workspace } from '../workspace';

/**
 * Multisig and address-list wallets next to single-key wallets: their saved records, their
 * scans, and one read-only view of every Bitcoin wallet's addresses for code that only needs
 * ownership (wallet matches, provenance, the sender picker). The record shapes are those of the
 * version 11 workspace (`wallets.multisig`, `wallets.addressSets`).
 */

export type BitcoinWalletKind = 'single-key' | 'multisig' | 'address-list';

/** The Bitcoin wallets of a workspace, version 11 lists optional. */
export interface BitcoinWalletLists {
  definitions: readonly Wallet[];
  multisig?: readonly MultisigWallet[];
  addressSets?: readonly AddressSetWallet[];
}

/** A wallet's identity, addresses and scan state, whatever its kind. Address-list entries get
 * the path `list/<position>`, branch 0 and their position as index. */
export interface BitcoinWalletView extends Pick<
  Wallet,
  'scannedAt' | 'refreshedAt' | 'scanComplete' | 'pendingTransactionIds' | 'historyLimitAddresses'
> {
  id: string;
  name: string;
  color: string;
  kind: BitcoinWalletKind;
  addresses: readonly WalletAddress[];
}

export function addressSetAddresses(set: Pick<AddressSetWallet, 'addresses'>): WalletAddress[] {
  return set.addresses.map((entry, index) => ({
    address: entry.address,
    scripthash: entry.scripthash,
    path: `list/${index}`,
    index,
    branch: 0,
    ...(entry.history ? { history: entry.history } : {}),
  }));
}

// Saved address lists are immutable, so each list's addresses are converted once.
const listAddresses = new WeakMap<readonly unknown[], WalletAddress[]>();

function viewOf(
  record: Wallet | MultisigWallet | AddressSetWallet,
  kind: BitcoinWalletKind,
): BitcoinWalletView {
  let addresses = record.addresses as WalletAddress[];
  if (kind === 'address-list') {
    const cached = listAddresses.get(record.addresses);
    addresses = cached ?? addressSetAddresses(record as AddressSetWallet);
    if (!cached) listAddresses.set(record.addresses, addresses);
  }
  return {
    id: record.id,
    name: record.name,
    color: record.color,
    kind,
    addresses,
    ...(record.scannedAt !== undefined && { scannedAt: record.scannedAt }),
    ...(record.refreshedAt !== undefined && { refreshedAt: record.refreshedAt }),
    ...(record.scanComplete !== undefined && { scanComplete: record.scanComplete }),
    ...(record.pendingTransactionIds && { pendingTransactionIds: record.pendingTransactionIds }),
    ...(record.historyLimitAddresses && { historyLimitAddresses: record.historyLimitAddresses }),
  };
}

/** Every Bitcoin wallet as a view, single-key wallets first. Wallet IDs share one space. */
export function bitcoinWalletViews(wallets: BitcoinWalletLists): BitcoinWalletView[] {
  return [
    ...wallets.definitions.map((wallet) => viewOf(wallet, 'single-key')),
    ...(wallets.multisig ?? []).map((wallet) => viewOf(wallet, 'multisig')),
    ...(wallets.addressSets ?? []).map((set) => viewOf(set, 'address-list')),
  ];
}

/** Whether the workspace has any Bitcoin wallet, of any kind. */
export function hasBitcoinWallets(wallets: BitcoinWalletLists): boolean {
  return !!(wallets.definitions.length || wallets.multisig?.length || wallets.addressSets?.length);
}

/** Total saved addresses of all Bitcoin wallets, for the workspace-wide address budget. */
export function bitcoinWalletAddressCount(wallets: BitcoinWalletLists): number {
  return (
    wallets.definitions.reduce((sum, wallet) => sum + wallet.addresses.length, 0) +
    (wallets.multisig ?? []).reduce((sum, wallet) => sum + wallet.addresses.length, 0) +
    (wallets.addressSets ?? []).reduce((sum, set) => sum + set.addresses.length, 0)
  );
}

/** A new multisig wallet from a parsed file or policy. Addresses come with the first scan, or
 * from `deriveUncheckedMultisigAddresses` where history cannot be loaded. */
export function createMultisigWallet(
  source: MultisigImport | MultisigPolicy,
  fields: Pick<MultisigWallet, 'id' | 'name' | 'color'> &
    Partial<Pick<MultisigWallet, 'scanFloor'>>,
): MultisigWallet {
  const policy = 'policy' in source ? source.policy : source;
  return {
    id: fields.id,
    name: fields.name,
    color: fields.color,
    scriptType: policy.scriptType,
    threshold: policy.threshold,
    sorted: policy.sorted,
    cosigners: policy.cosigners.map((cosigner) => ({
      key: cosigner.key,
      ...(cosigner.origin ? { origin: { ...cosigner.origin } } : {}),
    })),
    addresses: [],
    ...(fields.scanFloor ? { scanFloor: { ...fields.scanFloor } } : {}),
  };
}

/** A new address-list wallet from parsed addresses (`parseAddressList`). */
export function createAddressSetWallet(
  addresses: readonly AddressListEntry[],
  fields: Pick<AddressSetWallet, 'id' | 'name' | 'color'>,
): AddressSetWallet {
  if (addresses.length < 1 || addresses.length > MAX_ADDRESS_SET_ADDRESSES)
    throw new Error(
      `An address-list wallet holds 1 to ${MAX_ADDRESS_SET_ADDRESSES.toLocaleString('en-US')} addresses.`,
    );
  return {
    id: fields.id,
    name: fields.name,
    color: fields.color,
    addresses: addresses.map(({ address, scripthash }) => ({ address, scripthash })),
  };
}

/** Check a saved multisig wallet's addresses against its keys (workspace validation). */
export function verifyMultisigWallet(wallet: MultisigWallet, network: Network): void {
  verifyMultisigAddresses(wallet, network, wallet.addresses);
}

/** Scan a multisig wallet like a single-key wallet: both branches up to the gap limit, raised
 * to the scan floor. */
export async function scanMultisigWallet(
  wallet: MultisigWallet,
  network: Network,
  existing: Record<string, Transaction>,
  options: WalletScanOptions,
): Promise<{
  wallet: MultisigWallet & WalletScanFields;
  transactions: Transaction[];
  truncated: boolean;
}> {
  return scanWalletAddresses(
    wallet,
    network,
    existing,
    {
      derive: (branch, start, count) =>
        deriveMultisigAddresses(wallet, network, branch, start, count),
    },
    options,
  );
}

/**
 * Scan an address-list wallet: every address's history on each scan, no gap limit. `gap` and
 * `maxIndex` of the options are validated as for other wallets and otherwise unused.
 */
export async function scanAddressSetWallet(
  set: AddressSetWallet,
  network: Network,
  existing: Record<string, Transaction>,
  options: WalletScanOptions,
): Promise<{ wallet: AddressSetWallet; transactions: Transaction[]; truncated: boolean }> {
  const addresses = addressSetAddresses(set);
  const { addresses: _entries, ...rest } = set;
  const view = { ...rest, addresses };
  const result = await scanWalletAddresses(
    view,
    network,
    existing,
    {
      derive: (branch, start, count) =>
        branch === 0
          ? addresses
              .slice(start, start + count)
              .map(({ history: _history, ...address }) => address)
          : [],
      fixedLength: (branch) => (branch === 0 ? addresses.length : 0),
    },
    options,
  );
  const histories = new Map(
    result.wallet.addresses.map((address) => [address.scripthash, address.history]),
  );
  const { addresses: _scanned, scanLimit: _limit, scanGap: _gap, ...scanned } = result.wallet;
  return {
    wallet: {
      ...scanned,
      addresses: set.addresses.map(({ address, scripthash }) => {
        const history = histories.get(scripthash);
        return { address, scripthash, ...(history ? { history } : {}) };
      }),
    },
    transactions: result.transactions,
    truncated: result.truncated,
  };
}

/** A multisig or address-list wallet of the workspace with its kind, or undefined. */
export type WalletKindRecord =
  { kind: 'multisig'; wallet: MultisigWallet } | { kind: 'address-list'; wallet: AddressSetWallet };

export function findWalletKind(
  wallets: Pick<BitcoinWalletLists, 'multisig' | 'addressSets'>,
  walletId: string,
): WalletKindRecord | undefined {
  const multisig = wallets.multisig?.find((wallet) => wallet.id === walletId);
  if (multisig) return { kind: 'multisig', wallet: multisig };
  const set = wallets.addressSets?.find((wallet) => wallet.id === walletId);
  return set ? { kind: 'address-list', wallet: set } : undefined;
}

/** The same wallet in another snapshot: same ID and the same addresses to derive or list. */
export function sameWalletKindBinding(a: WalletKindRecord, b: WalletKindRecord): boolean {
  if (a.wallet.id !== b.wallet.id || a.kind !== b.kind) return false;
  if (a.kind === 'multisig')
    return multisigPolicyKey(a.wallet) === multisigPolicyKey(b.wallet as MultisigWallet);
  const other = (b.wallet as AddressSetWallet).addresses;
  return (
    a.wallet.addresses.length === other.length &&
    a.wallet.addresses.every((entry, index) => entry.scripthash === other[index].scripthash)
  );
}

/** Replace one multisig or address-list wallet; the workspace is unchanged without it. */
function updateWalletKind<T extends Workspace>(
  workspace: T,
  walletId: string,
  update: (record: WalletKindRecord) => MultisigWallet | AddressSetWallet | undefined,
): T {
  const found = findWalletKind(workspace.wallets, walletId);
  if (!found) return workspace;
  const next = update(found);
  if (next === found.wallet) return workspace;
  const key = found.kind === 'multisig' ? 'multisig' : 'addressSets';
  const list = (workspace.wallets[key] ?? []) as (MultisigWallet | AddressSetWallet)[];
  const kept = next
    ? list.map((wallet) => (wallet.id === walletId ? next : wallet))
    : list.filter((wallet) => wallet.id !== walletId);
  const { [key]: _list, ...others } = workspace.wallets;
  // Without any wallet of a kind left, its list goes, as before the first one.
  return {
    ...workspace,
    wallets: kept.length ? { ...others, [key]: kept } : others,
  };
}

/** Rename a wallet of any Bitcoin kind. */
export function renameBitcoinWallet<T extends Workspace>(
  workspace: T,
  walletId: string,
  name: string,
): T {
  const single = workspace.wallets.definitions.find((wallet) => wallet.id === walletId);
  if (single)
    return single.name === name
      ? workspace
      : {
          ...workspace,
          wallets: {
            ...workspace.wallets,
            definitions: workspace.wallets.definitions.map((wallet) =>
              wallet === single ? { ...wallet, name } : wallet,
            ),
          },
        };
  return updateWalletKind(workspace, walletId, ({ wallet }) =>
    wallet.name === name ? wallet : { ...wallet, name },
  );
}

/** Stop watching a multisig or address-list wallet. Its transactions stay loaded, as for a
 * removed single-key wallet; labels and links are human records and stay too. */
export function removeWalletKind<T extends Workspace>(workspace: T, walletId: string): T {
  return updateWalletKind(workspace, walletId, () => undefined);
}

/** Add a multisig or address-list wallet. Refused (unchanged workspace) when its ID is taken,
 * the same multisig policy or an address of the list is already watched, or the workspace
 * would exceed its wallet limits. */
export function addWalletKind<T extends Workspace>(
  workspace: T,
  record: WalletKindRecord,
): { workspace: T; error?: string } {
  const ids = new Set([
    ...bitcoinWalletViews(workspace.wallets).map((wallet) => wallet.id),
    ...(workspace.wallets.liquid ?? []).map((wallet) => wallet.id),
  ]);
  if (ids.has(record.wallet.id)) return { workspace, error: 'That wallet ID is already in use.' };
  if (record.kind === 'multisig') {
    const existing = workspace.wallets.multisig ?? [];
    if (existing.length >= MAX_MULTISIG_WALLETS)
      return {
        workspace,
        error: `A workspace holds at most ${MAX_MULTISIG_WALLETS} multisig wallets.`,
      };
    const policy = multisigPolicyKey(record.wallet);
    if (existing.some((wallet) => multisigPolicyKey(wallet) === policy))
      return { workspace, error: 'That wallet is already in this workspace.' };
  } else {
    const existing = workspace.wallets.addressSets ?? [];
    if (existing.length >= MAX_ADDRESS_SETS)
      return {
        workspace,
        error: `A workspace holds at most ${MAX_ADDRESS_SETS} address-list wallets.`,
      };
    const known = new Set(
      existing.flatMap((set) => set.addresses.map((entry) => entry.scripthash)),
    );
    if (record.wallet.addresses.some((entry) => known.has(entry.scripthash)))
      return { workspace, error: 'An address of this list is already in another address list.' };
  }
  if (
    bitcoinWalletAddressCount(workspace.wallets) + record.wallet.addresses.length >
    MAX_WORKSPACE_WALLET_ADDRESSES
  )
    return {
      workspace,
      error: `The workspace would exceed its ${MAX_WORKSPACE_WALLET_ADDRESSES.toLocaleString('en-US')} wallet address limit.`,
    };
  const key = record.kind === 'multisig' ? 'multisig' : 'addressSets';
  const list = (workspace.wallets[key] ?? []) as (MultisigWallet | AddressSetWallet)[];
  return {
    workspace: {
      ...workspace,
      wallets: { ...workspace.wallets, [key]: [...list, record.wallet] },
    },
  };
}

/** Merge a multisig or address-list scan into the latest workspace, like `applyWalletScan`:
 * only scan-owned fields, and nothing when the wallet was removed or replaced meanwhile. */
export function applyWalletKindScan(
  current: Workspace,
  scanned: WalletKindRecord,
  transactions: Transaction[],
): Workspace {
  const found = findWalletKind(current.wallets, scanned.wallet.id);
  if (!found || !sameWalletKindBinding(found, scanned)) return current;
  const promoted = withScannedTransactions(current, scanned.wallet.addresses, transactions);
  return updateWalletKind(promoted, scanned.wallet.id, ({ wallet }) => {
    const next = scanned.wallet;
    return {
      ...wallet,
      // Keep evidence identity for a check that found nothing new.
      addresses:
        JSON.stringify(wallet.addresses) === JSON.stringify(next.addresses)
          ? wallet.addresses
          : next.addresses,
      scannedAt: next.scannedAt,
      scanComplete: next.scanComplete,
      ...('scanLimit' in next && { scanLimit: next.scanLimit, scanGap: next.scanGap }),
      pendingTransactionIds: sameList(wallet.pendingTransactionIds, next.pendingTransactionIds)
        ? wallet.pendingTransactionIds
        : next.pendingTransactionIds,
      lastActivity: next.lastActivity,
      historyLimitAddresses: sameList(wallet.historyLimitAddresses, next.historyLimitAddresses)
        ? wallet.historyLimitAddresses
        : next.historyLimitAddresses,
    } as MultisigWallet | AddressSetWallet;
  });
}

/** Mark a wallet of any kind refreshed: history, coins and analysis are complete. */
export function markWalletKindRefreshed(
  workspace: Workspace,
  walletId: string,
  refreshedAt: string,
): Workspace {
  return updateWalletKind(workspace, walletId, ({ wallet }) => ({ ...wallet, refreshedAt }));
}
