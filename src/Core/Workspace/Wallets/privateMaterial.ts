import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';

const BASE58 = '1-9A-HJ-NP-Za-km-z';
/** Extended private keys under any SLIP132 or similar prefix, also inside descriptors. */
const EXTENDED_PRIVATE_KEY = new RegExp(`(?<![${BASE58}])[a-zA-Z]prv[${BASE58}]{100,}`);
const WIF_CANDIDATE = new RegExp(`(?<![${BASE58}])[5KLc9][${BASE58}]{50,51}(?![${BASE58}])`, 'g');
/** A raw 32-byte private key in hex. */
const RAW_HEX_KEY = /(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/;
const wifCodec = base58check(sha256);

/** The shortest BIP39 mnemonic. */
const SEED_WORDS = 12;
/**
 * Runs of at least twelve whitespace-separated lowercase words of 3 to 8 letters, the shape of
 * every BIP39 English word. Each run is then checked window by window in `isSeedWindow`.
 */
const WORD_RUN = /(?<![a-zA-Z])(?:[a-z]{3,8}\s+){11,}[a-z]{3,8}(?![a-zA-Z])/g;

/**
 * Twelve words that could be a BIP39 English mnemonic. No wordlist is bundled, so this is a
 * heuristic. It keeps two properties every real mnemonic window has:
 * - BIP39 English words are unique by their first four letters, so two different words
 *   sharing them ("send" and "sending") rule the window out;
 * - a random mnemonic almost never repeats a word three times, so a word seen three or more
 *   times rules the window out, except when the window holds at most two distinct words
 *   (the published all-same-word test vectors such as "abandon … about").
 * Lowercase prose that passes both checks is still taken for a mnemonic; only the wordlist
 * would tell it apart.
 */
function isSeedWindow(words: readonly string[]): boolean {
  const counts = new Map<string, number>();
  const prefixes = new Map<string, string>();
  for (const word of words) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
    const prefix = word.slice(0, 4);
    const seen = prefixes.get(prefix);
    if (seen !== undefined && seen !== word) return false;
    prefixes.set(prefix, word);
  }
  return counts.size <= 2 || [...counts.values()].every((count) => count <= 2);
}

/** True when `text` holds twelve consecutive words shaped like a BIP39 English mnemonic. */
export function containsSeedPhrase(text: string): boolean {
  for (const match of text.matchAll(WORD_RUN)) {
    const words = match[0].split(/\s+/);
    for (let start = 0; start + SEED_WORDS <= words.length; start++)
      if (isSeedWindow(words.slice(start, start + SEED_WORDS))) return true;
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
