import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { BIP39_ENGLISH } from './bip39English';

const BASE58 = '1-9A-HJ-NP-Za-km-z';
/** Extended private keys under any SLIP132 or similar prefix, also inside descriptors. */
const EXTENDED_PRIVATE_KEY = new RegExp(`(?<![${BASE58}])[a-zA-Z]prv[${BASE58}]{100,}`);
const WIF_CANDIDATE = new RegExp(`(?<![${BASE58}])[5KLc9][${BASE58}]{50,51}(?![${BASE58}])`, 'g');
/** A raw 32-byte private key in hex. */
const RAW_HEX_KEY = /(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/;
const wifCodec = base58check(sha256);

/** The shortest BIP39 mnemonic. */
const SEED_WORDS = 12;
const BIP39_WORDS = new Set(BIP39_ENGLISH);
/** Letters of any script form tokens; everything else separates them. */
const TOKEN = /\p{L}+/gu;

/**
 * True when `text` holds at least twelve consecutive tokens that are all BIP39 English words,
 * in any case. Whitespace, line breaks, punctuation and digits (as in a numbered list) separate
 * tokens and do not break a run.
 */
export function containsSeedPhrase(text: string): boolean {
  let run = 0;
  for (const [token] of text.matchAll(TOKEN)) {
    run = BIP39_WORDS.has(token.toLowerCase()) ? run + 1 : 0;
    if (run >= SEED_WORDS) return true;
  }
  return false;
}

/** A WIF key: version 0x80 (mainnet) or 0xef (test networks), 32 bytes, optional 0x01. */
function isWif(candidate: string): boolean {
  try {
    const payload = wifCodec.decode(candidate);
    return (
      (payload[0] === 0x80 || payload[0] === 0xef) &&
      (payload.length === 33 || (payload.length === 34 && payload[33] === 0x01))
    );
  } catch {
    return false;
  }
}

/** True when `text` holds a 64-character hex string, the shape of a raw private key. */
export function containsRawHexKey(text: string): boolean {
  return RAW_HEX_KEY.test(text);
}

export type PrivateMaterialKind = 'extended-private-key' | 'wif' | 'seed' | 'raw-hex-key';

/**
 * The first kind of private material in `text`: an extended private key, a WIF key, a seed
 * phrase or, unless `rawHex` is false, a 64-character hex key. Searches anywhere, not only whole
 * fields.
 */
export function findPrivateMaterial(
  text: string,
  options: { rawHex?: boolean } = {},
): PrivateMaterialKind | undefined {
  if (EXTENDED_PRIVATE_KEY.test(text)) return 'extended-private-key';
  if ([...text.matchAll(WIF_CANDIDATE)].some((match) => isWif(match[0]))) return 'wif';
  if (containsSeedPhrase(text)) return 'seed';
  if (options.rawHex !== false && containsRawHexKey(text)) return 'raw-hex-key';
  return undefined;
}

/**
 * True when `text` holds an extended private key, a WIF key, a seed phrase or, unless
 * `rawHex` is false, a 64-character hex key. Searches anywhere, not only whole fields.
 */
export function containsPrivateMaterial(text: string, options: { rawHex?: boolean } = {}): boolean {
  return findPrivateMaterial(text, options) !== undefined;
}

/** Longest text the Liquid import inspects; a CT descriptor is far shorter. */
export const MAX_LIQUID_IMPORT_TEXT = 10_000;

const LIQUID_IMPORT_MESSAGES: Record<PrivateMaterialKind | 'too-long', string> = {
  'extended-private-key':
    'The Liquid wallet was not added: the text contains an extended private key. Import the watch-only CT descriptor instead.',
  wif: 'The Liquid wallet was not added: the text contains a private key. Import the watch-only CT descriptor instead.',
  seed: 'The Liquid wallet was not added: the text contains a recovery phrase. Import the watch-only CT descriptor instead.',
  'raw-hex-key':
    'The Liquid wallet was not added: the text contains a bare key. Only the blinding key of a CT descriptor, as slip77(...) or an extended private view key, is accepted.',
  'too-long': 'The Liquid wallet was not added: the text is too long for a CT descriptor.',
};

/** Rejection of Liquid import text that holds a secret other than the master blinding key.
 * The message never repeats any part of the input. */
export class LiquidImportSecretError extends Error {
  constructor(readonly code: PrivateMaterialKind | 'too-long') {
    super(LIQUID_IMPORT_MESSAGES[code]);
    this.name = 'LiquidImportSecretError';
  }
}

/** The one secret a Liquid import may hold, in its one accepted place. */
const SLIP77_BLINDING_KEY = /slip77\([0-9a-fA-F]{64}\)/g;
/** An ELIP-150 view key: an extended private key as the blinding key of a CT descriptor. */
const VIEW_KEY = /^(\s*ct\()[xt]prv[1-9A-HJ-NP-Za-km-z]{100,112}((?:\/<0;1>\/\*)?,)/;

/**
 * Liquid wallet import accepts exactly one secret: the blinding key of a CT descriptor, a SLIP-77
 * master blinding key inside `slip77(...)` or an extended private view key in the blinding key
 * position (ELIP-150). Any other secret anywhere in the text rejects the whole text: seed
 * phrases, extended private keys elsewhere, WIF keys and bare 64-character hex keys (including a
 * blinding key outside `slip77(...)`). Runs before the text is parsed as a descriptor, which
 * refuses a view key that could spend the wallet.
 */
export function assertLiquidImportHasOnlyBlindingKey(text: string): void {
  if (typeof text !== 'string' || text.length > MAX_LIQUID_IMPORT_TEXT)
    throw new LiquidImportSecretError('too-long');
  const kind = findPrivateMaterial(
    text.replace(SLIP77_BLINDING_KEY, 'slip77()').replace(VIEW_KEY, '$1view$2'),
  );
  if (kind) throw new LiquidImportSecretError(kind);
}
