import { bytesToHex } from '@noble/hashes/utils.js';
import { LBTC_ASSET_ID } from './assets';
import { blindingKeyFor, deriveScript, parseCtDescriptor } from './ctDescriptor';
import {
  decodeElementsTransaction,
  explicitAssetId,
  explicitValue,
  type ElementsTransaction,
} from './elementsTransaction';
import { isLiquidNetwork, type LiquidNetwork } from './network';
import {
  LiquidPrimitiveError,
  type LiquidBlindingKey,
  type LiquidDecodedOutput,
  type LiquidDecodedTransaction,
  type LiquidPrimitives,
  type LiquidUnblindedValue,
} from './primitives';
import {
  OutputCommitments,
  unblindConfidentialOutput,
  type ConfidentialLibrary,
} from './unblinding';

/**
 * The Liquid primitives the app uses: own CT descriptor, derivation and Elements decoding code
 * on the existing Bitcoin libraries, plus libsecp256k1-zkp (WebAssembly) for range proofs and
 * asset generators. The app loads this module on demand, the first time a workspace needs
 * Liquid, so users without Liquid never download the WebAssembly library.
 */

/** Genesis block of Bitcoin mainnet, the parent chain of Liquid. Liquid testnet has none. */
const BITCOIN_MAINNET_GENESIS = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';

function checkNetwork(transaction: ElementsTransaction, network: LiquidNetwork): void {
  const policyAsset = LBTC_ASSET_ID[network];
  for (const input of transaction.inputs) {
    const witness = input.pegin?.witness;
    if (!witness) continue;
    // A peg-in claims the network's own policy asset; Liquid pegs from Bitcoin mainnet only and
    // Liquid testnet has no parent chain at all.
    if (witness.asset !== policyAsset) throw new LiquidPrimitiveError('network-mismatch');
    if ((witness.parentGenesis === BITCOIN_MAINNET_GENESIS) !== (network === 'liquid'))
      throw new LiquidPrimitiveError('network-mismatch');
  }
}

function decodedOutput(
  output: ElementsTransaction['outputs'][number],
  index: number,
  network: LiquidNetwork,
): LiquidDecodedOutput {
  if (output.asset.kind === 'null' || output.value.kind === 'null')
    throw new LiquidPrimitiveError('invalid-transaction');
  const asset = explicitAssetId(output.asset);
  const amount = explicitValue(output.value);
  const scriptPubKey = bytesToHex(output.script);
  if (asset !== undefined && amount !== undefined) {
    const fee = output.script.length === 0;
    // Liquid pays fees in its policy asset only: another asset marks another network.
    if (fee && asset !== LBTC_ASSET_ID[network]) throw new LiquidPrimitiveError('network-mismatch');
    return { index, scriptPubKey, fee, asset, amount, confidential: false };
  }
  return {
    index,
    scriptPubKey,
    fee: false,
    ...(asset !== undefined && { asset }),
    ...(amount !== undefined && { amount }),
    confidential: true,
    commitments: OutputCommitments.of(output),
  };
}

function decodeTransaction(hex: string, network: LiquidNetwork): LiquidDecodedTransaction {
  if (!isLiquidNetwork(network)) throw new LiquidPrimitiveError('network-mismatch');
  let transaction: ElementsTransaction;
  try {
    transaction = decodeElementsTransaction(hex);
  } catch {
    throw new LiquidPrimitiveError('invalid-transaction');
  }
  checkNetwork(transaction, network);
  return {
    txid: transaction.txid,
    inputs: transaction.inputs.map((input) => ({
      txid: input.txid,
      vout: input.vout,
      ...(input.pegin && { pegin: { txid: input.pegin.txid, vout: input.pegin.vout } }),
      ...(input.issuance && { issuance: true }),
    })),
    outputs: transaction.outputs.map((output, index) => decodedOutput(output, index, network)),
  };
}

/** Liquid primitives on a loaded confidential-transactions library. */
export function createLiquidPrimitives(library: ConfidentialLibrary): LiquidPrimitives {
  return {
    parseCtDescriptor,
    deriveScript,
    blindingKeyFor,
    decodeTransaction,
    unblindOutput(output: LiquidDecodedOutput, key: LiquidBlindingKey): LiquidUnblindedValue {
      if (!output || typeof output !== 'object') throw new LiquidPrimitiveError('unblind-failed');
      if (!output.confidential) {
        if (output.asset === undefined || output.amount === undefined)
          throw new LiquidPrimitiveError('unblind-failed');
        return { asset: output.asset, amount: output.amount };
      }
      const decoded = OutputCommitments.output(output.commitments);
      if (!decoded) throw new LiquidPrimitiveError('unblind-failed');
      return unblindConfidentialOutput(library, decoded, key);
    },
  };
}

let loading: Promise<LiquidPrimitives> | undefined;

/**
 * Load the WebAssembly library once and return the primitives; every operation is synchronous
 * after that. A failed load throws `unavailable` and may be tried again.
 */
export function loadLiquidPrimitives(): Promise<LiquidPrimitives> {
  loading ??= (async () => {
    try {
      const exported: { default?: unknown } = await import('@vulpemventures/secp256k1-zkp');
      // The package's CommonJS build, which Node resolves, nests the default export once more.
      const factory =
        typeof exported.default === 'function'
          ? exported.default
          : (exported.default as { default?: unknown } | undefined)?.default;
      if (typeof factory !== 'function') throw new Error('Unexpected library module.');
      return createLiquidPrimitives(await (factory as () => Promise<ConfidentialLibrary>)());
    } catch {
      loading = undefined;
      throw new LiquidPrimitiveError('unavailable');
    }
  })();
  return loading;
}
