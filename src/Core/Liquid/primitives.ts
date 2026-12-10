import type { CtDescriptor } from './descriptor';
import type { LiquidNetwork } from './network';

/** Receive (0) or change (1) branch of a descriptor. */
export type LiquidBranch = 0 | 1;

/** Where a script sits in its descriptor: branch and derivation index. */
export interface LiquidScriptSlot {
  branch: LiquidBranch;
  index: number;
}

export interface LiquidDerivedScript {
  branch: LiquidBranch;
  index: number;
  /** Output script, lowercase hex. */
  scriptPubKey: string;
  /** Electrum script hash: SHA-256 of the output script, byte-reversed, lowercase hex. */
  scripthash: string;
  /** Confidential address as wallets display it. Public: it carries the blinding public key. */
  address: string;
  /** The same script without the blinding public key. */
  unconfidentialAddress: string;
}

/** A per-script blinding private key derived from the descriptor's blinding key. Secret: it is
 * never stored, sent, logged or exported; derive it again when needed. */
export type LiquidBlindingKey = string & { readonly __liquidBlindingKey: unique symbol };

export interface LiquidDecodedInput {
  txid: string;
  vout: number;
  /** Bitcoin outpoint a peg-in input claims. */
  pegin?: { txid: string; vout: number };
  /** The input issues or reissues an asset. */
  issuance?: boolean;
}

export interface LiquidDecodedOutput {
  index: number;
  /** Output script, lowercase hex; empty for the fee output. */
  scriptPubKey: string;
  fee: boolean;
  /** Present when the asset is explicit on chain. */
  asset?: string;
  /** Present when the amount is explicit on chain. */
  amount?: bigint;
  /** The asset or amount is hidden behind a commitment. */
  confidential: boolean;
  /** Implementation-owned data `unblindOutput` needs (commitments, nonce, proofs). In memory
   * only: never persisted, sent or logged. */
  readonly commitments?: unknown;
}

export interface LiquidDecodedTransaction {
  txid: string;
  inputs: LiquidDecodedInput[];
  outputs: LiquidDecodedOutput[];
}

export interface LiquidUnblindedValue {
  /** Asset ID, lowercase hex in display order. */
  asset: string;
  /** Integer base units. */
  amount: bigint;
}

export type LiquidPrimitiveErrorCode =
  | 'invalid-descriptor'
  | 'invalid-derivation'
  | 'invalid-transaction'
  | 'network-mismatch'
  | 'unblind-failed'
  | 'unavailable';

const MESSAGES: Record<LiquidPrimitiveErrorCode, string> = {
  'invalid-descriptor': 'The Liquid descriptor could not be used.',
  'invalid-derivation': 'The Liquid address index is outside the supported range.',
  'invalid-transaction': 'The Liquid transaction could not be read.',
  'network-mismatch': 'The Liquid transaction belongs to a different network.',
  'unblind-failed': 'The Liquid output could not be unblinded with this wallet’s key.',
  unavailable: 'Liquid support could not be loaded.',
};

/** A failed primitive operation. The message never contains keys, scripts or transaction data. */
export class LiquidPrimitiveError extends Error {
  constructor(readonly code: LiquidPrimitiveErrorCode) {
    super(MESSAGES[code]);
    this.name = 'LiquidPrimitiveError';
  }
}

/** Highest derivation index (exclusive): unhardened BIP32 children only. */
export const LIQUID_MAX_DERIVATION_INDEX = 0x80000000;

/**
 * Native Liquid operations the browser needs to watch a wallet. Implementations are pure and
 * synchronous once loaded, hold no state between calls and never contact the network.
 * Failures throw `LiquidDescriptorError` (descriptor text) or `LiquidPrimitiveError`.
 */
export interface LiquidPrimitives {
  /** Accepts exactly the forms `parseCtDescriptorText` accepts, verifies the checksum when
   * present and the key material. */
  parseCtDescriptor(text: string, network: LiquidNetwork): CtDescriptor;
  deriveScript(descriptor: CtDescriptor, branch: LiquidBranch, index: number): LiquidDerivedScript;
  /** Blinding private key of one output script of this wallet: SLIP-77, or ELIP-150 from the
   * view key. A view key written `/<0;1>/*` needs the script's `slot`; without it the call
   * throws `invalid-derivation`. */
  blindingKeyFor(
    descriptor: CtDescriptor,
    scriptPubKey: string,
    slot?: LiquidScriptSlot,
  ): LiquidBlindingKey;
  decodeTransaction(hex: string, network: LiquidNetwork): LiquidDecodedTransaction;
  /** Throws `unblind-failed` when the key does not open the output; never returns a zero for
   * an output it cannot open. An explicit output returns its explicit values. */
  unblindOutput(output: LiquidDecodedOutput, key: LiquidBlindingKey): LiquidUnblindedValue;
}
