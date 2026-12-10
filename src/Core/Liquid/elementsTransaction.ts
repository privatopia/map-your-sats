import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';

/**
 * Decoder for serialized Elements (Liquid) transactions. It reads exactly what watching a
 * wallet needs: outpoints, the peg-in and issuance flags with the peg-in witness, each output's
 * asset, value and nonce (explicit or committed), its script and range proof. It computes the
 * txid from the serialization without witness data. Signatures and proofs are not checked;
 * unblinding verifies an output's commitments before it reports a value.
 */

export class ElementsDecodeError extends Error {
  constructor() {
    super('The Elements transaction could not be read.');
    this.name = 'ElementsDecodeError';
  }
}

/** Upper bound for one serialized transaction: the Liquid block weight limit in bytes. */
export const MAX_ELEMENTS_TRANSACTION_BYTES = 4_000_000;

export type ConfidentialField =
  | { kind: 'null' }
  | { kind: 'explicit'; bytes: Uint8Array }
  | { kind: 'commitment'; bytes: Uint8Array };

export interface ElementsPegin {
  /** Bitcoin outpoint the peg-in claims, txid in display order. */
  txid: string;
  vout: number;
  /** From the peg-in witness when present: value in satoshis, asset and parent genesis hash,
   * the last two in display order. */
  witness?: { value: bigint; asset: string; parentGenesis: string };
}

export interface ElementsInput {
  /** Previous txid in display order. */
  txid: string;
  vout: number;
  coinbase: boolean;
  issuance: boolean;
  pegin?: ElementsPegin;
}

export interface ElementsOutput {
  /** Explicit: 33 bytes, prefix 0x01 and the asset ID in internal byte order. Commitment: a
   * 33-byte blinded generator. */
  asset: ConfidentialField;
  /** Explicit: 9 bytes, prefix 0x01 and a big-endian amount. Commitment: 33 bytes. */
  value: ConfidentialField;
  /** Commitment: the sender's 33-byte ephemeral public key. */
  nonce: ConfidentialField;
  script: Uint8Array;
  rangeProof: Uint8Array;
  surjectionProof: Uint8Array;
}

export interface ElementsTransaction {
  txid: string;
  version: number;
  locktime: number;
  inputs: ElementsInput[];
  outputs: ElementsOutput[];
}

const OUTPOINT_ISSUANCE_FLAG = 0x80000000;
const OUTPOINT_PEGIN_FLAG = 0x40000000;
const OUTPOINT_INDEX_MASK = 0x3fffffff;
const NULL_INDEX = 0xffffffff;

/** Display-order hex of bytes stored in internal (little-endian) order. */
export function reversedHex(bytes: Uint8Array): string {
  return bytesToHex(Uint8Array.from(bytes).reverse());
}

class Reader {
  offset = 0;
  constructor(readonly bytes: Uint8Array) {}

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  take(length: number): Uint8Array {
    if (!Number.isSafeInteger(length) || length < 0 || length > this.remaining)
      throw new ElementsDecodeError();
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }

  peek(): number {
    if (this.remaining < 1) throw new ElementsDecodeError();
    return this.bytes[this.offset];
  }

  u8(): number {
    return this.take(1)[0];
  }

  u32(): number {
    const bytes = this.take(4);
    return (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
  }

  u64(): bigint {
    const low = BigInt(this.u32());
    const high = BigInt(this.u32());
    return (high << 32n) | low;
  }

  varint(): number {
    const first = this.u8();
    if (first < 0xfd) return first;
    if (first === 0xfd) return this.u8() | (this.u8() << 8);
    if (first === 0xfe) return this.u32();
    const value = this.u64();
    if (value > BigInt(this.remaining)) throw new ElementsDecodeError();
    return Number(value);
  }

  /** A count of items that each take at least `minimum` bytes. */
  count(minimum: number): number {
    const count = this.varint();
    if (count * minimum > this.remaining) throw new ElementsDecodeError();
    return count;
  }

  varBytes(): Uint8Array {
    return this.take(this.varint());
  }

  stack(): Uint8Array[] {
    const count = this.count(1);
    return Array.from({ length: count }, () => this.varBytes());
  }
}

function confidential(
  reader: Reader,
  explicitLength: number,
  commitmentPrefixes: readonly number[],
): ConfidentialField {
  const prefix = reader.peek();
  if (prefix === 0) {
    reader.take(1);
    return { kind: 'null' };
  }
  if (prefix === 1) return { kind: 'explicit', bytes: reader.take(explicitLength) };
  if (commitmentPrefixes.includes(prefix)) return { kind: 'commitment', bytes: reader.take(33) };
  throw new ElementsDecodeError();
}

const readAsset = (reader: Reader) => confidential(reader, 33, [0x0a, 0x0b]);
const readValue = (reader: Reader) => confidential(reader, 9, [0x08, 0x09]);
const readNonce = (reader: Reader) => confidential(reader, 33, [0x02, 0x03]);

export function explicitAssetId(field: ConfidentialField): string | undefined {
  return field.kind === 'explicit' ? reversedHex(field.bytes.subarray(1)) : undefined;
}

export function explicitValue(field: ConfidentialField): bigint | undefined {
  if (field.kind !== 'explicit') return undefined;
  let value = 0n;
  for (const byte of field.bytes.subarray(1)) value = (value << 8n) | BigInt(byte);
  return value;
}

function u64LittleEndian(bytes: Uint8Array): bigint {
  let value = 0n;
  for (let index = bytes.length - 1; index >= 0; index--)
    value = (value << 8n) | BigInt(bytes[index]);
  return value;
}

/** Decode a serialized Elements transaction. Throws `ElementsDecodeError` on any malformed,
 * truncated or over-long input; never returns a partial transaction. */
export function decodeElementsTransaction(hex: string): ElementsTransaction {
  if (
    typeof hex !== 'string' ||
    hex.length === 0 ||
    hex.length > MAX_ELEMENTS_TRANSACTION_BYTES * 2 ||
    hex.length % 2 !== 0 ||
    !/^[0-9a-fA-F]+$/.test(hex)
  )
    throw new ElementsDecodeError();
  const bytes = hexToBytes(hex);
  const reader = new Reader(bytes);
  const version = reader.u32();
  const flagOffset = reader.offset;
  const flag = reader.u8();
  if (flag !== 0 && flag !== 1) throw new ElementsDecodeError();

  // Smallest input: outpoint 36, empty script 1, sequence 4.
  const inputCount = reader.count(41);
  const inputs: ElementsInput[] = [];
  for (let n = 0; n < inputCount; n++) {
    const txid = reversedHex(reader.take(32));
    const rawIndex = reader.u32();
    const coinbase = rawIndex === NULL_INDEX;
    const issuance = !coinbase && (rawIndex & OUTPOINT_ISSUANCE_FLAG) !== 0;
    const pegin = !coinbase && (rawIndex & OUTPOINT_PEGIN_FLAG) !== 0;
    const vout = coinbase ? rawIndex : rawIndex & OUTPOINT_INDEX_MASK;
    reader.varBytes(); // scriptSig
    reader.u32(); // sequence
    if (issuance) {
      reader.take(32); // blinding nonce
      reader.take(32); // asset entropy
      readValue(reader); // issued amount
      readValue(reader); // inflation keys
    }
    inputs.push({
      txid,
      vout,
      coinbase,
      issuance,
      ...(pegin && { pegin: { txid, vout } }),
    });
  }

  // Smallest output: three null fields 3, empty script 1.
  const outputCount = reader.count(4);
  const outputs: ElementsOutput[] = [];
  for (let n = 0; n < outputCount; n++) {
    const asset = readAsset(reader);
    const value = readValue(reader);
    const nonce = readNonce(reader);
    const script = reader.varBytes();
    outputs.push({
      asset,
      value,
      nonce,
      script,
      rangeProof: new Uint8Array(0),
      surjectionProof: new Uint8Array(0),
    });
  }
  const locktime = reader.u32();
  const baseEnd = reader.offset;

  if (flag === 1) {
    for (const input of inputs) {
      reader.varBytes(); // issuance amount range proof
      reader.varBytes(); // inflation keys range proof
      reader.stack(); // script witness
      const peginWitness = reader.stack();
      if (input.pegin && peginWitness.length > 0) {
        const [value, asset, genesis] = peginWitness;
        if (
          peginWitness.length !== 6 ||
          value.length !== 8 ||
          asset.length !== 32 ||
          genesis.length !== 32
        )
          throw new ElementsDecodeError();
        input.pegin.witness = {
          value: u64LittleEndian(value),
          asset: reversedHex(asset),
          parentGenesis: reversedHex(genesis),
        };
      } else if (!input.pegin && peginWitness.length > 0) throw new ElementsDecodeError();
    }
    for (const output of outputs) {
      output.surjectionProof = reader.varBytes();
      output.rangeProof = reader.varBytes();
    }
  }
  if (reader.remaining !== 0) throw new ElementsDecodeError();

  const withoutWitness = concatBytes(
    bytes.subarray(0, flagOffset),
    Uint8Array.of(0),
    bytes.subarray(flagOffset + 1, baseEnd),
  );
  const txid = reversedHex(sha256(sha256(withoutWitness)));
  return { txid, version, locktime, inputs, outputs };
}
