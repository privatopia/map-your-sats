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

/**
 * True when `text` holds an extended private key, a WIF key, a seed phrase or, unless
 * `rawHex` is false, a 64-character hex key. Searches anywhere, not only whole fields.
 */
export function containsPrivateMaterial(text: string, options: { rawHex?: boolean } = {}): boolean {
  return (
    EXTENDED_PRIVATE_KEY.test(text) ||
    [...text.matchAll(WIF_CANDIDATE)].some((match) => isWif(match[0])) ||
    containsSeedPhrase(text) ||
    (options.rawHex !== false && containsRawHexKey(text))
  );
}
