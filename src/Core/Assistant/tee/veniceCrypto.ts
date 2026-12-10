import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { AssistantTeeError } from './teeError';

// Venice end-to-end encryption, as documented in "TEE & E2EE Models" (docs.venice.ai):
// ECDH on secp256k1 between a fresh ephemeral key and the recipient's key, HKDF-SHA256 over the
// shared x coordinate (no salt, info "ecdsa_encryption", 32 bytes) and AES-256-GCM with a
// 12-byte random IV. One sealed field is lowercase hex of
// `ephemeral public key (65, uncompressed) || IV (12) || ciphertext || tag (16)`.
// Requests are sealed to the model's key from the attestation; each answer chunk is sealed the
// same way to the client key sent in a plain request header, which nothing binds to the enclave.

export const VENICE_HKDF_INFO = 'ecdsa_encryption';
const PUBLIC_KEY_BYTES = 65;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const AES_KEY_BYTES = 32;
const HEADER_BYTES = PUBLIC_KEY_BYTES + IV_BYTES;
/** The shortest sealed field: an empty plaintext, as hex. */
export const VENICE_MIN_SEALED_HEX = (HEADER_BYTES + TAG_BYTES) * 2;

const HEX = /^[0-9a-fA-F]*$/;

/** Whether a string has the shape of a sealed Venice field (not whether it opens). */
export function isVeniceSealed(value: string): boolean {
  return value.length >= VENICE_MIN_SEALED_HEX && value.length % 2 === 0 && HEX.test(value);
}

/** Bytes from hex of even length, or `undefined`. */
export function hexBytes(value: string): Uint8Array<ArrayBuffer> | undefined {
  if (value.length % 2 !== 0 || !HEX.test(value)) return undefined;
  return new Uint8Array(hexToBytes(value));
}

/**
 * A secp256k1 public key as 65 uncompressed bytes, from 130 hex characters starting with `04`
 * or from 128 hex characters without the prefix. `undefined` unless it is a point on the curve.
 */
export function uncompressedPublicKey(value: string): Uint8Array<ArrayBuffer> | undefined {
  const hex = value.length === (PUBLIC_KEY_BYTES - 1) * 2 ? `04${value}` : value;
  if (hex.length !== PUBLIC_KEY_BYTES * 2 || !hex.startsWith('04')) return undefined;
  const bytes = hexBytes(hex);
  if (!bytes) return undefined;
  try {
    secp256k1.Point.fromBytes(bytes).assertValidity();
  } catch {
    return undefined;
  }
  return bytes;
}

/** The Ethereum-style address of a key: the last 20 bytes of keccak-256 over x || y. */
export function publicKeyAddress(publicKey: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(keccak_256(publicKey.subarray(1)).subarray(12));
}

/** A fresh secp256k1 key pair; the secret stays with the caller, who wipes it after use. */
export function veniceKeyPair(): { secretKey: Uint8Array; publicKey: Uint8Array } {
  const secretKey = secp256k1.utils.randomSecretKey();
  return { secretKey, publicKey: secp256k1.getPublicKey(secretKey, false) };
}

async function aesKey(
  secretKey: Uint8Array,
  publicKey: Uint8Array,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> {
  const point = secp256k1.getSharedSecret(secretKey, publicKey, true);
  const shared = point.subarray(1);
  const raw = new Uint8Array(
    hkdf(sha256, shared, undefined, utf8ToBytes(VENICE_HKDF_INFO), AES_KEY_BYTES),
  );
  point.fill(0);
  try {
    return await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [usage]);
  } finally {
    raw.fill(0);
  }
}

/** Randomness for one sealed field. Tests pass fixed values; callers never do. */
export interface VeniceSealRandomness {
  ephemeralSecretKey: Uint8Array;
  iv: Uint8Array;
}

/** Seals text (or its UTF-8 bytes) to a recipient's public key (65 uncompressed bytes). */
export async function veniceSeal(
  plaintext: string | Uint8Array,
  recipientPublicKey: Uint8Array,
  randomness?: VeniceSealRandomness,
): Promise<string> {
  const ephemeralSecretKey = randomness
    ? new Uint8Array(randomness.ephemeralSecretKey)
    : secp256k1.utils.randomSecretKey();
  const iv = new Uint8Array(randomness?.iv ?? crypto.getRandomValues(new Uint8Array(IV_BYTES)));
  if (iv.length !== IV_BYTES || recipientPublicKey.length !== PUBLIC_KEY_BYTES)
    throw new RangeError('Venice sealing needs a 12-byte IV and an uncompressed public key.');
  try {
    const key = await aesKey(ephemeralSecretKey, recipientPublicKey, 'encrypt');
    const sealed = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, tagLength: TAG_BYTES * 8 },
        key,
        new Uint8Array(typeof plaintext === 'string' ? utf8ToBytes(plaintext) : plaintext),
      ),
    );
    const out = new Uint8Array(HEADER_BYTES + sealed.length);
    out.set(secp256k1.getPublicKey(ephemeralSecretKey, false), 0);
    out.set(iv, PUBLIC_KEY_BYTES);
    out.set(sealed, HEADER_BYTES);
    return bytesToHex(out);
  } finally {
    ephemeralSecretKey.fill(0);
  }
}

/**
 * Opens one sealed field with the recipient's secret key and returns the plaintext bytes.
 * Throws `undecryptable-response` for anything that is not a sealed field for this key.
 */
export async function veniceOpen(
  sealedHex: string,
  recipientSecretKey: Uint8Array,
): Promise<Uint8Array> {
  const bytes = isVeniceSealed(sealedHex) ? hexBytes(sealedHex) : undefined;
  const senderKey = bytes?.subarray(0, PUBLIC_KEY_BYTES);
  if (!bytes || !senderKey || senderKey[0] !== 0x04)
    throw new AssistantTeeError('undecryptable-response');
  try {
    const key = await aesKey(recipientSecretKey, senderKey, 'decrypt');
    return new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: bytes.subarray(PUBLIC_KEY_BYTES, HEADER_BYTES),
          tagLength: TAG_BYTES * 8,
        },
        key,
        bytes.subarray(HEADER_BYTES),
      ),
    );
  } catch {
    throw new AssistantTeeError('undecryptable-response');
  }
}
