import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hmac } from '@noble/hashes/hmac.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { HDKey } from '@scure/bip32';
import { derivePublicChild, parseExtendedPublicKey } from '../Bitcoin/extendedPublicKey';
import { scriptHash } from '../Bitcoin/scripts';
import { descriptorChecksum } from './descriptorChecksum';
import {
  BIP32_VERSIONS,
  LIQUID_SCRIPT_TYPES,
  parseCtDescriptorText,
  type CtDescriptor,
} from './descriptor';
import { scriptHashAddresses, witnessKeyHashAddresses } from './liquidAddress';
import { bitcoinNetworkForLiquid, isLiquidNetwork, type LiquidNetwork } from './network';
import {
  LIQUID_MAX_DERIVATION_INDEX,
  LiquidPrimitiveError,
  type LiquidBlindingKey,
  type LiquidBranch,
  type LiquidDerivedScript,
  type LiquidScriptSlot,
} from './primitives';

/**
 * Watch-only CT descriptors: the strict parser, script derivation and blinding keys, SLIP-77 or
 * ELIP-150 view keys. Only `ct(<blinding key>,elwpkh(<key>/<0;1>/*))` and
 * `ct(<blinding key>,elsh(wpkh(...)))` exist here. No function returns or throws a message
 * containing the blinding key.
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
  const { masterBlindingKey, viewKey } = descriptor ?? {};
  if (
    !descriptor ||
    !isLiquidNetwork(descriptor.network) ||
    !LIQUID_SCRIPT_TYPES.includes(descriptor.scriptType) ||
    (masterBlindingKey === undefined) === (viewKey === undefined) ||
    (masterBlindingKey !== undefined &&
      (typeof masterBlindingKey !== 'string' || !HEX_KEY.test(masterBlindingKey))) ||
    (viewKey !== undefined &&
      (typeof viewKey?.key !== 'string' || typeof viewKey.ranged !== 'boolean')) ||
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
function slip77PrivateKey(masterBlindingKey: string, script: Uint8Array): Uint8Array {
  const key = hmac(sha256, hexToBytes(masterBlindingKey), script);
  // A key outside the curve order has probability below 2^-127; refuse rather than reduce.
  if (!secp256k1.utils.isValidSecretKey(key)) throw new LiquidPrimitiveError('invalid-derivation');
  return key;
}

const CURVE_ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const ELIP150_TAG = sha256(utf8ToBytes('CT-Blinding-Key/1.0'));

/** The view key's private key for one script: the key itself, or that of the script's branch and
 * index when the view key is written `/<0;1>/*`. */
function viewPrivateKey(descriptor: CtDescriptor, slot: LiquidScriptSlot | undefined): HDKey {
  const { viewKey } = descriptor;
  try {
    let node = HDKey.fromExtendedKey(viewKey!.key, BIP32_VERSIONS[descriptor.network]);
    if (viewKey!.ranged) {
      const { branch, index } = slot ?? {};
      if (
        (branch !== 0 && branch !== 1) ||
        !Number.isSafeInteger(index) ||
        index! < 0 ||
        index! >= LIQUID_MAX_DERIVATION_INDEX
      )
        throw new Error();
      // BIP32 skips an index only when the tweak is invalid; never relabel another index.
      const child = node.deriveChild(branch).deriveChild(index!);
      if (child.index !== index) throw new Error();
      node = child;
    }
    if (!node.privateKey || !node.publicKey) throw new Error();
    return node;
  } catch {
    throw new LiquidPrimitiveError('invalid-derivation');
  }
}

/**
 * ELIP-150 blinding private key of one output script: k + H(K, script) with the BIP-340 tagged
 * hash "CT-Blinding-Key/1.0" over the compressed public key K and the length-prefixed script.
 */
function elip150PrivateKey(view: HDKey, script: Uint8Array): Uint8Array {
  if (script.length >= 0xfd) throw new LiquidPrimitiveError('invalid-derivation');
  const tweak = BigInt(
    '0x' +
      bytesToHex(
        sha256(
          concatBytes(
            ELIP150_TAG,
            ELIP150_TAG,
            view.publicKey!,
            Uint8Array.of(script.length),
            script,
          ),
        ),
      ),
  );
  if (tweak >= CURVE_ORDER) throw new LiquidPrimitiveError('invalid-derivation');
  const key = (BigInt('0x' + bytesToHex(view.privateKey!)) + tweak) % CURVE_ORDER;
  if (key === 0n) throw new LiquidPrimitiveError('invalid-derivation');
  return hexToBytes(key.toString(16).padStart(64, '0'));
}

function blindingPrivateKey(
  descriptor: CtDescriptor,
  script: Uint8Array,
  slot: LiquidScriptSlot | undefined,
): Uint8Array {
  return descriptor.masterBlindingKey !== undefined
    ? slip77PrivateKey(descriptor.masterBlindingKey, script)
    : elip150PrivateKey(viewPrivateKey(descriptor, slot), script);
}

export function blindingKeyFor(
  descriptor: CtDescriptor,
  scriptPubKey: string,
  slot?: LiquidScriptSlot,
): LiquidBlindingKey {
  return bytesToHex(
    blindingPrivateKey(checkedDescriptor(descriptor), scriptBytes(scriptPubKey), slot),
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
  const blindingPublicKey = secp256k1.getPublicKey(
    blindingPrivateKey(checked, script, { branch, index }),
    true,
  );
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
