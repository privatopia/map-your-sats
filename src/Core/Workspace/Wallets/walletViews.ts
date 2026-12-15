import { multisigPolicyKey } from './multisig';
import type { AddressSetWallet, MultisigWallet, Wallet, WalletAddress } from './wallets';

/**
 * One read-only view of every Bitcoin wallet kind (single-key, multisig, address list) for code
 * that only needs ownership: wallet matches, provenance, the sender picker, Flow lanes. Kept
 * apart from the scanning code so analysis workers do not load the chain clients.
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
