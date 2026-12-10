import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { base58check, bech32 } from '@scure/base';
import type { LiquidNetwork } from './network';

/**
 * Liquid address encodings for the two supported script types. A confidential address carries
 * the output's blinding public key next to the script program; the unconfidential address is
 * the same script without it. Prefixes follow the Elements chain parameters of each network.
 */
interface AddressParameters {
  /** Human-readable part of unconfidential segwit addresses (bech32). */
  segwit: string;
  /** Human-readable part of confidential segwit addresses (blech32). */
  blech32: string;
  /** Base58 version byte of P2SH addresses. */
  scriptHash: number;
  /** Base58 prefix byte of confidential base58 addresses. */
  confidential: number;
}

const PARAMETERS: Readonly<Record<LiquidNetwork, AddressParameters>> = {
  liquid: { segwit: 'ex', blech32: 'lq', scriptHash: 39, confidential: 12 },
  liquidtestnet: { segwit: 'tex', blech32: 'tlq', scriptHash: 19, confidential: 23 },
};

const base58 = base58check(sha256);
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
// Blech32 (Elements): bech32 with a 60-bit checksum of 12 characters.
const BLECH32_GENERATOR = [
  0x7d52fba40bd886n,
  0x5e8dbf1a03950cn,
  0x1c3a3c74072a18n,
  0x385d72fa0e5139n,
  0x7093e5a608865bn,
];
const BLECH32_CONSTANT = 1n;

function blech32Polymod(values: number[]): bigint {
  let checksum = 1n;
  for (const value of values) {
    const top = checksum >> 55n;
    checksum = ((checksum & 0x7fffffffffffffn) << 5n) ^ BigInt(value);
    for (let bit = 0; bit < 5; bit++)
      if ((top >> BigInt(bit)) & 1n) checksum ^= BLECH32_GENERATOR[bit];
  }
  return checksum;
}

/** Blech32 encoding of a witness version 0 program with its blinding public key. */
function encodeBlech32(prefix: string, words: number[]): string {
  const expanded = [
    ...[...prefix].map((character) => character.charCodeAt(0) >> 5),
    0,
    ...[...prefix].map((character) => character.charCodeAt(0) & 31),
  ];
  const checksum =
    blech32Polymod([...expanded, ...words, ...Array<number>(12).fill(0)]) ^ BLECH32_CONSTANT;
  const tail = Array.from({ length: 12 }, (_, index) =>
    Number((checksum >> BigInt(5 * (11 - index))) & 31n),
  );
  return `${prefix}1${[...words, ...tail].map((word) => CHARSET[word]).join('')}`;
}

/** Addresses of a P2WPKH output (`elwpkh`): `program` is the 20-byte key hash. */
export function witnessKeyHashAddresses(
  network: LiquidNetwork,
  program: Uint8Array,
  blindingPublicKey: Uint8Array,
): { address: string; unconfidentialAddress: string } {
  const parameters = PARAMETERS[network];
  return {
    address: encodeBlech32(parameters.blech32, [
      0,
      ...bech32.toWords(concatBytes(blindingPublicKey, program)),
    ]),
    unconfidentialAddress: bech32.encode(parameters.segwit, [0, ...bech32.toWords(program)]),
  };
}

/** Addresses of a P2SH output (`elsh(wpkh)`): `hash` is the 20-byte script hash. */
export function scriptHashAddresses(
  network: LiquidNetwork,
  hash: Uint8Array,
  blindingPublicKey: Uint8Array,
): { address: string; unconfidentialAddress: string } {
  const parameters = PARAMETERS[network];
  return {
    address: base58.encode(
      concatBytes(
        Uint8Array.of(parameters.confidential, parameters.scriptHash),
        blindingPublicKey,
        hash,
      ),
    ),
    unconfidentialAddress: base58.encode(concatBytes(Uint8Array.of(parameters.scriptHash), hash)),
  };
}
