import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { AssistantTeeError } from './teeError';
import {
  VENICE_MIN_SEALED_HEX,
  isVeniceSealed,
  publicKeyAddress,
  uncompressedPublicKey,
  veniceKeyPair,
  veniceOpen,
  veniceSeal,
} from './veniceCrypto';

// Published constants: the secp256k1 generator G and 2G (SEC 2), the address of secret key 1,
// RFC 5869 test case 3 and AES-GCM test case 14 (McGrew and Viega, "The Galois/Counter Mode of
// Operation"). The sealed vectors were derived with an independent implementation (Python
// `cryptography`: ECDH on SECP256K1, HKDF-SHA256 without salt, AESGCM) from fixed keys.
const G =
  '0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8';
const TWO_G =
  '04c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee51ae168fea63dc339a3c58419466ceaeef7f632653266d0e1236431a950cfe52a';

function scalar(value: number | string): Uint8Array {
  return hexToBytes(typeof value === 'number' ? value.toString(16).padStart(64, '0') : value);
}

const SEALED_PING_TO_2G = `${G}000000000000000000000000d3ccee7c0555706aa473a9c8c12d01945c1f2609`;
const RECIPIENT_SECRET = scalar('11'.repeat(32));
const EPHEMERAL_SECRET = scalar('22'.repeat(32));
const IV = hexToBytes('000102030405060708090a0b');
const GREETING = 'Which wallet sent T1? Grüße €';
const SEALED_GREETING =
  '04466d7fcae563e5cb09a0d1870bb580344804617879a14949cf22285f1bae3f276728176c3c6431f8eeda4538dc37c865e2784f3a9e77d044f33e407797e1278a000102030405060708090a0b974397c6562ed52f658ce3b506148800f0bbae3bafe00085ecc5e605a83d930b10b7702a6155b0e97f67edb09bb8aa1a03';
const SEALED_EMPTY =
  '04466d7fcae563e5cb09a0d1870bb580344804617879a14949cf22285f1bae3f276728176c3c6431f8eeda4538dc37c865e2784f3a9e77d044f33e407797e1278a000102030405060708090a0b76a4880008281ee113560f6f35c1ab80';

async function refusal(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AssistantTeeError) return error.code;
    throw error;
  }
  return undefined;
}

describe('Venice key agreement primitives', () => {
  it('derives keys with HKDF-SHA256 where a missing salt means no salt (RFC 5869 case 3)', () => {
    const okm = hkdf(sha256, new Uint8Array(22).fill(0x0b), undefined, new Uint8Array(), 42);
    expect(bytesToHex(okm)).toBe(
      '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8',
    );
  });

  it('encrypts with AES-256-GCM and a 16-byte tag (GCM test case 14)', async () => {
    const key = await crypto.subtle.importKey('raw', new Uint8Array(32), 'AES-GCM', false, [
      'encrypt',
    ]);
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: new Uint8Array(12), tagLength: 128 },
      key,
      new Uint8Array(16),
    );
    expect(bytesToHex(new Uint8Array(sealed))).toBe(
      'cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919',
    );
  });

  it('derives the address the report data commits to', () => {
    expect(bytesToHex(publicKeyAddress(hexToBytes(G)))).toBe(
      '7e5f4552091a69125d5dfcb7b8c2659029395bdf',
    );
  });

  it('accepts only uncompressed points on the curve as model keys', () => {
    expect(uncompressedPublicKey(G)).toEqual(hexToBytes(G));
    expect(uncompressedPublicKey(G.slice(2))).toEqual(hexToBytes(G));
    expect(uncompressedPublicKey(G.toUpperCase())).toEqual(hexToBytes(G));
    const compressed = bytesToHex(secp256k1.getPublicKey(scalar(1), true));
    expect(uncompressedPublicKey(compressed)).toBeUndefined();
    expect(uncompressedPublicKey(`05${G.slice(2)}`)).toBeUndefined();
    expect(uncompressedPublicKey(`${G.slice(0, -2)}b9`)).toBeUndefined();
    expect(uncompressedPublicKey('')).toBeUndefined();
    expect(uncompressedPublicKey(`${G.slice(0, -1)}x`)).toBeUndefined();
  });
});

describe('Venice sealing', () => {
  it('matches the derived vector for ephemeral key 1 sealed to 2G', async () => {
    const sealed = await veniceSeal('ping', hexToBytes(TWO_G), {
      ephemeralSecretKey: scalar(1),
      iv: new Uint8Array(12),
    });
    expect(sealed).toBe(SEALED_PING_TO_2G);
    expect(sealed.startsWith(G)).toBe(true);
  });

  it('matches the derived vectors for multibyte and empty text', async () => {
    const recipient = secp256k1.getPublicKey(RECIPIENT_SECRET, false);
    const fixed = () => ({ ephemeralSecretKey: new Uint8Array(EPHEMERAL_SECRET), iv: IV });
    expect(await veniceSeal(GREETING, recipient, fixed())).toBe(SEALED_GREETING);
    expect(await veniceSeal('', recipient, fixed())).toBe(SEALED_EMPTY);
    expect(SEALED_EMPTY).toHaveLength(VENICE_MIN_SEALED_HEX);
  });

  it('opens the derived vectors with the recipient key', async () => {
    const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    expect(text(await veniceOpen(SEALED_PING_TO_2G, scalar(2)))).toBe('ping');
    expect(text(await veniceOpen(SEALED_GREETING, RECIPIENT_SECRET))).toBe(GREETING);
    expect(text(await veniceOpen(SEALED_GREETING.toUpperCase(), RECIPIENT_SECRET))).toBe(GREETING);
    expect(await veniceOpen(SEALED_EMPTY, RECIPIENT_SECRET)).toHaveLength(0);
  });

  it('uses a fresh ephemeral key and IV for every field', async () => {
    const { secretKey, publicKey } = veniceKeyPair();
    const first = await veniceSeal('same text', publicKey);
    const second = await veniceSeal('same text', publicKey);
    expect(first.slice(0, 130)).not.toBe(second.slice(0, 130));
    expect(first.slice(130, 154)).not.toBe(second.slice(130, 154));
    expect(new TextDecoder().decode(await veniceOpen(second, secretKey))).toBe('same text');
    expect(first).toMatch(/^04[0-9a-f]+$/);
  });

  it('refuses ciphertext that was changed, cut, or sealed to another key', async () => {
    const flip = (hex: string, index: number) =>
      `${hex.slice(0, index)}${hex[index] === '0' ? '1' : '0'}${hex.slice(index + 1)}`;
    const cases = [
      flip(SEALED_GREETING, SEALED_GREETING.length - 1), // tag
      flip(SEALED_GREETING, 170), // ciphertext
      flip(SEALED_GREETING, 140), // IV
      SEALED_GREETING.slice(0, -2),
      SEALED_GREETING.slice(0, VENICE_MIN_SEALED_HEX - 2),
      `${SEALED_GREETING}0`,
      `05${SEALED_GREETING.slice(2)}`,
      `${SEALED_GREETING.slice(0, 128)}00${SEALED_GREETING.slice(130)}`, // sender key off the curve
      'not hex at all',
    ];
    for (const sealed of cases)
      expect(await refusal(veniceOpen(sealed, RECIPIENT_SECRET))).toBe('undecryptable-response');
    expect(await refusal(veniceOpen(SEALED_GREETING, scalar(3)))).toBe('undecryptable-response');
  });

  it('recognizes the sealed shape before trying to open it', () => {
    expect(isVeniceSealed(SEALED_EMPTY)).toBe(true);
    expect(isVeniceSealed(SEALED_EMPTY.slice(0, -2))).toBe(false);
    expect(isVeniceSealed(`${SEALED_EMPTY}a`)).toBe(false);
    expect(isVeniceSealed(`${SEALED_EMPTY.slice(0, -2)}zz`)).toBe(false);
    expect(isVeniceSealed('Hello')).toBe(false);
  });
});
