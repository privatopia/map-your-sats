import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { scriptHash } from '../Bitcoin/scripts';
import { parseCtDescriptorText, type CtDescriptor } from './descriptor';
import type { LiquidNetwork } from './network';
import {
  LIQUID_MAX_DERIVATION_INDEX,
  LiquidPrimitiveError,
  type LiquidBlindingKey,
  type LiquidBranch,
  type LiquidDecodedOutput,
  type LiquidDecodedTransaction,
  type LiquidDerivedScript,
  type LiquidPrimitives,
  type LiquidScriptSlot,
  type LiquidUnblindedValue,
} from './primitives';

/**
 * Deterministic stand-in for the Liquid primitives, for tests only. It accepts the same
 * descriptor forms and fails in the same ways, but its scripts, addresses and transactions
 * are synthetic: they exist on no chain. Blinding keys follow SLIP-77 (HMAC-SHA256 of the
 * script under the master blinding key); unblinding succeeds only with the key the output
 * was blinded to.
 */

export interface FakeLiquidOutput {
  /** `blinded`: confidential on chain, opened only by `blindedTo`. */
  kind: 'explicit' | 'blinded' | 'fee';
  /** Output script hex; omitted for the fee output. */
  scriptPubKey?: string;
  asset: string;
  amount: bigint | number;
  /** Key the output is blinded to; any other key fails to unblind it. */
  blindedTo?: LiquidBlindingKey;
}

export interface FakeLiquidTransaction {
  network: LiquidNetwork;
  inputs: { txid: string; vout: number; pegin?: { txid: string; vout: number } }[];
  outputs: FakeLiquidOutput[];
}

const MAGIC = 'fake-liquid-transaction:';
const FOREIGN_LOCK = 'foreign';

/** Encode a synthetic transaction as the hex `decodeTransaction` reads. Its txid is the
 * SHA-256 of that encoding. */
export function encodeFakeLiquidTransaction(transaction: FakeLiquidTransaction): string {
  const json = JSON.stringify({
    ...transaction,
    outputs: transaction.outputs.map(({ blindedTo, amount, ...output }) => ({
      ...output,
      amount: BigInt(amount).toString(),
      ...(output.kind === 'blinded' && {
        lock: blindedTo ? bytesToHex(sha256(hexToBytes(blindedTo))) : FOREIGN_LOCK,
      }),
    })),
  });
  return bytesToHex(utf8ToBytes(MAGIC + json));
}

export function fakeLiquidTxid(hex: string): string {
  return bytesToHex(sha256(hexToBytes(hex)));
}

function digest(...parts: string[]): string {
  return bytesToHex(sha256(utf8ToBytes(parts.join('|'))));
}

function deriveScript(
  descriptor: CtDescriptor,
  branch: LiquidBranch,
  index: number,
): LiquidDerivedScript {
  if (
    (branch !== 0 && branch !== 1) ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= LIQUID_MAX_DERIVATION_INDEX
  )
    throw new LiquidPrimitiveError('invalid-derivation');
  const program = digest('script', descriptor.key, String(branch), String(index)).slice(0, 40);
  const scriptPubKey = descriptor.scriptType === 'elwpkh' ? `0014${program}` : `a914${program}87`;
  const testnet = descriptor.network === 'liquidtestnet';
  const blindingPublic = digest(
    'blinding',
    fakeBlindingSecret(descriptor, { branch, index }),
    scriptPubKey,
  );
  return {
    branch,
    index,
    scriptPubKey,
    scripthash: scriptHash(hexToBytes(scriptPubKey)),
    address: `${testnet ? 'tlq' : 'lq'}1fake${blindingPublic.slice(0, 16)}${program}`,
    unconfidentialAddress: `${testnet ? 'tex' : 'ex'}1fake${program}`,
  };
}

/** The fake's blinding secret: the SLIP-77 master key, or a digest of the view key and, for a
 * ranged view key, the script's slot. */
function fakeBlindingSecret(descriptor: CtDescriptor, slot?: LiquidScriptSlot): string {
  if (descriptor.masterBlindingKey !== undefined) return descriptor.masterBlindingKey;
  const view = descriptor.viewKey!;
  if (view.ranged && !slot) throw new LiquidPrimitiveError('invalid-derivation');
  return digest('view', view.key, view.ranged ? `${slot!.branch}/${slot!.index}` : '');
}

function blindingKeyFor(
  descriptor: CtDescriptor,
  scriptPubKey: string,
  slot?: LiquidScriptSlot,
): LiquidBlindingKey {
  return bytesToHex(
    hmac(sha256, hexToBytes(fakeBlindingSecret(descriptor, slot)), hexToBytes(scriptPubKey)),
  ) as LiquidBlindingKey;
}

function decodeTransaction(hex: string, network: LiquidNetwork): LiquidDecodedTransaction {
  let parsed: Omit<FakeLiquidTransaction, 'outputs'> & {
    outputs: (Omit<FakeLiquidOutput, 'amount' | 'blindedTo'> & { amount: string; lock?: string })[];
  };
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(hexToBytes(hex));
    if (!text.startsWith(MAGIC)) throw new Error();
    parsed = JSON.parse(text.slice(MAGIC.length));
  } catch {
    throw new LiquidPrimitiveError('invalid-transaction');
  }
  if (parsed.network !== network) throw new LiquidPrimitiveError('network-mismatch');
  return {
    txid: fakeLiquidTxid(hex),
    inputs: parsed.inputs.map((input) => ({
      txid: input.txid,
      vout: input.vout,
      ...(input.pegin && { pegin: input.pegin }),
    })),
    outputs: parsed.outputs.map((output, index): LiquidDecodedOutput => {
      const amount = BigInt(output.amount);
      if (output.kind === 'blinded')
        return {
          index,
          scriptPubKey: output.scriptPubKey ?? '',
          fee: false,
          confidential: true,
          commitments: { lock: output.lock, asset: output.asset, amount },
        };
      return {
        index,
        scriptPubKey: output.kind === 'fee' ? '' : (output.scriptPubKey ?? ''),
        fee: output.kind === 'fee',
        asset: output.asset,
        amount,
        confidential: false,
      };
    }),
  };
}

function unblindOutput(output: LiquidDecodedOutput, key: LiquidBlindingKey): LiquidUnblindedValue {
  if (!output.confidential) {
    if (output.asset === undefined || output.amount === undefined)
      throw new LiquidPrimitiveError('unblind-failed');
    return { asset: output.asset, amount: output.amount };
  }
  const secrets = output.commitments as { lock?: string; asset?: string; amount?: bigint };
  if (
    !secrets ||
    secrets.lock === FOREIGN_LOCK ||
    secrets.lock !== bytesToHex(sha256(hexToBytes(key))) ||
    secrets.asset === undefined ||
    secrets.amount === undefined
  )
    throw new LiquidPrimitiveError('unblind-failed');
  return { asset: secrets.asset, amount: secrets.amount };
}

export function createFakeLiquidPrimitives(): LiquidPrimitives {
  return {
    parseCtDescriptor: parseCtDescriptorText,
    deriveScript,
    blindingKeyFor,
    decodeTransaction,
    unblindOutput,
  };
}

/** A syntactically valid descriptor for the fake, built from a public test key. */
export function fakeCtDescriptorText(
  key: string,
  masterBlindingKey = '0'.repeat(63) + '1',
  scriptType: CtDescriptor['scriptType'] = 'elwpkh',
): string {
  const expression = `${key}/<0;1>/*`;
  return `ct(slip77(${masterBlindingKey}),${
    scriptType === 'elwpkh' ? `elwpkh(${expression})` : `elsh(wpkh(${expression}))`
  })`;
}
