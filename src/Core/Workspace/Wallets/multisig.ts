import { HDKey } from '@scure/bip32';
import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { concatBytes } from '@noble/hashes/utils.js';
import {
  bitcoinNetwork,
  derivePublicChild,
  parseExtendedPublicKey,
  scriptHash,
  scriptToAddress,
  type Network,
} from '../../Bitcoin/index';
import type { DerivedAddress } from './wallets';

/**
 * Watch-only multisig wallets: `wsh(sortedmulti(...))`, `sh(wsh(sortedmulti(...)))`,
 * `sh(sortedmulti(...))` and the unsorted `multi` forms, over extended public keys. Every cosigner
 * key derives receive branch 0 and change branch 1 directly (`key/<0;1>/*`); the key's origin
 * (fingerprint and path) is metadata only. Nothing here handles private keys.
 */

export const MULTISIG_SCRIPT_TYPES = ['p2wsh', 'p2sh-p2wsh', 'p2sh'] as const;
export type MultisigScriptType = (typeof MULTISIG_SCRIPT_TYPES)[number];

/** Keys per multisig script: 15 fit a P2SH redeem script, 20 is the CHECKMULTISIG limit. */
export const MAX_MULTISIG_KEYS: Record<MultisigScriptType, number> = {
  p2wsh: 20,
  'p2sh-p2wsh': 20,
  p2sh: 15,
};

/** Where a key sits below its master key, `[fingerprint/path]` in a descriptor. Hardened steps
 * are marked `'`; the path has no leading `m/`. */
export interface MultisigKeyOrigin {
  fingerprint: string;
  path: string;
}

export interface MultisigCosignerKey {
  /** Extended public key in its neutral encoding (`xpub` on mainnet, `tpub` on testnet4). */
  key: string;
  origin?: MultisigKeyOrigin;
}

/** What derives a multisig wallet's addresses. Same fields as the saved multisig wallet. */
export interface MultisigPolicy {
  scriptType: MultisigScriptType;
  /** Signatures required, 1 to the number of cosigners. */
  threshold: number;
  /** `sortedmulti` (BIP67 key order per address) or `multi` (cosigner order). */
  sorted: boolean;
  /** In descriptor order; each key once. */
  cosigners: MultisigCosignerKey[];
}

const base58 = base58check(sha256);

/** Public SLIP-132 encodings a multisig file may use. Capital `Ypub`/`Zpub` (and testnet
 * `Upub`/`Vpub`) name a multisig script type, as Electrum writes them. */
const PUBLIC_ENCODINGS: readonly {
  version: number;
  network: Network;
  prefix: string;
  script?: MultisigScriptType;
}[] = [
  { version: 0x0488b21e, network: 'mainnet', prefix: 'xpub' },
  { version: 0x049d7cb2, network: 'mainnet', prefix: 'ypub' },
  { version: 0x04b24746, network: 'mainnet', prefix: 'zpub' },
  { version: 0x0295b43f, network: 'mainnet', prefix: 'Ypub', script: 'p2sh-p2wsh' },
  { version: 0x02aa7ed3, network: 'mainnet', prefix: 'Zpub', script: 'p2wsh' },
  { version: 0x043587cf, network: 'testnet4', prefix: 'tpub' },
  { version: 0x044a5262, network: 'testnet4', prefix: 'upub' },
  { version: 0x045f1cf6, network: 'testnet4', prefix: 'vpub' },
  { version: 0x024289ef, network: 'testnet4', prefix: 'Upub', script: 'p2sh-p2wsh' },
  { version: 0x02575483, network: 'testnet4', prefix: 'Vpub', script: 'p2wsh' },
];

export class MultisigKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MultisigKeyError';
  }
}

export interface NormalizedCosignerKey {
  /** The key re-encoded as `xpub` (mainnet) or `tpub` (testnet4). */
  key: string;
  /** The prefix the key was written with. */
  prefix: string;
  /** Script type named by a `Ypub`/`Zpub` style prefix. */
  impliedScriptType?: MultisigScriptType;
  depth: number;
  /** BIP32 child number of the key, hardened offset included. */
  index: number;
  fingerprint: number;
  parentFingerprint: number;
}

/** Accept a cosigner key in any public SLIP-132 encoding of this network and return it in the
 * neutral encoding. The message of an error never repeats the key. */
export function normalizeCosignerKey(text: string, network: Network): NormalizedCosignerKey {
  bitcoinNetwork(network);
  if (typeof text !== 'string' || text.length < 100 || text.length > 120)
    throw new MultisigKeyError('A cosigner key is not an extended public key.');
  let raw: Uint8Array;
  try {
    raw = base58.decode(text);
  } catch {
    throw new MultisigKeyError('A cosigner key has an invalid checksum or encoding.');
  }
  if (raw.length !== 78) throw new MultisigKeyError('A cosigner key has an invalid length.');
  const version = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(0);
  const encoding = PUBLIC_ENCODINGS.find((item) => item.version === version);
  if (!encoding || raw[45] === 0)
    throw new MultisigKeyError('A cosigner key is not a supported extended public key.');
  if (encoding.network !== network)
    throw new MultisigKeyError(`A cosigner key belongs to ${encoding.network}, not ${network}.`);
  const neutral = raw.slice();
  new DataView(neutral.buffer).setUint32(0, bitcoinNetwork(network).bip32.public);
  const key = base58.encode(neutral);
  let node: HDKey;
  try {
    node = parseExtendedPublicKey(key, network).node;
  } catch {
    throw new MultisigKeyError('A cosigner key holds invalid public key data.');
  }
  return {
    key,
    prefix: encoding.prefix,
    ...(encoding.script ? { impliedScriptType: encoding.script } : {}),
    depth: node.depth,
    index: node.index,
    fingerprint: node.fingerprint,
    parentFingerprint: node.parentFingerprint,
  };
}

const ORIGIN_STEP = /^(?:0|[1-9][0-9]{0,9})'?$/;

/** An origin agrees with its key: as many steps as the key's depth, the last step is the key's
 * child number, and a master or depth-1 key carries the fingerprint it must have. */
export function originMatchesKey(origin: MultisigKeyOrigin, key: NormalizedCosignerKey): boolean {
  if (!/^[0-9a-f]{8}$/.test(origin.fingerprint)) return false;
  const steps = origin.path ? origin.path.split('/') : [];
  if (steps.length !== key.depth) return false;
  if (!steps.every((step) => ORIGIN_STEP.test(step) && Number.parseInt(step, 10) < 0x80000000))
    return false;
  const hex = (value: number) => value.toString(16).padStart(8, '0');
  if (key.depth === 0) return origin.fingerprint === hex(key.fingerprint);
  const last = steps[steps.length - 1];
  const index = Number.parseInt(last, 10) + (last.endsWith("'") ? 0x80000000 : 0);
  if (index !== key.index) return false;
  return key.depth !== 1 || origin.fingerprint === hex(key.parentFingerprint);
}

/** A stable identity of the addresses a policy derives: two policies with the same identity
 * derive the same addresses. Origins do not count. */
export function multisigPolicyKey(policy: MultisigPolicy): string {
  const keys = policy.cosigners.map((cosigner) => cosigner.key);
  if (policy.sorted) keys.sort();
  return `${policy.scriptType}:${policy.threshold}:${policy.sorted ? 'sorted' : 'ordered'}:${keys.join(',')}`;
}

/** Structural rules of a policy on this network: a known script type, a threshold the keys can
 * meet, at most the keys the script type allows, each neutral-encoded key once. */
export function assertMultisigPolicy(policy: MultisigPolicy, network: Network): void {
  if (!MULTISIG_SCRIPT_TYPES.includes(policy.scriptType))
    throw new MultisigKeyError('Unsupported multisig script type.');
  const count = policy.cosigners.length;
  if (count < 1 || count > MAX_MULTISIG_KEYS[policy.scriptType])
    throw new MultisigKeyError(
      `A ${policy.scriptType} multisig wallet holds 1 to ${MAX_MULTISIG_KEYS[policy.scriptType]} keys.`,
    );
  if (!Number.isInteger(policy.threshold) || policy.threshold < 1 || policy.threshold > count)
    throw new MultisigKeyError('A multisig threshold must be between 1 and the number of keys.');
  if (typeof policy.sorted !== 'boolean')
    throw new MultisigKeyError('A multisig policy must say whether its keys are sorted.');
  const seen = new Set<string>();
  for (const cosigner of policy.cosigners) {
    const normalized = normalizeCosignerKey(cosigner.key, network);
    if (normalized.key !== cosigner.key)
      throw new MultisigKeyError('Save multisig keys in their xpub or tpub encoding.');
    if (seen.has(normalized.key))
      throw new MultisigKeyError('A multisig wallet lists a key twice.');
    seen.add(normalized.key);
  }
}

function hash160(bytes: Uint8Array): Uint8Array {
  return ripemd160(sha256(bytes));
}

/** Push a small number (1 to 20) as CScript does: OP_1..OP_16, then a one-byte push. */
function smallNumber(value: number): Uint8Array {
  return value <= 16 ? new Uint8Array([0x50 + value]) : new Uint8Array([0x01, value]);
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/** `<threshold> <pubkey>... <n> OP_CHECKMULTISIG`, with BIP67 order when sorted. */
export function multisigScript(
  threshold: number,
  publicKeys: readonly Uint8Array[],
  sorted: boolean,
): Uint8Array {
  if (publicKeys.some((key) => key.length !== 33))
    throw new MultisigKeyError('Multisig scripts use compressed public keys.');
  const keys = sorted ? [...publicKeys].sort(compareBytes) : [...publicKeys];
  return concatBytes(
    smallNumber(threshold),
    ...keys.map((key) => concatBytes(new Uint8Array([33]), key)),
    smallNumber(keys.length),
    new Uint8Array([0xae]),
  );
}

/** The output script paying to a multisig script under the wallet's script type. */
export function multisigOutputScript(
  scriptType: MultisigScriptType,
  script: Uint8Array,
): Uint8Array {
  const p2sh = (redeem: Uint8Array) =>
    concatBytes(new Uint8Array([0xa9, 0x14]), hash160(redeem), new Uint8Array([0x87]));
  const p2wsh = concatBytes(new Uint8Array([0x00, 0x20]), sha256(script));
  switch (scriptType) {
    case 'p2wsh':
      return p2wsh;
    case 'p2sh-p2wsh':
      return p2sh(p2wsh);
    case 'p2sh':
      if (script.length > 520) throw new MultisigKeyError('A P2SH redeem script is too large.');
      return p2sh(script);
    default:
      throw new MultisigKeyError('Unsupported multisig script type.');
  }
}

/** Parsed branch nodes per key, so a scan's repeated batches parse each key once. */
const branchNodes = new Map<string, HDKey>();
const MAX_CACHED_BRANCH_NODES = 512;

function branchNode(key: string, network: Network, branch: 0 | 1): HDKey {
  const cacheKey = `${network}:${branch}:${key}`;
  const cached = branchNodes.get(cacheKey);
  if (cached) return cached;
  const node = derivePublicChild(parseExtendedPublicKey(key, network).node, branch);
  if (branchNodes.size >= MAX_CACHED_BRANCH_NODES) branchNodes.clear();
  branchNodes.set(cacheKey, node);
  return node;
}

/** Derive 1 to 1,000 consecutive addresses of one branch. Paths are `account/<branch>/<index>`,
 * as for single-key wallets. */
export function deriveMultisigAddresses(
  policy: MultisigPolicy,
  network: Network,
  branch: 0 | 1,
  start: number,
  count: number,
): DerivedAddress[] {
  assertMultisigPolicy(policy, network);
  if (
    (branch !== 0 && branch !== 1) ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 1000 ||
    start + count > 0x80000000
  )
    throw new MultisigKeyError(
      'Derive 1–1000 non-hardened addresses from receive branch 0 or change branch 1.',
    );
  const parents = policy.cosigners.map((cosigner) => branchNode(cosigner.key, network, branch));
  const result: DerivedAddress[] = [];
  for (let index = start; index < start + count; index++) {
    const keys = parents.map((parent) => derivePublicChild(parent, index).publicKey!);
    const script = multisigOutputScript(
      policy.scriptType,
      multisigScript(policy.threshold, keys, policy.sorted),
    );
    const address = scriptToAddress(script, network);
    if (!address) throw new MultisigKeyError('Derived multisig script has no address encoding.');
    result.push({
      address,
      scripthash: scriptHash(script),
      path: `account/${branch}/${index}`,
      index,
      branch,
    });
  }
  return result;
}

/**
 * Check saved multisig addresses against the keys, with work proportional to the number of
 * addresses: each must sit at its own `branch/index` once and equal the derived address, script
 * hash and path.
 */
export function verifyMultisigAddresses(
  policy: MultisigPolicy,
  network: Network,
  addresses: readonly DerivedAddress[],
): void {
  if (!Array.isArray(addresses) || addresses.length > 10000)
    throw new MultisigKeyError('Multisig address verification exceeds the import limit.');
  assertMultisigPolicy(policy, network);
  const ordered = [...addresses].sort((a, b) => a.branch - b.branch || a.index - b.index);
  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i];
    if (
      (item.branch !== 0 && item.branch !== 1) ||
      !Number.isSafeInteger(item.index) ||
      item.index < 0 ||
      item.index >= 0x80000000 ||
      (i > 0 && item.branch === ordered[i - 1].branch && item.index === ordered[i - 1].index)
    )
      throw new MultisigKeyError('Invalid or duplicate multisig address derivation path.');
  }
  for (let start = 0; start < ordered.length;) {
    const first = ordered[start];
    let end = start + 1;
    while (
      end < ordered.length &&
      end - start < 1000 &&
      ordered[end].branch === first.branch &&
      ordered[end].index === first.index + end - start
    )
      end++;
    const expected = deriveMultisigAddresses(
      policy,
      network,
      first.branch,
      first.index,
      end - start,
    );
    for (let offset = 0; offset < expected.length; offset++) {
      const actual = ordered[start + offset];
      const derived = expected[offset];
      if (
        actual.address !== derived.address ||
        actual.scripthash !== derived.scripthash ||
        actual.path !== derived.path
      )
        throw new MultisigKeyError(
          'Multisig wallet address does not match its keys and derivation path.',
        );
    }
    start = end;
  }
}

/**
 * Receive and change addresses derived up front for a multisig wallet whose history cannot be
 * loaded (browser-only build): the first `gapLimit` addresses of each branch, raised to the scan
 * floor, at most 1,000 per branch.
 */
export function deriveUncheckedMultisigAddresses(
  wallet: MultisigPolicy & { scanFloor?: { receive: number; change: number } },
  network: Network,
  gapLimit: number,
): DerivedAddress[] {
  return ([0, 1] as const).flatMap((branch) => {
    const floor = branch === 0 ? wallet.scanFloor?.receive : wallet.scanFloor?.change;
    const count = Math.min(1000, Math.max(1, Math.floor(gapLimit), Math.floor(floor ?? 0)));
    return deriveMultisigAddresses(wallet, network, branch, 0, count);
  });
}
