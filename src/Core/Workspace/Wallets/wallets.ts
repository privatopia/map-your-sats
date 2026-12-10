import { z } from 'zod';
const txid = z.string().regex(/^[0-9a-f]{64}$/);
const height = z.number().int().min(-1).max(0x7fffffff);
const timestamp = z.iso.datetime({ offset: true });
const derivationIndex = z.number().int().min(0).max(0x7fffffff);
import { scriptHashHex, type Network, type ScriptType } from '../../Bitcoin/index';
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

export interface Wallet {
  id: string;
  name: string;
  key: string;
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

const walletSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(MAX_WALLET_NAME_LENGTH),
  key: z.string().max(150),
  scriptType: z.enum(['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr']),
  changeScriptType: z.enum(['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr']).optional(),
  scanFloor: z
    .object({
      receive: z.number().int().min(0).max(MAX_SCAN_FLOOR),
      change: z.number().int().min(0).max(MAX_SCAN_FLOOR),
    })
    .optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  addresses: z
    .array(
      z.object({
        address: z.string().min(1).max(150),
        scripthash: txid,
        path: z.string().max(100),
        index: derivationIndex,
        branch: z.union([z.literal(0), z.literal(1)]),
        history: z
          .array(z.object({ tx_hash: txid, height }))
          .max(10000)
          .optional(),
      }),
    )
    .max(10000),
  scannedAt: timestamp.optional(),
  refreshedAt: timestamp.optional(),
  scanComplete: z.boolean().optional(),
  scanLimit: z.number().int().min(1).max(0x80000000).optional(),
  scanGap: z.number().int().min(1).max(100).optional(),
  pendingTransactionIds: z.array(txid).max(10000).optional(),
  lastActivity: z
    .object({
      addedTransactionCount: z.number().int().min(0).max(500),
      refreshedTransactionCount: z.number().int().min(0).max(500),
      missingTransactionCount: z.number().int().min(0).max(100_000_000),
    })
    .optional(),
  historyLimitAddresses: z.array(z.string().min(1).max(150)).max(2000).optional(),
});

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
});
