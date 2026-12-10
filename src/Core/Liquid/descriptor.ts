import { parseExtendedPublicKey } from '../Bitcoin/extendedPublicKey';
import { bitcoinNetworkForLiquid, type LiquidNetwork } from './network';

/**
 * A watch-only Liquid wallet: a confidential-transactions descriptor with a SLIP-77 master
 * blinding key and one single-signature account key, receive and change branches.
 *
 * `masterBlindingKey` is a secret. It lets anyone who holds it see the wallet's amounts and
 * assets, never spend. It lives in memory and in the encrypted workspace only: never in a
 * request, a log line, an error message or a plain export.
 */
export const LIQUID_SCRIPT_TYPES = ['elwpkh', 'elsh-wpkh'] as const;
export type LiquidScriptType = (typeof LIQUID_SCRIPT_TYPES)[number];

export interface CtDescriptor {
  network: LiquidNetwork;
  /** SLIP-77 master blinding key, 64 lowercase hex characters. Secret. */
  masterBlindingKey: string;
  scriptType: LiquidScriptType;
  /** Account extended public key (`xpub` on Liquid, `tpub` on Liquid testnet). */
  key: string;
  /** Key origin as written in the descriptor: fingerprint and path such as `84h/1776h/0h`. */
  origin?: { fingerprint: string; path: string };
  /** Canonical descriptor text without checksum. Contains the master blinding key. */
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
  'unsupported-blinding-key': 'Only descriptors with a SLIP-77 master blinding key are supported.',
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

/**
 * Structural rules every implementation applies before any key material is used: the
 * accepted forms, the rejected forms and network consistency. The descriptor checksum, when
 * present, is removed here and verified by the implementation.
 */
export function parseCtDescriptorText(input: string, network: LiquidNetwork): CtDescriptor {
  if (typeof input !== 'string' || input.length > MAX_CT_DESCRIPTOR_LENGTH)
    throw new LiquidDescriptorError('not-descriptor');
  const trimmed = input.trim().replace(/#[0-9a-z]{8}$/, '');
  if (PRIVATE_KEY.test(trimmed)) throw new LiquidDescriptorError('private-key');
  const outer = /^ct\((.*)\)$/.exec(trimmed);
  if (!outer) throw new LiquidDescriptorError('not-descriptor');
  const comma = outer[1].indexOf(',');
  if (comma < 0) throw new LiquidDescriptorError('not-descriptor');
  const blinding = /^slip77\(([0-9a-fA-F]{64})\)$/.exec(outer[1].slice(0, comma));
  if (!blinding) throw new LiquidDescriptorError('unsupported-blinding-key');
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
  try {
    parseExtendedPublicKey(key, bitcoinNetworkForLiquid(network));
  } catch {
    throw new LiquidDescriptorError('invalid-key');
  }
  const masterBlindingKey = blinding[1].toLowerCase();
  const origin =
    fingerprint === undefined
      ? undefined
      : { fingerprint: fingerprint.toLowerCase(), path: (path ?? '').replace(/^\//, '') };
  const keyExpression = `${origin ? `[${origin.fingerprint}${path ?? ''}]` : ''}${key}/<0;1>/*`;
  const text = `ct(slip77(${masterBlindingKey}),${
    scriptType === 'elwpkh' ? `elwpkh(${keyExpression})` : `elsh(wpkh(${keyExpression}))`
  })`;
  return {
    network,
    masterBlindingKey,
    scriptType,
    key,
    ...(origin && { origin }),
    text,
  };
}
