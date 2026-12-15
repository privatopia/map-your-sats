import type { Network } from '../../Bitcoin/index';
import type { Transaction } from '../../ChainData';
import { deriveMultisigAddresses, verifyMultisigAddresses, type MultisigPolicy } from './multisig';
import type { MultisigImport } from './multisigImport';
import { MAX_ADDRESS_LIST_ADDRESSES, type AddressListEntry } from './addressList';
import { scanWalletAddresses, type WalletScanFields, type WalletScanOptions } from './scanning';
import type { Wallet, WalletAddress } from './wallets';

/**
 * Multisig and address-list wallets next to single-key wallets: their saved records, their
 * scans, and one read-only view of every Bitcoin wallet's addresses for code that only needs
 * ownership (wallet matches, provenance, the sender picker). The record shapes are those of the
 * version 11 workspace (`wallets.multisig`, `wallets.addressSets`).
 */

/** Scan bookkeeping shared by every Bitcoin wallet kind. */
type ScanFields = Pick<
  Wallet,
  | 'scannedAt'
  | 'refreshedAt'
  | 'scanComplete'
  | 'pendingTransactionIds'
  | 'lastActivity'
  | 'historyLimitAddresses'
>;

export interface MultisigWalletRecord extends MultisigPolicy, ScanFields {
  id: string;
  name: string;
  color: string;
  /** Derived addresses, `path` `account/<branch>/<index>`. */
  addresses: WalletAddress[];
  scanFloor?: { receive: number; change: number };
  scanLimit?: number;
  scanGap?: number;
}

export interface AddressSetEntry extends AddressListEntry {
  history?: { tx_hash: string; height: number }[];
}

export interface AddressSetRecord extends ScanFields {
  id: string;
  name: string;
  color: string;
  /** In the order the user gave them; each address once. */
  addresses: AddressSetEntry[];
}

export type BitcoinWalletKind = 'single-key' | 'multisig' | 'address-list';

/** The Bitcoin wallets of a workspace, version 11 lists optional. */
export interface BitcoinWalletLists {
  definitions: readonly Wallet[];
  multisig?: readonly MultisigWalletRecord[];
  addressSets?: readonly AddressSetRecord[];
}

/** A wallet's identity and addresses, whatever its kind. Address-list entries get the path
 * `list/<position>`, branch 0 and their position as index. */
export interface BitcoinWalletView {
  id: string;
  name: string;
  color: string;
  kind: BitcoinWalletKind;
  addresses: readonly WalletAddress[];
}

export function addressSetAddresses(set: Pick<AddressSetRecord, 'addresses'>): WalletAddress[] {
  return set.addresses.map((entry, index) => ({
    address: entry.address,
    scripthash: entry.scripthash,
    path: `list/${index}`,
    index,
    branch: 0,
    ...(entry.history ? { history: entry.history } : {}),
  }));
}

/** Every Bitcoin wallet as a view, single-key wallets first. Wallet IDs share one space. */
export function bitcoinWalletViews(wallets: BitcoinWalletLists): BitcoinWalletView[] {
  return [
    ...wallets.definitions.map((wallet) => ({
      id: wallet.id,
      name: wallet.name,
      color: wallet.color,
      kind: 'single-key' as const,
      addresses: wallet.addresses,
    })),
    ...(wallets.multisig ?? []).map((wallet) => ({
      id: wallet.id,
      name: wallet.name,
      color: wallet.color,
      kind: 'multisig' as const,
      addresses: wallet.addresses,
    })),
    ...(wallets.addressSets ?? []).map((set) => ({
      id: set.id,
      name: set.name,
      color: set.color,
      kind: 'address-list' as const,
      addresses: addressSetAddresses(set),
    })),
  ];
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
  fields: Pick<MultisigWalletRecord, 'id' | 'name' | 'color'> &
    Partial<Pick<MultisigWalletRecord, 'scanFloor'>>,
): MultisigWalletRecord {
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
  fields: Pick<AddressSetRecord, 'id' | 'name' | 'color'>,
): AddressSetRecord {
  if (addresses.length < 1 || addresses.length > MAX_ADDRESS_LIST_ADDRESSES)
    throw new Error(
      `An address-list wallet holds 1 to ${MAX_ADDRESS_LIST_ADDRESSES.toLocaleString('en-US')} addresses.`,
    );
  return {
    id: fields.id,
    name: fields.name,
    color: fields.color,
    addresses: addresses.map(({ address, scripthash }) => ({ address, scripthash })),
  };
}

/** Check a saved multisig wallet's addresses against its keys (workspace validation). */
export function verifyMultisigWallet(wallet: MultisigWalletRecord, network: Network): void {
  verifyMultisigAddresses(wallet, network, wallet.addresses);
}

/** Scan a multisig wallet like a single-key wallet: both branches up to the gap limit, raised
 * to the scan floor. */
export async function scanMultisigWallet(
  wallet: MultisigWalletRecord,
  network: Network,
  existing: Record<string, Transaction>,
  options: WalletScanOptions,
): Promise<{
  wallet: MultisigWalletRecord & WalletScanFields;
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
  set: AddressSetRecord,
  network: Network,
  existing: Record<string, Transaction>,
  options: WalletScanOptions,
): Promise<{ wallet: AddressSetRecord; transactions: Transaction[]; truncated: boolean }> {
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
