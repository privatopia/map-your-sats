import { HARDENED_OFFSET } from '@scure/bip32';
import {
  derivePublicChild,
  parseExtendedPublicKey,
  type Network,
  type ScriptType,
} from '../../Bitcoin/index';
import { descriptorChecksum } from '../../Liquid/descriptorChecksum';
import { findPrivateMaterial } from './privateMaterial';
import type { Wallet } from './wallets';

/**
 * Single-signature Bitcoin output descriptors (BIP-380 to BIP-386, BIP-389 multipath) as a way
 * to add a wallet: `pkh`, `sh(wpkh)`, `wpkh` and key-path-only `tr`, one extended public key with
 * an optional `[fingerprint/path]` origin, optional unhardened steps after the key, and either a
 * `/<0;1>/*` ending, a receive (`/0/*`) and change (`/1/*`) pair, or a lone receive descriptor
 * (`/0/*`) whose change branch is taken to be `/1/*`. The wallet still derives
 * receive branch 0 and change branch 1 under one key: the key after the steps.
 *
 * Private descriptors, multisig, script trees and anything else are refused. Error messages
 * never repeat any part of the input.
 */

/** Longest canonical descriptor accepted. A key of 111 characters, an origin of 16 steps and
 * 8 unhardened steps stay far below it. */
export const MAX_WALLET_DESCRIPTOR_LENGTH = 400;
/** Longest pasted text inspected as descriptors: a pair with labels and comments. */
const MAX_DESCRIPTOR_INPUT_LENGTH = 2_000;
const MAX_ORIGIN_STEPS = 16;
const MAX_KEY_STEPS = 8;

export type WalletDescriptorErrorCode =
  | 'not-descriptor'
  | 'too-long'
  | 'private-key'
  | 'checksum'
  | 'multisig'
  | 'unsupported-script'
  | 'unsupported-key'
  | 'not-ranged'
  | 'hardened-step'
  | 'unsupported-branches'
  | 'pair-mismatch'
  | 'origin-mismatch'
  | 'script-mismatch'
  | 'invalid-key';

const MESSAGES: Record<WalletDescriptorErrorCode, string> = {
  'not-descriptor':
    'Expected an output descriptor such as wpkh([fingerprint/84h/0h/0h]xpub…/<0;1>/*).',
  'too-long': 'The text is too long for a single-signature descriptor.',
  'private-key':
    'The text contains a private key or recovery phrase. Nothing was kept. Use the watch-only descriptor.',
  checksum: 'The descriptor checksum does not match. Copy the descriptor again.',
  multisig: 'Add a multisig descriptor in the Multisig tab.',
  'unsupported-script':
    'Only single-signature pkh, sh(wpkh), wpkh and tr descriptors without script paths are supported.',
  'unsupported-key': 'The descriptor must hold one extended public key (xpub or tpub).',
  'not-ranged':
    'The descriptor must end in /<0;1>/* or /0/*, or be a pair ending in /0/* and /1/*.',
  'hardened-step':
    'A public key cannot derive hardened steps. Export the key at the last hardened step instead.',
  'unsupported-branches':
    'Only receive branch 0 and change branch 1 are supported: /<0;1>/*, or /0/* with /1/*.',
  'pair-mismatch':
    'The receive and change descriptors must use the same script type, key and path, ending in /0/* and /1/*.',
  'origin-mismatch': 'The key origin does not match the extended public key’s depth or index.',
  'script-mismatch': 'The key encoding does not match the descriptor’s script type.',
  'invalid-key': 'The descriptor contains an invalid extended public key.',
};

export class WalletDescriptorError extends Error {
  constructor(
    readonly code: WalletDescriptorErrorCode,
    detail?: string,
  ) {
    super(detail ?? MESSAGES[code]);
    this.name = 'WalletDescriptorError';
  }
}

export interface ParsedWalletDescriptor {
  scriptType: ScriptType;
  /** Key origin: lowercase fingerprint and path with `h` for hardened steps, without `m/`. */
  origin?: { fingerprint: string; path: string };
  /** The extended public key written in the descriptor, in xpub or tpub form. */
  key: string;
  /** Unhardened steps written between the key and the branch. */
  steps: number[];
  /** The key receive branch 0 and change branch 1 are derived under: `key` after `steps`, in
   * the encoding the descriptor's key was written in. This is the wallet's `key`. */
  walletKey: string;
  /** Depth of `walletKey`. */
  depth: number;
  /** The written key's own child number is hardened. */
  hardenedKey: boolean;
  /** Full derivation path of `walletKey` when the origin is known, e.g. `m/84h/0h/0h/7`. */
  path?: string;
  /** Canonical single descriptor with `/<0;1>/*` and checksum. */
  text: string;
}

const WRAPPERS: readonly { open: string; close: string; scriptType: ScriptType }[] = [
  { open: 'sh(wpkh(', close: '))', scriptType: 'p2sh-p2wpkh' },
  { open: 'wpkh(', close: ')', scriptType: 'p2wpkh' },
  { open: 'pkh(', close: ')', scriptType: 'p2pkh' },
  { open: 'tr(', close: ')', scriptType: 'p2tr' },
];
const MULTISIG = /^wsh\(|^sh\((?:wsh|multi|sortedmulti)\(|(?:^|\()(?:sorted)?multi(?:_a)?\(/;
const BASE58_KEY = /^[1-9A-HJ-NP-Za-km-z]{100,120}$/;
const STEP = /^(\d{1,10})(['hH]?)$/;

/** True when the text looks like an output descriptor rather than a bare extended key. */
export function looksLikeDescriptor(text: string): boolean {
  return /^\s*(?:[A-Za-z][\w -]*:\s*)?[a-z_]+\(/m.test(text);
}

function step(text: string): { index: number; hardened: boolean } {
  const match = STEP.exec(text);
  if (!match) throw new WalletDescriptorError('not-descriptor');
  const index = Number(match[1]);
  if (!Number.isSafeInteger(index) || index >= HARDENED_OFFSET)
    throw new WalletDescriptorError('not-descriptor');
  return { index, hardened: match[2] !== '' };
}

interface SingleDescriptor {
  scriptType: ScriptType;
  origin?: { fingerprint: string; steps: { index: number; hardened: boolean }[] };
  key: string;
  steps: number[];
  /** 0, 1 or `multipath` for `<0;1>`. */
  branch: 0 | 1 | 'multipath';
}

function parseSingle(raw: string): SingleDescriptor {
  let text = raw.trim();
  const hash = text.lastIndexOf('#');
  if (hash >= 0) {
    const checksum = text.slice(hash + 1);
    text = text.slice(0, hash);
    if (descriptorChecksum(text) !== checksum) throw new WalletDescriptorError('checksum');
  }
  if (MULTISIG.test(text)) throw new WalletDescriptorError('multisig');
  const wrapper = WRAPPERS.find((item) => text.startsWith(item.open) && text.endsWith(item.close));
  if (!wrapper)
    throw new WalletDescriptorError(
      /^[a-z_]+\(/.test(text) ? 'unsupported-script' : 'not-descriptor',
    );
  const inner = text.slice(wrapper.open.length, text.length - wrapper.close.length);
  if (/[(),{}]/.test(inner)) throw new WalletDescriptorError('unsupported-script');
  let rest = inner;
  let origin: SingleDescriptor['origin'];
  if (rest.startsWith('[')) {
    const end = rest.indexOf(']');
    if (end < 0) throw new WalletDescriptorError('not-descriptor');
    const [fingerprint, ...path] = rest.slice(1, end).split('/');
    if (!/^[0-9a-fA-F]{8}$/.test(fingerprint) || path.length > MAX_ORIGIN_STEPS)
      throw new WalletDescriptorError('not-descriptor');
    origin = { fingerprint: fingerprint.toLowerCase(), steps: path.map(step) };
    rest = rest.slice(end + 1);
  }
  const [key, ...parts] = rest.split('/');
  if (!BASE58_KEY.test(key)) throw new WalletDescriptorError('unsupported-key');
  const wildcard = parts.pop();
  if (wildcard === undefined || !/^\*['hH]?$/.test(wildcard))
    throw new WalletDescriptorError('not-ranged');
  if (wildcard !== '*') throw new WalletDescriptorError('hardened-step');
  const branchText = parts.pop();
  if (branchText === undefined) throw new WalletDescriptorError('unsupported-branches');
  let branch: SingleDescriptor['branch'];
  if (branchText.startsWith('<')) {
    if (branchText !== '<0;1>') throw new WalletDescriptorError('unsupported-branches');
    branch = 'multipath';
  } else {
    const parsed = step(branchText);
    if (parsed.hardened) throw new WalletDescriptorError('hardened-step');
    if (parsed.index !== 0 && parsed.index !== 1)
      throw new WalletDescriptorError('unsupported-branches');
    branch = parsed.index as 0 | 1;
  }
  if (parts.length > MAX_KEY_STEPS) throw new WalletDescriptorError('not-descriptor');
  const steps = parts.map((part) => {
    if (part.startsWith('<')) throw new WalletDescriptorError('unsupported-branches');
    const parsed = step(part);
    if (parsed.hardened) throw new WalletDescriptorError('hardened-step');
    return parsed.index;
  });
  return { scriptType: wrapper.scriptType, origin, key, steps, branch };
}

/** Descriptor lines of pasted text: blank lines and `#` comments skipped, a leading label such
 * as `receive:` or `External:` removed. */
function descriptorLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.replace(/^[A-Za-z][\w -]*:\s*(?=[a-z_]+\()/, ''));
}

function samePlan(a: SingleDescriptor, b: SingleDescriptor): boolean {
  return (
    a.scriptType === b.scriptType &&
    a.key === b.key &&
    a.steps.join('/') === b.steps.join('/') &&
    (a.origin?.fingerprint ?? '') === (b.origin?.fingerprint ?? '') &&
    (a.origin?.steps ?? []).map((s) => `${s.index}${s.hardened ? 'h' : ''}`).join('/') ===
      (b.origin?.steps ?? []).map((s) => `${s.index}${s.hardened ? 'h' : ''}`).join('/')
  );
}

function stepText(item: { index: number; hardened: boolean }): string {
  return `${item.index}${item.hardened ? 'h' : ''}`;
}

/**
 * Parse one single-signature descriptor with `/<0;1>/*`, or a receive and change pair on two
 * lines, for this network. Checks the checksum when present, the key, the origin against the
 * key's depth and child index, and the key encoding against the script type.
 */
export function parseWalletDescriptor(text: string, network: Network): ParsedWalletDescriptor {
  if (typeof text !== 'string') throw new WalletDescriptorError('not-descriptor');
  if (findPrivateMaterial(text, { rawHex: false })) throw new WalletDescriptorError('private-key');
  if (text.length > MAX_DESCRIPTOR_INPUT_LENGTH) throw new WalletDescriptorError('too-long');
  const lines = descriptorLines(text);
  if (!lines.length || lines.length > 2) throw new WalletDescriptorError('not-descriptor');
  const parsed = lines.map(parseSingle);
  let single: SingleDescriptor;
  if (parsed.length === 1) {
    // A lone receive descriptor implies the conventional change branch 1, as Sparrow and
    // Bitcoin Core wallets pair them.
    if (parsed[0].branch === 1) throw new WalletDescriptorError('pair-mismatch');
    single = { ...parsed[0], branch: 'multipath' };
  } else {
    const receive = parsed.find((item) => item.branch === 0);
    const change = parsed.find((item) => item.branch === 1);
    if (!receive || !change || !samePlan(receive, change))
      throw new WalletDescriptorError('pair-mismatch');
    single = { ...receive, branch: 'multipath' };
  }
  let account;
  try {
    account = parseExtendedPublicKey(single.key, network);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : '';
    if (/private/i.test(message)) throw new WalletDescriptorError('private-key');
    // Network and encoding messages name only the prefix and networks, never the key.
    if (/belongs to|Unsupported extended public key/.test(message))
      throw new WalletDescriptorError('invalid-key', message);
    throw new WalletDescriptorError('invalid-key');
  }
  const { node, encoding, bip32Key } = account;
  if (encoding.script && encoding.script !== single.scriptType)
    throw new WalletDescriptorError('script-mismatch');
  const origin = single.origin;
  if (origin) {
    const last = origin.steps.at(-1);
    const fingerprintMatches =
      node.depth === 0
        ? origin.fingerprint === hex(node.fingerprint)
        : node.depth !== 1 || origin.fingerprint === hex(node.parentFingerprint);
    if (
      origin.steps.length !== node.depth ||
      !fingerprintMatches ||
      (last !== undefined && last.index + (last.hardened ? HARDENED_OFFSET : 0) !== node.index)
    )
      throw new WalletDescriptorError('origin-mismatch');
  }
  let branchParent = node;
  for (const index of single.steps) branchParent = derivePublicChild(branchParent, index);
  if (branchParent.depth > 255) throw new WalletDescriptorError('not-descriptor');
  const wrapper = WRAPPERS.find((item) => item.scriptType === single.scriptType)!;
  const originText = origin
    ? `[${[origin.fingerprint, ...origin.steps.map(stepText)].join('/')}]`
    : '';
  const body = `${wrapper.open}${originText}${bip32Key}${single.steps.map((index) => `/${index}`).join('')}/<0;1>/*${wrapper.close}`;
  const checksum = descriptorChecksum(body);
  if (!checksum) throw new WalletDescriptorError('not-descriptor');
  const canonical = `${body}#${checksum}`;
  if (canonical.length > MAX_WALLET_DESCRIPTOR_LENGTH) throw new WalletDescriptorError('too-long');
  const originPath = origin
    ? ['m', ...origin.steps.map(stepText), ...single.steps.map(String)].join('/')
    : undefined;
  return {
    scriptType: single.scriptType,
    ...(origin
      ? { origin: { fingerprint: origin.fingerprint, path: origin.steps.map(stepText).join('/') } }
      : {}),
    key: bip32Key,
    steps: single.steps,
    walletKey: single.steps.length ? branchParent.publicExtendedKey : single.key,
    depth: branchParent.depth,
    hardenedKey: node.index >= HARDENED_OFFSET,
    ...(originPath ? { path: originPath } : {}),
    text: canonical,
  };
}

function hex(value: number): string {
  return (value >>> 0).toString(16).padStart(8, '0');
}

/** The fields a descriptor sets on a single-key wallet (schema v11): the key branches are
 * derived under, its script type, its origin in `84'/0'/0'` form when the descriptor gives one,
 * extended by the unhardened steps, and the non-standard key marker for a key that is not an
 * account-level key. */
export function descriptorWalletFields(
  parsed: ParsedWalletDescriptor,
): Pick<Wallet, 'key' | 'scriptType' | 'origin' | 'nonStandardKey'> {
  // Account-level as `walletDerivation` requires: depth 3 or 1 with a hardened child number.
  const accountLevel =
    parsed.steps.length === 0 && parsed.hardenedKey && [1, 3].includes(parsed.depth);
  return {
    key: parsed.walletKey,
    scriptType: parsed.scriptType,
    ...(parsed.origin
      ? {
          origin: {
            fingerprint: parsed.origin.fingerprint,
            path: [
              ...(parsed.origin.path ? parsed.origin.path.split('/') : []),
              ...parsed.steps.map(String),
            ]
              .map((step) => step.replace(/h$/, "'"))
              .join('/'),
          },
        }
      : {}),
    ...(accountLevel ? {} : { nonStandardKey: true as const }),
  };
}
