import { sha256 } from '@noble/hashes/sha2.js';
import { base58 } from '@scure/base';

/**
 * Recognises Bitcoin and Liquid identifiers and keys inside free text, for the secret floor
 * and for replacing on-chain identifiers with placeholders. Checksummed encodings are decoded,
 * so ordinary words are not mistaken for keys or addresses.
 */

/** What a base58 or bech32 token in text turned out to be. */
export type EncodedTokenKind = 'address' | 'extended-public-key' | 'private-material';

/** Private extended key versions: xprv, yprv, zprv, Yprv, Zprv and the testnet tprv, uprv,
 * vprv, Uprv, Vprv. */
const PRIVATE_KEY_VERSIONS = new Set([
  0x0488ade4, 0x049d7878, 0x04b2430c, 0x0295b005, 0x02aa7a99, 0x04358394, 0x044a4e28, 0x045f18bc,
  0x024285b5, 0x02575048,
]);
/** WIF private key prefixes on mainnet and test networks. */
const WIF_VERSIONS = new Set([0x80, 0xef]);

const doubleSha256 = (bytes: Uint8Array) => sha256(sha256(bytes));

/** The payload of a valid base58check string, or undefined. */
function base58checkPayload(token: string): Uint8Array | undefined {
  let bytes: Uint8Array;
  try {
    bytes = base58.decode(token);
  } catch {
    return undefined;
  }
  if (bytes.length < 5) return undefined;
  const payload = bytes.subarray(0, -4);
  const checksum = doubleSha256(payload);
  for (let index = 0; index < 4; index += 1)
    if (checksum[index] !== bytes[bytes.length - 4 + index]) return undefined;
  return payload;
}

/** Classifies a base58 token: an address, an extended key, a WIF key, or nothing known. */
export function classifyBase58Token(token: string): EncodedTokenKind | undefined {
  const payload = base58checkPayload(token);
  if (!payload) return undefined;
  if (payload.length === 78) {
    const version = new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0);
    return PRIVATE_KEY_VERSIONS.has(version) ? 'private-material' : 'extended-public-key';
  }
  if ((payload.length === 33 || payload.length === 34) && WIF_VERSIONS.has(payload[0]))
    return 'private-material';
  if (payload.length > 60) return 'extended-public-key';
  // 21 bytes for a Bitcoin address, more for a Liquid confidential one.
  return 'address';
}

/** Base58 runs long enough to be an address or key. */
export const BASE58_TOKEN =
  /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{25,140}(?![1-9A-HJ-NP-Za-km-z])/g;

/** Segwit and Liquid addresses (bech32, bech32m, blech32), by their human-readable part. */
export const BECH32_ADDRESS =
  /(?<![0-9a-z])(?:bc|tb|bcrt|ex|lq|tex|tlq|ert|el)1[02-9ac-hj-np-z]{6,}(?![0-9a-z])/gi;

/** Nostr secret keys, which users sometimes keep beside their wallet notes. */
export const BECH32_SECRET = /(?<![0-9a-z])nsec1[02-9ac-hj-np-z]{50,}(?![0-9a-z])/gi;

/** Extended keys by prefix, even when truncated or mistyped. */
export const EXTENDED_KEY_PREFIX =
  /(?<![0-9A-Za-z])[xyzuvtXYZUVT](?:pub|prv)[1-9A-HJ-NP-Za-km-z]{20,}(?![0-9A-Za-z])/g;

/** Output descriptor expressions, Bitcoin and Liquid, up to the next whitespace. */
export const DESCRIPTOR =
  /(?<![0-9A-Za-z_])(?:ct|sh|wsh|wpkh|pkh|tr|elwpkh|elsh|elwsh|elpkh|eltr|multi|sortedmulti|multi_a|sortedmulti_a|combo|rawtr|slip77|elip151)\(\S*/gi;

/** A transaction ID with an output index. */
export const OUTPOINT = /(?<![0-9a-fA-F])([0-9a-fA-F]{64}):(\d{1,5})(?![0-9])/g;
/** A transaction ID: exactly 64 hex characters. */
export const TXID_TEXT = /(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/g;
/** Any hex run of 64 characters or more: a txid, an asset ID, a raw or blinding key. */
export const LONG_HEX = /(?<![0-9a-fA-F])[0-9a-fA-F]{64,}(?![0-9a-fA-F])/g;

/** URLs with a scheme, onion hosts and host:port pairs of local services. */
export const SERVICE_URLS: readonly RegExp[] = [
  /\b[a-z][a-z0-9+.-]{1,20}:\/\/\S+/gi,
  /\b[a-z2-7]{16,56}\.onion\b(?::\d{1,5})?/gi,
  /\b(?:localhost|\d{1,3}(?:\.\d{1,3}){3}):\d{2,5}\b/gi,
];

/** File paths and names of exported or imported files. */
export const FILE_NAMES: readonly RegExp[] = [
  /(?<![\w/.~-])(?:~|\.{1,2})?\/(?:[\w.-]+\/)+[\w.-]*/g,
  /\b[A-Za-z]:\\\S*/g,
  /[\w-][\w.-]*\.(?:csv|tsv|json|jsonl|txt|pdf|chaingraph|xlsx|xls|ods|png|jpe?g|zip|psbt|bip329|log)\b/gi,
];

/** Common API key and token shapes. */
export const API_KEYS: readonly RegExp[] = [
  /\bBearer\s+\S+/gi,
  /\b(?:sk|pk|rk)[-_](?:live[-_]|test[-_]|proj[-_]|ant[-_]|or[-_])?[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

/** Whether `text` is, as a whole, an address this module recognises. */
export function isAddressText(text: string): boolean {
  const trimmed = text.trim();
  if (new RegExp(`^(?:${BECH32_ADDRESS.source})$`, 'i').test(trimmed)) return true;
  return (
    /^[1-9A-HJ-NP-Za-km-z]{25,140}$/.test(trimmed) && classifyBase58Token(trimmed) === 'address'
  );
}

/** Whether `text` is, as a whole, a transaction ID. */
export const isTxidText = (text: string) => /^[0-9a-fA-F]{64}$/.test(text.trim());

/** The addresses inside `text`, with their positions. */
export function findAddresses(text: string): { start: number; end: number; address: string }[] {
  const found: { start: number; end: number; address: string }[] = [];
  for (const match of text.matchAll(BECH32_ADDRESS))
    found.push({ start: match.index, end: match.index + match[0].length, address: match[0] });
  for (const match of text.matchAll(BASE58_TOKEN))
    if (classifyBase58Token(match[0]) === 'address')
      found.push({ start: match.index, end: match.index + match[0].length, address: match[0] });
  return found.sort((a, b) => a.start - b.start);
}
