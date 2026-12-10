import { HDKey } from '@scure/bip32';
import { parseExtendedPublicKey } from '../Bitcoin/extendedPublicKey';
import { bitcoinNetworkForLiquid, type LiquidNetwork } from './network';

/**
 * A watch-only Liquid wallet: a confidential-transactions descriptor with a blinding key and one
 * single-signature account key, receive and change branches. The blinding key is a SLIP-77
 * master blinding key or, as ELIP-150 permits, an extended private view key.
 *
 * The blinding key is a secret. It lets anyone who holds it see the wallet's amounts and
 * assets, never spend: a view key found to derive the account key, or to be derived from it,
 * is refused. It lives in memory and in the encrypted workspace only: never in a request, a log
 * line, an error message or a plain export.
 */
export const LIQUID_SCRIPT_TYPES = ['elwpkh', 'elsh-wpkh'] as const;
export type LiquidScriptType = (typeof LIQUID_SCRIPT_TYPES)[number];

/**
 * An ELIP-150 view key: an extended private key (`xprv` on Liquid, `tprv` on Liquid testnet)
 * whose key, tweaked with each output script, is that script's blinding key. `ranged`: written
 * `/<0;1>/*`, so the key of the script's own branch and index is tweaked; otherwise the key
 * itself. Secret.
 */
export interface LiquidViewKey {
  key: string;
  ranged: boolean;
}

export interface CtDescriptor {
  network: LiquidNetwork;
  /** SLIP-77 master blinding key, 64 lowercase hex characters. Secret. Absent with `viewKey`. */
  masterBlindingKey?: string;
  /** ELIP-150 view key in place of `masterBlindingKey`. Secret. */
  viewKey?: LiquidViewKey;
  scriptType: LiquidScriptType;
  /** Account extended public key (`xpub` on Liquid, `tpub` on Liquid testnet). */
  key: string;
  /** Key origin as written in the descriptor: fingerprint and path such as `84h/1776h/0h`. */
  origin?: { fingerprint: string; path: string };
  /** Canonical descriptor text without checksum. Contains the blinding key. */
  text: string;
}

export type LiquidDescriptorErrorCode =
  | 'not-descriptor'
  | 'unsupported-blinding-key'
  | 'unsupported-script'
  | 'unsupported-path'
  | 'private-key'
  | 'network-mismatch'
  | 'invalid-key';

const MESSAGES: Record<LiquidDescriptorErrorCode, string> = {
  'not-descriptor': 'Expected a Liquid CT descriptor.',
  'unsupported-blinding-key':
    'Only a SLIP-77 master blinding key or an extended private view key is supported as the blinding key.',
  'unsupported-script': 'Only single-signature elwpkh and elsh(wpkh) descriptors are supported.',
  'unsupported-path': 'The descriptor must cover receive and change addresses (<0;1>/*).',
  'private-key': 'The descriptor contains a private spending key. Use the watch-only descriptor.',
  'network-mismatch': 'The descriptor belongs to a different Liquid network.',
  'invalid-key': 'The descriptor contains an invalid extended public key.',
};

/** Rejection of descriptor text. The message never repeats any part of the input. */
export class LiquidDescriptorError extends Error {
  constructor(readonly code: LiquidDescriptorErrorCode) {
    super(MESSAGES[code]);
    this.name = 'LiquidDescriptorError';
  }
}

export const MAX_CT_DESCRIPTOR_LENGTH = 1000;

const PRIVATE_KEY = /(?:^|[^0-9A-Za-z])[xt]prv[1-9A-HJ-NP-Za-km-z]{100,}/;
/** An extended private key in the blinding key position, alone or with `/<0;1>/*`. */
const VIEW_KEY = /^([xt]prv[1-9A-HJ-NP-Za-km-z]{100,112})(\/<0;1>\/\*)?$/;
/** An extended private key in the blinding key position, in any form, so it is judged as a
 * blinding key and not taken for a spending key. */
const VIEW_KEY_POSITION = /^ct\((?:\[[^\]]*\])?[xt]prv[1-9A-HJ-NP-Za-km-z]{100,112}[^,()]*,/;

/** BIP32 version bytes of a view key per Liquid network. */
export const BIP32_VERSIONS: Record<LiquidNetwork, { private: number; public: number }> = {
  liquid: { private: 0x0488ade4, public: 0x0488b21e },
  liquidtestnet: { private: 0x04358394, public: 0x043587cf },
};

const sameBytes = (a?: Uint8Array | null, b?: Uint8Array | null) =>
  !!a && !!b && a.length === b.length && a.every((byte, i) => byte === b[i]);

/** Account indexes and address indexes tried when looking for a spending relation. */
export const SEARCHED_ACCOUNTS = 10;
export const SEARCHED_ADDRESSES = 20;

/** Purposes and coin types of single-signature wallets: BIP44, 49, 84 and 86 on Bitcoin,
 * Bitcoin testnets and Liquid (coin type 1776). */
const STANDARD_PURPOSES = [44, 49, 84, 86];
const STANDARD_COINS = [0, 1, 1776];
const HARDENED = 0x80000000;

/**
 * The view key's BIP32 node, refusing one that could spend the wallet. Every check compares
 * public keys derived from the view key or the account key; the depth, index and parent
 * fingerprint written into either key only add indexes to try. Refused: the account key
 * itself; an ancestor that derives the account key along the origin path, read from any of
 * its steps, or along a standard path m/purpose'/coin'/account' (accounts below
 * `SEARCHED_ACCOUNTS`, and the account key's own index); a branch key or an address key below
 * the account (addresses below `SEARCHED_ADDRESSES`, and the view key's own index); and the
 * master key the origin names. A key from the same seed on any other path is not recognised.
 */
function viewKeyNode(
  key: string,
  network: LiquidNetwork,
  account: HDKey,
  origin: { fingerprint: string; path: string } | undefined,
): HDKey {
  const prefix = key.slice(0, 4);
  if (prefix !== (network === 'liquid' ? 'xprv' : 'tprv'))
    throw new LiquidDescriptorError('network-mismatch');
  let node: HDKey;
  try {
    node = HDKey.fromExtendedKey(key, BIP32_VERSIONS[network]);
  } catch {
    throw new LiquidDescriptorError('invalid-key');
  }
  if (!node.privateKey) throw new LiquidDescriptorError('invalid-key');
  if (
    sameBytes(node.publicKey, account.publicKey) ||
    (origin !== undefined && node.fingerprint === parseInt(origin.fingerprint, 16)) ||
    derivesAccount(node, account, origin) ||
    derivesFromAccount(node, account)
  )
    throw new LiquidDescriptorError('private-key');
  return node;
}

const childOf = (node: HDKey | undefined, index: number): HDKey | undefined => {
  try {
    return node?.deriveChild(index);
  } catch {
    return undefined;
  }
};

/** Whether the view key is an ancestor of the account key: along the origin path, read from
 * any of its steps, or as the master, purpose or coin key of a standard account. */
function derivesAccount(
  node: HDKey,
  account: HDKey,
  origin: { fingerprint: string; path: string } | undefined,
): boolean {
  const reaches = (from: HDKey | undefined) => sameBytes(from?.publicKey, account.publicKey);
  if (origin) {
    const steps = origin.path
      .split('/')
      .filter(Boolean)
      .map((step) => {
        const hardened = /['hH]$/.test(step);
        const index = parseInt(step, 10);
        return hardened ? index + HARDENED : index;
      });
    for (let start = 0; start < steps.length; start++) {
      let from: HDKey | undefined = node;
      for (const step of steps.slice(start)) from = childOf(from, step);
      if (reaches(from)) return true;
    }
  }
  // Account indexes: the searched range and the index the account key carries.
  const indexes = new Set(
    Array.from({ length: SEARCHED_ACCOUNTS }, (_, index) => index + HARDENED),
  ).add(account.index);
  const accounts = (parent: HDKey | undefined) => {
    if (!parent) return false;
    for (const index of indexes) if (reaches(childOf(parent, index))) return true;
    return false;
  };
  // The view key as a coin key, a purpose key and a master key.
  if (accounts(node)) return true;
  for (const coin of STANDARD_COINS) if (accounts(childOf(node, coin + HARDENED))) return true;
  for (const purpose of STANDARD_PURPOSES) {
    const purposeKey = childOf(node, purpose + HARDENED);
    for (const coin of STANDARD_COINS)
      if (accounts(childOf(purposeKey, coin + HARDENED))) return true;
  }
  return false;
}

/** Whether the view key is a descendant of the account key: a branch key, or an address key
 * on the receive or change branch. */
function derivesFromAccount(node: HDKey, account: HDKey): boolean {
  const indexes = new Set(Array.from({ length: SEARCHED_ADDRESSES }, (_, index) => index));
  if (node.index < HARDENED) indexes.add(node.index);
  const branches = [0, 1].map((branch) => childOf(account, branch));
  for (const index of indexes) {
    if (sameBytes(childOf(account, index)?.publicKey, node.publicKey)) return true;
    for (const branch of branches)
      if (sameBytes(childOf(branch, index)?.publicKey, node.publicKey)) return true;
  }
  return false;
}

/**
 * Structural rules every implementation applies before any key material is used: the
 * accepted forms, the rejected forms and network consistency. The descriptor checksum, when
 * present, is removed here and verified by the implementation.
 */
export function parseCtDescriptorText(input: string, network: LiquidNetwork): CtDescriptor {
  if (typeof input !== 'string' || input.length > MAX_CT_DESCRIPTOR_LENGTH)
    throw new LiquidDescriptorError('not-descriptor');
  const trimmed = input.trim().replace(/#[0-9a-z]{8}$/, '');
  if (PRIVATE_KEY.test(trimmed.replace(VIEW_KEY_POSITION, 'ct(view,')))
    throw new LiquidDescriptorError('private-key');
  const outer = /^ct\((.*)\)$/.exec(trimmed);
  if (!outer) throw new LiquidDescriptorError('not-descriptor');
  const comma = outer[1].indexOf(',');
  if (comma < 0) throw new LiquidDescriptorError('not-descriptor');
  const blindingText = outer[1].slice(0, comma);
  const blinding = /^slip77\(([0-9a-fA-F]{64})\)$/.exec(blindingText);
  const view = VIEW_KEY.exec(blindingText);
  if (!blinding && !view) throw new LiquidDescriptorError('unsupported-blinding-key');
  const script = outer[1].slice(comma + 1);
  const single = /^elwpkh\(([^()]*)\)$/.exec(script) ?? /^elsh\(wpkh\(([^()]*)\)\)$/.exec(script);
  if (!single) throw new LiquidDescriptorError('unsupported-script');
  const scriptType: LiquidScriptType = script.startsWith('elwpkh(') ? 'elwpkh' : 'elsh-wpkh';
  const body = /^(?:\[([0-9a-fA-F]{8})((?:\/\d+['hH]?)*)\])?([1-9A-HJ-NP-Za-km-z]+)(\/.*)?$/.exec(
    single[1],
  );
  if (!body) throw new LiquidDescriptorError('unsupported-script');
  const [, fingerprint, path, key, tail] = body;
  if (tail !== '/<0;1>/*') throw new LiquidDescriptorError('unsupported-path');
  const prefix = key.slice(0, 4);
  if (prefix === 'xprv' || prefix === 'tprv') throw new LiquidDescriptorError('private-key');
  const expected = network === 'liquid' ? 'xpub' : 'tpub';
  if (prefix !== expected)
    throw new LiquidDescriptorError(
      prefix === 'xpub' || prefix === 'tpub' ? 'network-mismatch' : 'invalid-key',
    );
  let account: HDKey;
  try {
    account = parseExtendedPublicKey(key, bitcoinNetworkForLiquid(network)).node;
  } catch {
    throw new LiquidDescriptorError('invalid-key');
  }
  const origin =
    fingerprint === undefined
      ? undefined
      : { fingerprint: fingerprint.toLowerCase(), path: (path ?? '').replace(/^\//, '') };
  const masterBlindingKey = blinding?.[1].toLowerCase();
  const viewKey: LiquidViewKey | undefined = view ? { key: view[1], ranged: !!view[2] } : undefined;
  if (viewKey) viewKeyNode(viewKey.key, network, account, origin);
  const blindingExpression = viewKey
    ? `${viewKey.key}${viewKey.ranged ? '/<0;1>/*' : ''}`
    : `slip77(${masterBlindingKey})`;
  const keyExpression = `${origin ? `[${origin.fingerprint}${path ?? ''}]` : ''}${key}/<0;1>/*`;
  const text = `ct(${blindingExpression},${
    scriptType === 'elwpkh' ? `elwpkh(${keyExpression})` : `elsh(wpkh(${keyExpression}))`
  })`;
  return {
    network,
    ...(masterBlindingKey ? { masterBlindingKey } : { viewKey }),
    scriptType,
    key,
    ...(origin && { origin }),
    text,
  };
}
