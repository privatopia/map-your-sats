import { parseExtendedPublicKey, type Network, type ScriptType } from '../../Bitcoin';
import { fetchHistory } from '../../ChainData/api';
import {
  deriveAddresses,
  deriveWalletAddresses,
  inspectExtendedPublicKey,
  LND_HYBRID_NESTED,
  walletScriptPolicyKey,
  type WalletScriptPolicy,
} from './walletDerivation';
import { containsPrivateMaterial, containsRawHexKey } from './privateMaterial';
import { MAX_WALLET_NAME_LENGTH, type Wallet } from './wallets';
import {
  descriptorWalletFields,
  looksLikeDescriptor,
  parseWalletDescriptor,
  WalletDescriptorError,
} from './descriptorImport';

/** One wallet line or BIP329 `xpub` record before validation. Text holding private material
 * is rejected whole before parsing; `privateKey` marks a key that validation found private. */
export interface BulkWalletEntry {
  line: number;
  name: string;
  key: string;
  scriptType?: ScriptType;
  /** Set only for a hybrid policy such as LND's m/49' account. */
  changeScriptType?: ScriptType;
  /** Set when the line held a descriptor: `key` is then the descriptor's wallet key, `origin`
   * its origin, and `nonStandardKey` marks a master or unhardened key. */
  fromDescriptor?: boolean;
  origin?: Wallet['origin'];
  nonStandardKey?: true;
  privateKey?: boolean;
  error?: string;
}

/** A validated entry. `fixedType` is the type the key encoding requires (ypub/zpub). */
export interface BulkWalletCandidate extends BulkWalletEntry {
  bip32Key?: string;
  fixedType?: ScriptType;
}

export const MAX_BULK_WALLET_ENTRIES = 100;
export const MAX_BULK_TEXT_BYTES = 5_000_000;
export const WALLET_SCRIPT_TYPES: readonly ScriptType[] = [
  'p2wpkh',
  'p2tr',
  'p2sh-p2wpkh',
  'p2pkh',
];

const typeAliases: Record<string, WalletScriptPolicy> = {
  legacy: { scriptType: 'p2pkh' },
  p2pkh: { scriptType: 'p2pkh' },
  nested: { scriptType: 'p2sh-p2wpkh' },
  'p2sh-p2wpkh': { scriptType: 'p2sh-p2wpkh' },
  segwit: { scriptType: 'p2wpkh' },
  p2wpkh: { scriptType: 'p2wpkh' },
  taproot: { scriptType: 'p2tr' },
  p2tr: { scriptType: 'p2tr' },
  hybrid: LND_HYBRID_NESTED,
  'lnd-hybrid': LND_HYBRID_NESTED,
};

/** Text holding private material. Nothing from it is imported or kept. */
export class BulkImportPrivateKeyError extends Error {
  constructor(source: 'text' | 'file') {
    super(`This ${source} contains a private key or seed phrase. Nothing was imported or kept.`);
    this.name = 'BulkImportPrivateKeyError';
  }
}

function checkSize(text: string) {
  if (new TextEncoder().encode(text).byteLength > MAX_BULK_TEXT_BYTES)
    throw new Error('The wallet list exceeds 5 MB.');
}

/** `;` separates fields except inside a descriptor's `<0;1>`. */
const SEMICOLON_FIELD = /;(?![^<>]*>)/;

/** Parse `Name | key`, `Name<TAB>key` or `Name;key`, with an optional third field for
 * the script type. The key may be a single-signature descriptor ending in `/<0;1>/*`.
 * Blank lines and lines starting with # are ignored. */
export function parseWalletLines(text: string): BulkWalletEntry[] {
  checkSize(text);
  if (containsPrivateMaterial(text)) throw new BulkImportPrivateKeyError('text');
  const entries: BulkWalletEntry[] = [];
  for (const [index, raw] of text.replace(/^﻿/, '').split(/\r?\n/).entries()) {
    const content = raw.trim();
    if (!content || content.startsWith('#')) continue;
    const line = index + 1;
    const separator = content.includes('\t') ? '\t' : content.includes('|') ? '|' : ';';
    const fields = content
      .split(separator === ';' ? SEMICOLON_FIELD : separator)
      .map((field) => field.trim());
    if (fields.length === 1) fields.unshift('');
    const [name, key, type, ...extra] = fields;
    const entry: BulkWalletEntry = { line, name: name.slice(0, MAX_WALLET_NAME_LENGTH), key };
    if (extra.length) entry.error = 'Use at most three fields: name, key and script type.';
    else if (type) {
      const policy = typeAliases[type.toLowerCase()];
      if (policy) {
        entry.scriptType = policy.scriptType;
        if (policy.changeScriptType) entry.changeScriptType = policy.changeScriptType;
      } else entry.error = `Unknown script type “${type.slice(0, 20)}”.`;
    }
    entries.push(entry);
  }
  return entries;
}

function originScriptType(origin: unknown): ScriptType | undefined {
  if (typeof origin !== 'string') return undefined;
  const match = /^\s*(sh\(wpkh|wpkh|pkh|tr)\(/.exec(origin);
  if (!match) return undefined;
  return ({ 'sh(wpkh': 'p2sh-p2wpkh', wpkh: 'p2wpkh', pkh: 'p2pkh', tr: 'p2tr' } as const)[
    match[1] as 'sh(wpkh' | 'wpkh' | 'pkh' | 'tr'
  ];
}

/** BIP329 types whose `ref` is a public transaction, output, address or public key reference. */
const PUBLIC_REFERENCE_TYPES = new Set(['tx', 'input', 'output', 'addr', 'pubkey']);

/** A 64-character hex key in any string of a BIP329 row, except public `ref` identifiers. */
function hasRawHexKey(row: unknown): boolean {
  const record =
    row && typeof row === 'object' && !Array.isArray(row) ? (row as Record<string, unknown>) : {};
  const publicRef = typeof record.type === 'string' && PUBLIC_REFERENCE_TYPES.has(record.type);
  const strings = (value: unknown): string[] =>
    typeof value === 'string'
      ? [value]
      : value && typeof value === 'object'
        ? Object.values(value).flatMap(strings)
        : [];
  const values =
    record === row
      ? Object.entries(record).flatMap(([field, value]) =>
          field === 'ref' && publicRef ? [] : strings(value),
        )
      : strings(row);
  return values.some(containsRawHexKey);
}

/** Take the `xpub` records of a BIP329 JSONL file; the label becomes the wallet name and
 * a descriptor `origin` such as `wpkh(...)` supplies the script type. */
export function parseBip329Wallets(content: string): {
  entries: BulkWalletEntry[];
  ignored: number;
} {
  checkSize(content);
  // Transaction and output references are 64-character hex, so raw hex keys are searched
  // in every other field below.
  if (containsPrivateMaterial(content, { rawHex: false }))
    throw new BulkImportPrivateKeyError('file');
  const entries: BulkWalletEntry[] = [];
  let ignored = 0;
  for (const [index, text] of content.replace(/^﻿/, '').split(/\r?\n/).entries()) {
    if (!text.trim()) continue;
    let row: unknown;
    try {
      row = JSON.parse(text);
    } catch {
      if (containsRawHexKey(text)) throw new BulkImportPrivateKeyError('file');
      ignored++;
      continue;
    }
    if (hasRawHexKey(row)) throw new BulkImportPrivateKeyError('file');
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      ignored++;
      continue;
    }
    const record = row as Record<string, unknown>;
    if (record.type !== 'xpub' || typeof record.ref !== 'string') {
      ignored++;
      continue;
    }
    const key = record.ref.trim();
    entries.push({
      line: index + 1,
      name:
        typeof record.label === 'string'
          ? record.label.trim().slice(0, MAX_WALLET_NAME_LENGTH)
          : '',
      key,
      scriptType: originScriptType(record.origin),
    });
  }
  return { entries, ignored };
}

/** Validate an entry's key for this network. Never throws. */
export function inspectBulkWalletEntry(
  entry: BulkWalletEntry,
  network: Network,
): BulkWalletCandidate {
  if (entry.privateKey || entry.error) return entry;
  if (!entry.key) return { ...entry, error: 'Missing extended public key.' };
  if (looksLikeDescriptor(entry.key)) return inspectDescriptorEntry(entry, network);
  try {
    const parsed = parseExtendedPublicKey(entry.key, network);
    const fixedType = inspectExtendedPublicKey(entry.key, network).suggestedScriptType;
    if (fixedType && entry.scriptType && fixedType !== entry.scriptType)
      return { ...entry, error: `${parsed.encoding.prefix} requires ${fixedType}.` };
    return {
      ...entry,
      bip32Key: parsed.bip32Key,
      fixedType,
      scriptType: entry.scriptType ?? fixedType,
    };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Invalid extended public key.';
    if (/private key/i.test(message))
      return { ...entry, key: '', privateKey: true, error: 'Private key rejected' };
    return { ...entry, error: message };
  }
}

/** A line holding a descriptor: the descriptor fixes the key and script type. */
function inspectDescriptorEntry(entry: BulkWalletEntry, network: Network): BulkWalletCandidate {
  try {
    const parsed = parseWalletDescriptor(entry.key, network);
    if (
      (entry.scriptType && entry.scriptType !== parsed.scriptType) ||
      entry.changeScriptType !== undefined
    )
      return { ...entry, key: '', error: 'The descriptor sets its own script type.' };
    const fields = descriptorWalletFields(parsed);
    return {
      ...entry,
      ...fields,
      fromDescriptor: true,
      bip32Key: parseExtendedPublicKey(fields.key, network).bip32Key,
      fixedType: fields.scriptType,
    };
  } catch (cause) {
    if (cause instanceof WalletDescriptorError && cause.code === 'private-key')
      return { ...entry, key: '', privateKey: true, error: 'Private key rejected' };
    return {
      ...entry,
      key: '',
      error: cause instanceof WalletDescriptorError ? cause.message : 'Invalid descriptor.',
    };
  }
}

/** Find the existing wallet with the same BIP32 key (in any encoding) and script type. */
export function createWalletKeyIndex(wallets: readonly Wallet[], network: Network) {
  const known = wallets.flatMap((wallet) => {
    try {
      return [{ wallet, bip32Key: parseExtendedPublicKey(wallet.key, network).bip32Key }];
    } catch {
      return [];
    }
  });
  return {
    /** Without a script policy, any wallet sharing the key matches. */
    find: (bip32Key: string, policy?: WalletScriptPolicy) =>
      known.find(
        (item) =>
          item.bip32Key === bip32Key &&
          (!policy || walletScriptPolicyKey(item.wallet) === walletScriptPolicyKey(policy)),
      )?.wallet,
  };
}

export function firstReceiveAddress(
  key: string,
  network: Network,
  scriptType: ScriptType,
  nonStandardKey?: true,
): string | undefined {
  try {
    return deriveWalletAddresses({ key, scriptType, nonStandardKey }, network, 0, 0, 1)[0].address;
  } catch {
    return undefined;
  }
}

export type HistoryLookup = (
  network: Network,
  scripthash: string,
  signal?: AbortSignal,
) => Promise<readonly unknown[]>;

/** Receive 0–1 and change 0 per script type: at most 12 lookups per key. */
const DETECTION_ADDRESSES: readonly { branch: 0 | 1; count: number }[] = [
  { branch: 0, count: 2 },
  { branch: 1, count: 1 },
];

/** Script types whose first receive or change addresses have on-chain history. */
export async function detectWalletScriptTypes(
  key: string,
  network: Network,
  options: { signal?: AbortSignal; lookup?: HistoryLookup } = {},
): Promise<ScriptType[]> {
  const lookup = options.lookup ?? fetchHistory;
  const found: ScriptType[] = [];
  for (const scriptType of WALLET_SCRIPT_TYPES) {
    options.signal?.throwIfAborted();
    const addresses = DETECTION_ADDRESSES.flatMap(({ branch, count }) =>
      deriveAddresses(key, network, scriptType, branch, 0, count),
    );
    const histories = await Promise.all(
      addresses.map((address) => lookup(network, address.scripthash, options.signal)),
    );
    if (histories.some((history) => history.length > 0)) found.push(scriptType);
  }
  return found;
}

export type ScriptTypeDecision =
  | { kind: 'detected'; scriptType: ScriptType }
  | { kind: 'ambiguous'; candidates: ScriptType[] }
  | { kind: 'no-activity' };

export function decideScriptType(found: readonly ScriptType[]): ScriptTypeDecision {
  if (found.length === 1) return { kind: 'detected', scriptType: found[0] };
  if (found.length > 1) return { kind: 'ambiguous', candidates: [...found] };
  return { kind: 'no-activity' };
}

export type BulkWalletStatus =
  | { kind: 'ready' }
  | { kind: 'needs-type' }
  | { kind: 'duplicate'; existing?: string; earlier?: string }
  | { kind: 'invalid'; message: string }
  | { kind: 'private-key' };

/** Row statuses in order; the first of several identical rows wins. */
export function bulkWalletStatuses(
  rows: readonly BulkWalletCandidate[],
  existing: readonly Wallet[],
  network: Network,
): BulkWalletStatus[] {
  const index = createWalletKeyIndex(existing, network);
  const seen = new Map<string, string>();
  return rows.map((row) => {
    if (row.privateKey) return { kind: 'private-key' };
    if (row.error || !row.bip32Key)
      return { kind: 'invalid', message: row.error ?? 'Invalid key.' };
    if (!row.name.trim()) return { kind: 'invalid', message: 'Enter a wallet name.' };
    if (!row.scriptType) return { kind: 'needs-type' };
    const policy = { scriptType: row.scriptType, changeScriptType: row.changeScriptType };
    const match = index.find(row.bip32Key, policy);
    if (match) return { kind: 'duplicate', existing: match.name };
    const identity = `${row.bip32Key}:${walletScriptPolicyKey(policy)}`;
    const earlier = seen.get(identity);
    if (earlier !== undefined) return { kind: 'duplicate', earlier };
    seen.set(identity, row.name.trim());
    return { kind: 'ready' };
  });
}
