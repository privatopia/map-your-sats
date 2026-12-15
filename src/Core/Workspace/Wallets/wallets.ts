import { z } from 'zod';
const txid = z.string().regex(/^[0-9a-f]{64}$/);
const height = z.number().int().min(-1).max(0x7fffffff);
const timestamp = z.iso.datetime({ offset: true });
const derivationIndex = z.number().int().min(0).max(0x7fffffff);
import {
  addressToScript,
  addressToScriptHash,
  parseExtendedPublicKey,
  scriptHashHex,
  type Network,
  type ScriptType,
} from '../../Bitcoin/index';
import {
  LIQUID_SCRIPT_TYPES,
  MAX_CT_DESCRIPTOR_LENGTH,
  parseCtDescriptorText,
  type LiquidScriptType,
} from '../../Liquid/descriptor';
import { liquidNetworkFor } from '../../Liquid/network';
export interface DerivedAddress {
  address: string;
  scripthash: string;
  path: string;
  index: number;
  branch: 0 | 1;
}

export const MAX_WALLET_REVIEWS = 20_000;
export const MAX_WALLET_HISTORY_ENTRIES = 50_000;
/** Wallet names are also exchanged as BIP329 extended-public-key labels. */
export const MAX_WALLET_NAME_LENGTH = 255;
/** Per-branch ceiling for wallets with a recorded scan floor. Two branches stay within
 * the 10,000 addresses a wallet may hold; the workspace-wide 50,000 limit still applies. */
export const MAX_SCAN_FLOOR = 5_000;
/** Derived addresses across all wallets of a workspace. */
export const MAX_WORKSPACE_WALLET_ADDRESSES = 50_000;

export interface WalletReviewRecord {
  /** Absent on retained pre-goal acknowledgments. */
  kind?: 'annotation-goal' | 'finding';
  status: 'reviewed' | 'unknown' | 'later' | 'cannot-identify' | 'not-needed';
  at: string;
  evidence: string;
  /** Saved material support baseline for a retained pre-v8 finding assessment. */
  supportEvidence?: string;
}

export type WalletReviewRecords = Record<string, WalletReviewRecord>;

export const walletReviewsSchema = z
  .record(
    z.string().max(200),
    z
      .object({
        kind: z.enum(['annotation-goal', 'finding']).optional(),
        status: z.enum(['reviewed', 'unknown', 'later', 'cannot-identify', 'not-needed']),
        at: z.iso.datetime({ offset: true }),
        evidence: z.string().max(80),
        supportEvidence: z.string().max(80).optional(),
      })
      .refine(
        (record) =>
          record.kind === 'annotation-goal'
            ? ['cannot-identify', 'not-needed', 'later'].includes(record.status)
            : record.kind === 'finding'
              ? ['reviewed', 'later'].includes(record.status)
              : ['reviewed', 'unknown', 'later'].includes(record.status),
        'Review records must preserve the distinction between annotation dispositions and finding assessments.',
      ),
  )
  .refine(
    (value) => Object.keys(value).length <= MAX_WALLET_REVIEWS,
    `A workspace holds at most ${MAX_WALLET_REVIEWS.toLocaleString('en-US')} review decisions.`,
  );

export function assertWalletReviewBudget(value: unknown): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  if (Object.keys(value as object).length > MAX_WALLET_REVIEWS)
    throw new Error(
      `A workspace holds at most ${MAX_WALLET_REVIEWS.toLocaleString('en-US')} review decisions.`,
    );
}

/** Reject aggregate address history before document schema parsing expands untrusted records. */
export function assertWalletHistoryBudget(value: unknown): void {
  if (!Array.isArray(value)) return;
  let entries = 0;
  for (const wallet of value) {
    if (!wallet || typeof wallet !== 'object' || Array.isArray(wallet)) continue;
    const addresses = (wallet as { addresses?: unknown }).addresses;
    if (!Array.isArray(addresses)) continue;
    for (const address of addresses) {
      if (!address || typeof address !== 'object' || Array.isArray(address)) continue;
      const history = (address as { history?: unknown }).history;
      if (!Array.isArray(history)) continue;
      entries += history.length;
      if (entries > MAX_WALLET_HISTORY_ENTRIES)
        throw new Error(
          `A workspace holds at most ${MAX_WALLET_HISTORY_ENTRIES.toLocaleString('en-US')} wallet address history entries.`,
        );
    }
  }
}

/** A wallet binds a derivation to shared chain subjects and owns discovery coverage. */
export interface WalletAddress extends DerivedAddress {
  history?: { tx_hash: string; height: number }[];
}

/**
 * Where an extended public key sits below its master key, as an output descriptor's
 * `[fingerprint/path]` states it (version 11). Informative: derivation still starts at the key.
 */
export interface KeyOrigin {
  /** Master key fingerprint, 8 lowercase hex characters. */
  fingerprint: string;
  /** Path from the master key to this key without `m/`, hardened steps marked `'`, such as
   * `84'/0'/0'`; empty for a master key. Its length equals the key's depth and its last step
   * the key's child number. */
  path: string;
}

export interface Wallet {
  id: string;
  name: string;
  key: string;
  /** The key's origin from the descriptor or preset it was imported with (version 11). */
  origin?: KeyOrigin;
  /** The user confirmed that this key derives receive branch 0 and change branch 1 directly,
   * although its depth or child number is not that of an account key (decision D1: a master
   * key, or an unhardened key, imported through a descriptor or the explicit choice). Only
   * with this marker may a wallet hold such a key (version 11). */
  nonStandardKey?: true;
  /** Script type of receive branch 0, and of change branch 1 unless overridden. */
  scriptType: ScriptType;
  /** Change branch 1 script type when it differs from receive, as in LND's BIP0049Plus
   * hybrid account (nested receive, native change). Absent for ordinary wallets. */
  changeScriptType?: ScriptType;
  /** Addresses per branch to check on every refresh regardless of the gap limit, for
   * wallets known to skip indexes (for example LND's reported key counts plus margin).
   * Also raises the per-branch address limit to at most this value. */
  scanFloor?: { receive: number; change: number };
  color: string;
  addresses: WalletAddress[];
  scannedAt?: string;
  /** Completion of history, coin checks and any required analysis, distinct from scan time. */
  refreshedAt?: string;
  scanComplete?: boolean;
  scanLimit?: number;
  scanGap?: number;
  pendingTransactionIds?: string[];
  lastActivity?: {
    addedTransactionCount: number;
    refreshedTransactionCount: number;
    missingTransactionCount: number;
  };
  /** Addresses whose history exceeds the server's limit; their history was not read. */
  historyLimitAddresses?: string[];
}

const MAX_ORIGIN_DEPTH = 32;
const ORIGIN_STEP = /^(?:0|[1-9][0-9]{0,9})'?$/;

export const keyOriginSchema = z.object({
  fingerprint: z.string().regex(/^[0-9a-f]{8}$/),
  path: z
    .string()
    .max(MAX_ORIGIN_DEPTH * 12)
    .refine(
      (path) =>
        path === '' ||
        (path.split('/').length <= MAX_ORIGIN_DEPTH &&
          path
            .split('/')
            .every((step) => ORIGIN_STEP.test(step) && Number.parseInt(step, 10) < 0x80000000)),
      "Write a key origin path such as 84'/0'/0'.",
    ),
});

/** The child number of an origin path's last step, hardened steps offset by 2^31. */
function lastOriginStep(path: string): number | undefined {
  if (!path) return undefined;
  const step = path.slice(path.lastIndexOf('/') + 1);
  const index = Number.parseInt(step, 10);
  return step.endsWith("'") ? index + 0x80000000 : index;
}

/** An origin agrees with its key: as many steps as the key's depth, the last step is the key's
 * child number, and a master or depth-1 key carries the fingerprint it must have. */
export function assertKeyOrigin(origin: KeyOrigin, key: string, network: Network): void {
  const { node } = parseExtendedPublicKey(key, network);
  const steps = origin.path ? origin.path.split('/').length : 0;
  const fingerprint = (value: number) => value.toString(16).padStart(8, '0');
  if (
    steps !== node.depth ||
    (steps > 0 && lastOriginStep(origin.path) !== node.index) ||
    (node.depth === 0 && origin.fingerprint !== fingerprint(node.fingerprint)) ||
    (node.depth === 1 && origin.fingerprint !== fingerprint(node.parentFingerprint))
  )
    throw new Error('A key origin does not match its key.');
}

/** Fields every Bitcoin wallet kind keeps about its scans. */
const walletScanFields = {
  scannedAt: timestamp.optional(),
  refreshedAt: timestamp.optional(),
  scanComplete: z.boolean().optional(),
  pendingTransactionIds: z.array(txid).max(10000).optional(),
  lastActivity: z
    .object({
      addedTransactionCount: z.number().int().min(0).max(500),
      refreshedTransactionCount: z.number().int().min(0).max(500),
      missingTransactionCount: z.number().int().min(0).max(100_000_000),
    })
    .optional(),
  historyLimitAddresses: z.array(z.string().min(1).max(150)).max(2000).optional(),
};

const addressHistorySchema = z
  .array(z.object({ tx_hash: txid, height }))
  .max(10000)
  .optional();

const walletAddressSchema = z.object({
  address: z.string().min(1).max(150),
  scripthash: txid,
  path: z.string().max(100),
  index: derivationIndex,
  branch: z.union([z.literal(0), z.literal(1)]),
  history: addressHistorySchema,
});

const scanFloorSchema = z
  .object({
    receive: z.number().int().min(0).max(MAX_SCAN_FLOOR),
    change: z.number().int().min(0).max(MAX_SCAN_FLOOR),
  })
  .optional();

// Key order is the saved order of version 10 documents; fields added later go last.
const walletSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(MAX_WALLET_NAME_LENGTH),
  key: z.string().max(150),
  scriptType: z.enum(['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr']),
  changeScriptType: z.enum(['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr']).optional(),
  scanFloor: scanFloorSchema,
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  addresses: z.array(walletAddressSchema).max(10000),
  scannedAt: walletScanFields.scannedAt,
  refreshedAt: walletScanFields.refreshedAt,
  scanComplete: walletScanFields.scanComplete,
  scanLimit: z.number().int().min(1).max(0x80000000).optional(),
  scanGap: z.number().int().min(1).max(100).optional(),
  pendingTransactionIds: walletScanFields.pendingTransactionIds,
  lastActivity: walletScanFields.lastActivity,
  historyLimitAddresses: walletScanFields.historyLimitAddresses,
  origin: keyOriginSchema.optional(),
  nonStandardKey: z.literal(true).optional(),
});

/**
 * Multisig wallets (version 11): `wsh(sortedmulti(...))`, `sh(wsh(sortedmulti(...)))` and
 * `sh(sortedmulti(...))`, or `multi` in the descriptor's key order. Every cosigner key derives
 * receive branch 0 and change branch 1 directly, like a single-key wallet.
 */
export const MULTISIG_SCRIPT_TYPES = ['p2wsh', 'p2sh-p2wsh', 'p2sh'] as const;
export type MultisigScriptType = (typeof MULTISIG_SCRIPT_TYPES)[number];

export const MAX_MULTISIG_WALLETS = 20;
/** Keys per multisig script: 15 fit a P2SH redeem script, 20 is the witness script limit. */
export const MAX_MULTISIG_KEYS: Record<MultisigScriptType, number> = {
  p2wsh: 20,
  'p2sh-p2wsh': 20,
  p2sh: 15,
};

export interface MultisigCosigner {
  /** Extended public key in its neutral encoding (`xpub` on mainnet, `tpub` on testnet4). */
  key: string;
  origin?: KeyOrigin;
}

export interface MultisigWallet {
  id: string;
  name: string;
  color: string;
  scriptType: MultisigScriptType;
  /** Signatures required, 1 to the number of cosigners. */
  threshold: number;
  /** `sortedmulti` (true): public keys sorted per address (BIP67). `multi` (false): in
   * `cosigners` order. */
  sorted: boolean;
  /** In descriptor order; each key appears once. */
  cosigners: MultisigCosigner[];
  /** Derived addresses, `path` `account/<branch>/<index>` as for single-key wallets. */
  addresses: WalletAddress[];
  scanFloor?: { receive: number; change: number };
  scanLimit?: number;
  scanGap?: number;
  scannedAt?: string;
  refreshedAt?: string;
  scanComplete?: boolean;
  pendingTransactionIds?: string[];
  lastActivity?: Wallet['lastActivity'];
  historyLimitAddresses?: string[];
}

export const multisigWalletSchema: z.ZodType<MultisigWallet> = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(MAX_WALLET_NAME_LENGTH),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  scriptType: z.enum(MULTISIG_SCRIPT_TYPES),
  threshold: z.number().int().min(1).max(20),
  sorted: z.boolean(),
  cosigners: z
    .array(z.object({ key: z.string().max(150), origin: keyOriginSchema.optional() }))
    .min(1)
    .max(20),
  addresses: z.array(walletAddressSchema).max(10000),
  scanFloor: scanFloorSchema,
  scanLimit: z.number().int().min(1).max(0x80000000).optional(),
  scanGap: z.number().int().min(1).max(100).optional(),
  ...walletScanFields,
});

/**
 * Address-list wallets (version 11): addresses the user pasted, owned like a derived wallet's
 * (a sender can be chosen for their inflows), for wallets that export only addresses. Unlike
 * `annotations.ownWallets`, a list is a full wallet. Nothing is derived; scans read each
 * address's history.
 */
export const MAX_ADDRESS_SETS = 100;
/** Addresses per address-list wallet. */
export const MAX_ADDRESS_SET_ADDRESSES = 10_000;

export interface AddressSetAddress {
  address: string;
  /** Electrum script hash of the address's locking script. */
  scripthash: string;
  history?: { tx_hash: string; height: number }[];
}

export interface AddressSetWallet {
  id: string;
  name: string;
  color: string;
  /** In the order the user gave them; each address once. */
  addresses: AddressSetAddress[];
  scannedAt?: string;
  refreshedAt?: string;
  scanComplete?: boolean;
  pendingTransactionIds?: string[];
  lastActivity?: Wallet['lastActivity'];
  historyLimitAddresses?: string[];
}

export const addressSetWalletSchema: z.ZodType<AddressSetWallet> = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(MAX_WALLET_NAME_LENGTH),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  addresses: z
    .array(
      z.object({
        address: z.string().min(1).max(150),
        scripthash: txid,
        history: addressHistorySchema,
      }),
    )
    .min(1)
    .max(MAX_ADDRESS_SET_ADDRESSES),
  ...walletScanFields,
});

/** Count raw multisig and address-list wallets before schema allocation. Their addresses and
 * histories also count towards the workspace-wide wallet limits (`assertWorkspaceBudget`). */
export function assertMultisigAndAddressSetBudget(multisig: unknown, addressSets: unknown): void {
  if (Array.isArray(multisig) && multisig.length > MAX_MULTISIG_WALLETS)
    throw new Error(`Workspace supports at most ${MAX_MULTISIG_WALLETS} multisig wallets.`);
  if (Array.isArray(addressSets) && addressSets.length > MAX_ADDRESS_SETS)
    throw new Error(`Workspace supports at most ${MAX_ADDRESS_SETS} address-list wallets.`);
}

const MULTISIG_SCRIPT_SHAPES: Record<MultisigScriptType, RegExp> = {
  p2wsh: /^0020[0-9a-f]{64}$/,
  'p2sh-p2wsh': /^a914[0-9a-f]{40}87$/,
  p2sh: /^a914[0-9a-f]{40}87$/,
};

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * Cross-record rules for multisig wallets: a threshold the keys can meet, at most the keys the
 * script type allows, each cosigner key once, in its neutral encoding on this network, with an
 * origin that matches it; each slot once, path `account/<branch>/<index>`, and each address of
 * the script type and matching its script hash. That the addresses derive from the keys is
 * checked next to it in `validateWorkspace` (`verifyMultisigAddresses`), which keeps the
 * derivation code out of this module.
 */
export function validateMultisigWallets(
  wallets: readonly MultisigWallet[],
  network: Network,
): void {
  for (const wallet of wallets) {
    if (wallet.cosigners.length > MAX_MULTISIG_KEYS[wallet.scriptType])
      throw new Error('A multisig wallet has more keys than its script type allows.');
    if (wallet.threshold > wallet.cosigners.length)
      throw new Error('A multisig threshold cannot exceed its number of keys.');
    const keys = new Set<string>();
    for (const cosigner of wallet.cosigners) {
      const { encoding } = parseExtendedPublicKey(cosigner.key, network);
      if (encoding.script !== undefined)
        throw new Error('Save multisig keys in their xpub or tpub encoding.');
      if (keys.has(cosigner.key)) throw new Error('A multisig wallet lists a key twice.');
      keys.add(cosigner.key);
      if (cosigner.origin) assertKeyOrigin(cosigner.origin, cosigner.key, network);
    }
    const slots = new Set<string>();
    for (const address of wallet.addresses) {
      const slot = `${address.branch}/${address.index}`;
      if (slots.has(slot))
        throw new Error('Multisig wallet contains duplicate receive/change derivation indexes.');
      slots.add(slot);
      if (address.path !== `account/${slot}`)
        throw new Error('Multisig wallet address path does not match its branch and index.');
      if (
        !MULTISIG_SCRIPT_SHAPES[wallet.scriptType].test(
          hex(addressToScript(address.address, network)),
        )
      )
        throw new Error('Multisig wallet address does not match its script type.');
      if (addressToScriptHash(address.address, network) !== address.scripthash)
        throw new Error('Multisig wallet address does not match its script hash.');
    }
  }
}

/** Cross-record rules for address-list wallets: every address is valid on this network,
 * matches its script hash and belongs to one list only, once. */
export function validateAddressSets(sets: readonly AddressSetWallet[], network: Network): void {
  const seen = new Set<string>();
  for (const set of sets) {
    for (const entry of set.addresses) {
      if (addressToScriptHash(entry.address, network) !== entry.scripthash)
        throw new Error('Address-list wallet address does not match its script hash.');
      if (seen.has(entry.scripthash))
        throw new Error('An address belongs to at most one address-list wallet, once.');
      seen.add(entry.scripthash);
    }
  }
}

export const MAX_LIQUID_WALLETS = 20;
/** Derived scripts per Liquid wallet. */
export const MAX_LIQUID_WALLET_ADDRESSES = 10_000;
/** Derived scripts across all Liquid wallets of a workspace. */
export const MAX_WORKSPACE_LIQUID_ADDRESSES = 20_000;

/** One derived script of a Liquid wallet. Its history is `chainData.liquid.histories`. */
export interface LiquidWalletAddress {
  branch: 0 | 1;
  index: number;
  /** Output script, lowercase hex. */
  scriptPubKey: string;
  /** Electrum script hash of `scriptPubKey`. */
  scripthash: string;
  /** Confidential address. */
  address: string;
}

/**
 * A watch-only Liquid wallet (version 10) on the Liquid network paired with the workspace's
 * Bitcoin network. Its IDs share one space with Bitcoin wallets.
 *
 * `descriptor` contains the SLIP-77 master blinding key. It is saved here, inside the
 * encrypted workspace, and nowhere else: never in a request, log line, error message or
 * plain export.
 */
export interface LiquidWallet {
  id: string;
  name: string;
  color: string;
  /** Canonical CT descriptor text (`CtDescriptor.text`), without checksum. Secret. */
  descriptor: string;
  scriptType: LiquidScriptType;
  addresses: LiquidWalletAddress[];
  scannedAt?: string;
  refreshedAt?: string;
  scanComplete?: boolean;
  scanLimit?: number;
  scanGap?: number;
  /** Script hashes whose history exceeds the server's limit; their history was not read. */
  historyLimitScripts?: string[];
}

export const liquidWalletSchema: z.ZodType<LiquidWallet> = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(MAX_WALLET_NAME_LENGTH),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  descriptor: z.string().min(1).max(MAX_CT_DESCRIPTOR_LENGTH),
  scriptType: z.enum(LIQUID_SCRIPT_TYPES),
  addresses: z
    .array(
      z.object({
        branch: z.union([z.literal(0), z.literal(1)]),
        index: derivationIndex,
        scriptPubKey: z
          .string()
          .max(200)
          .regex(/^(?:[0-9a-f]{2})+$/),
        scripthash: txid,
        address: z
          .string()
          .min(1)
          .max(200)
          .regex(/^[0-9A-Za-z]+$/),
      }),
    )
    .max(MAX_LIQUID_WALLET_ADDRESSES),
  scannedAt: timestamp.optional(),
  refreshedAt: timestamp.optional(),
  scanComplete: z.boolean().optional(),
  scanLimit: z.number().int().min(1).max(0x80000000).optional(),
  scanGap: z.number().int().min(1).max(100).optional(),
  historyLimitScripts: z.array(txid).max(2000).optional(),
});

/** Count raw Liquid wallets and scripts before schema allocation. */
export function assertLiquidWalletBudget(value: unknown): void {
  if (!Array.isArray(value)) return;
  if (value.length > MAX_LIQUID_WALLETS)
    throw new Error(`Workspace supports at most ${MAX_LIQUID_WALLETS} Liquid wallets.`);
  let addresses = 0;
  for (const wallet of value) {
    if (!wallet || typeof wallet !== 'object' || Array.isArray(wallet)) continue;
    const list = (wallet as { addresses?: unknown }).addresses;
    if (Array.isArray(list)) addresses += list.length;
    if (addresses > MAX_WORKSPACE_LIQUID_ADDRESSES)
      throw new Error(
        `Workspace exceeds the ${MAX_WORKSPACE_LIQUID_ADDRESSES.toLocaleString('en-US')} Liquid address limit.`,
      );
  }
}

const LIQUID_SCRIPT_SHAPES: Record<LiquidScriptType, RegExp> = {
  elwpkh: /^0014[0-9a-f]{40}$/,
  'elsh-wpkh': /^a914[0-9a-f]{40}87$/,
};

/** Cross-record rules for Liquid wallets: the descriptor is an accepted watch-only form on the
 * paired Liquid network and saved canonically, each slot appears once and each script matches
 * its script hash and the descriptor's script type. Derivation from the key is not re-checked
 * here: that needs the Liquid primitives, which load only on demand. */
export function validateLiquidWallets(wallets: readonly LiquidWallet[], network: Network): void {
  const liquidNetwork = liquidNetworkFor(network);
  for (const wallet of wallets) {
    const descriptor = parseCtDescriptorText(wallet.descriptor, liquidNetwork);
    if (descriptor.text !== wallet.descriptor || descriptor.scriptType !== wallet.scriptType)
      throw new Error('Liquid wallet descriptor is not in its saved form.');
    const slots = new Set<string>();
    for (const address of wallet.addresses) {
      const slot = `${address.branch}/${address.index}`;
      if (slots.has(slot))
        throw new Error('Liquid wallet contains duplicate receive/change derivation indexes.');
      slots.add(slot);
      if (!LIQUID_SCRIPT_SHAPES[wallet.scriptType].test(address.scriptPubKey))
        throw new Error('Liquid wallet script does not match its script type.');
      if (scriptHashHex(address.scriptPubKey) !== address.scripthash)
        throw new Error('Liquid wallet script does not match its script hash.');
    }
  }
}

export const walletsSchema = z.object({
  definitions: z.array(walletSchema).max(100),
  reviews: walletReviewsSchema.optional(),
  liquid: z.array(liquidWalletSchema).max(MAX_LIQUID_WALLETS).optional(),
  multisig: z.array(multisigWalletSchema).max(MAX_MULTISIG_WALLETS).optional(),
  addressSets: z.array(addressSetWalletSchema).max(MAX_ADDRESS_SETS).optional(),
});
