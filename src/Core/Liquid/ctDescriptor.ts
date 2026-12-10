import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hmac } from '@noble/hashes/hmac.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';
import { derivePublicChild, parseExtendedPublicKey } from '../Bitcoin/extendedPublicKey';
import { scriptHash } from '../Bitcoin/scripts';
import { descriptorChecksum } from './descriptorChecksum';
import { LIQUID_SCRIPT_TYPES, parseCtDescriptorText, type CtDescriptor } from './descriptor';
import { scriptHashAddresses, witnessKeyHashAddresses } from './liquidAddress';
import { bitcoinNetworkForLiquid, isLiquidNetwork, type LiquidNetwork } from './network';
import {
  LIQUID_MAX_DERIVATION_INDEX,
  LiquidPrimitiveError,
  type LiquidBlindingKey,
  type LiquidBranch,
  type LiquidDerivedScript,
} from './primitives';

/**
 * Watch-only CT descriptors: the strict parser, script derivation and SLIP-77 blinding keys.
 * Only `ct(slip77(<key>),elwpkh(<key>/<0;1>/*))` and `ct(slip77(<key>),elsh(wpkh(...)))` exist
 * here. No function returns or throws a message containing the master blinding key.
 */

const HEX_KEY = /^[0-9a-f]{64}$/;

/**
 * Parse descriptor text: the structural rules of `parseCtDescriptorText` first, then the
 * descriptor checksum when one is present. The checksum covers the text as written.
 */
export function parseCtDescriptor(text: string, network: LiquidNetwork): CtDescriptor {
  const descriptor = parseCtDescriptorText(text, network);
  const trimmed = text.trim();
  const hash = trimmed.lastIndexOf('#');
  if (hash >= 0) {
    const checksum = trimmed.slice(hash + 1);
    if (descriptorChecksum(trimmed.slice(0, hash)) !== checksum)
      throw new LiquidPrimitiveError('invalid-descriptor');
  }
  return descriptor;
}

/** Only descriptors this module could have produced reach key derivation. */
function checkedDescriptor(descriptor: CtDescriptor): CtDescriptor {
  if (
    !descriptor ||
    !isLiquidNetwork(descriptor.network) ||
    !LIQUID_SCRIPT_TYPES.includes(descriptor.scriptType) ||
    typeof descriptor.masterBlindingKey !== 'string' ||
    !HEX_KEY.test(descriptor.masterBlindingKey) ||
    typeof descriptor.key !== 'string'
  )
    throw new LiquidPrimitiveError('invalid-descriptor');
  return descriptor;
}

function hash160(bytes: Uint8Array): Uint8Array {
  return ripemd160(sha256(bytes));
}

function scriptBytes(scriptPubKey: string): Uint8Array {
  if (typeof scriptPubKey !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(scriptPubKey))
    throw new LiquidPrimitiveError('invalid-derivation');
  return hexToBytes(scriptPubKey);
}

/** SLIP-77 blinding private key of one output script: HMAC-SHA256(master key, script). */
function slip77PrivateKey(descriptor: CtDescriptor, script: Uint8Array): Uint8Array {
  const key = hmac(sha256, hexToBytes(descriptor.masterBlindingKey), script);
  // A key outside the curve order has probability below 2^-127; refuse rather than reduce.
  if (!secp256k1.utils.isValidSecretKey(key)) throw new LiquidPrimitiveError('invalid-derivation');
  return key;
}

export function blindingKeyFor(descriptor: CtDescriptor, scriptPubKey: string): LiquidBlindingKey {
  return bytesToHex(
    slip77PrivateKey(checkedDescriptor(descriptor), scriptBytes(scriptPubKey)),
  ) as LiquidBlindingKey;
}

export function deriveScript(
  descriptor: CtDescriptor,
  branch: LiquidBranch,
  index: number,
): LiquidDerivedScript {
  const checked = checkedDescriptor(descriptor);
  if (
    (branch !== 0 && branch !== 1) ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= LIQUID_MAX_DERIVATION_INDEX
  )
    throw new LiquidPrimitiveError('invalid-derivation');
  let publicKey: Uint8Array;
  try {
    const { node } = parseExtendedPublicKey(checked.key, bitcoinNetworkForLiquid(checked.network));
    const child = derivePublicChild(derivePublicChild(node, branch), index);
    if (!child.publicKey) throw new Error();
    publicKey = child.publicKey;
  } catch {
    // BIP32 skips an index only when the tweak is invalid (probability below 2^-127).
    throw new LiquidPrimitiveError('invalid-derivation');
  }
  const program = hash160(publicKey);
  const witnessScript = concatBytes(Uint8Array.of(0x00, 0x14), program);
  const script =
    checked.scriptType === 'elwpkh'
      ? witnessScript
      : concatBytes(Uint8Array.of(0xa9, 0x14), hash160(witnessScript), Uint8Array.of(0x87));
  const blindingPublicKey = secp256k1.getPublicKey(slip77PrivateKey(checked, script), true);
  const addresses =
    checked.scriptType === 'elwpkh'
      ? witnessKeyHashAddresses(checked.network, program, blindingPublicKey)
      : scriptHashAddresses(checked.network, script.subarray(2, 22), blindingPublicKey);
  return {
    branch,
    index,
    scriptPubKey: bytesToHex(script),
    scripthash: scriptHash(script),
    ...addresses,
  };
}
