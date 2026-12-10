import { secp256k1 } from '@noble/curves/secp256k1.js';
import { equalBytes } from '@noble/curves/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { reversedHex, type ElementsOutput } from './elementsTransaction';
import {
  LiquidPrimitiveError,
  type LiquidBlindingKey,
  type LiquidUnblindedValue,
} from './primitives';

/**
 * Opening a confidential output with its blinding private key, as Elements does: the shared
 * secret with the output's nonce point gives the range proof nonce; rewinding the range proof
 * recovers the amount, the asset ID and the asset blinding factor. The result counts only when
 * the commitments check out: rewinding re-creates the value commitment, and the asset ID with
 * its blinding factor must re-create the asset commitment. Anything else is `unblind-failed`.
 */

/** The parts of the confidential-transactions library unblinding needs. */
export interface ConfidentialLibrary {
  /** SHA-256 of the compressed shared point (libsecp256k1's default ECDH hash). */
  ecdh(publicKey: Uint8Array, privateKey: Uint8Array): Uint8Array;
  generator: {
    generate(seed: Uint8Array): Uint8Array;
    generateBlinded(key: Uint8Array, blinder: Uint8Array): Uint8Array;
  };
  rangeproof: {
    rewind(
      proof: Uint8Array,
      valueCommitment: Uint8Array,
      assetCommitment: Uint8Array,
      nonce: Uint8Array,
      extraCommitment?: Uint8Array,
    ): { value: string; blinder: Uint8Array; message: Uint8Array };
  };
}

/**
 * What `unblindOutput` needs from a decoded confidential output. Instances come only from this
 * module, so an object built elsewhere is never taken for real commitments. Held in memory only.
 */
export class OutputCommitments {
  readonly #output: ElementsOutput;
  private constructor(output: ElementsOutput) {
    this.#output = output;
  }

  static of(output: ElementsOutput): OutputCommitments {
    const commitments = new OutputCommitments(output);
    Object.freeze(commitments);
    return commitments;
  }

  static output(value: unknown): ElementsOutput | undefined {
    return value instanceof OutputCommitments ? value.#output : undefined;
  }

  /** Nothing about the commitments is printed or serialized. */
  toJSON(): undefined {
    return undefined;
  }
}

const KEY = /^[0-9a-f]{64}$/i;

function failed(): never {
  throw new LiquidPrimitiveError('unblind-failed');
}

/** Open a confidential output. Throws `unblind-failed` for a wrong key, a foreign output or
 * commitments that do not match; never returns a guessed or zero value. */
export function unblindConfidentialOutput(
  library: ConfidentialLibrary,
  output: ElementsOutput,
  key: LiquidBlindingKey,
): LiquidUnblindedValue {
  if (typeof key !== 'string' || !KEY.test(key)) failed();
  const privateKey = hexToBytes(key);
  if (!secp256k1.utils.isValidSecretKey(privateKey)) failed();
  const { asset, value, nonce, script, rangeProof } = output;
  if (value.kind !== 'commitment' || nonce.kind !== 'commitment' || rangeProof.length === 0)
    failed();
  if (asset.kind === 'null') failed();
  let recovered: { value: string; message: Uint8Array };
  let assetGenerator: Uint8Array;
  try {
    assetGenerator =
      asset.kind === 'commitment'
        ? asset.bytes
        : library.generator.generate(asset.bytes.subarray(1));
    const rewindNonce = sha256(library.ecdh(nonce.bytes, privateKey));
    recovered = library.rangeproof.rewind(
      rangeProof,
      value.bytes,
      assetGenerator,
      rewindNonce,
      script,
    );
  } catch {
    failed();
  }
  if (recovered.message.length < 64) failed();
  const assetId = recovered.message.subarray(0, 32);
  const assetBlinder = recovered.message.subarray(32, 64);
  if (asset.kind === 'commitment') {
    let regenerated: Uint8Array;
    try {
      regenerated = library.generator.generateBlinded(
        Uint8Array.from(assetId),
        Uint8Array.from(assetBlinder),
      );
    } catch {
      failed();
    }
    if (!equalBytes(regenerated, asset.bytes)) failed();
  } else if (!equalBytes(assetId, asset.bytes.subarray(1))) failed();
  if (!/^\d{1,20}$/.test(recovered.value)) failed();
  const amount = BigInt(recovered.value);
  if (amount >= 1n << 64n) failed();
  return { asset: reversedHex(assetId), amount };
}
