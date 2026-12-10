import type { LiquidTransaction, LiquidTxOutput } from '../ChainData/liquidTransaction';
import { knownLiquidAsset, type LiquidKnownAsset } from './assets';
import type { LiquidNetwork } from './network';

export interface LiquidSwapLeg {
  asset: LiquidKnownAsset;
  /** Integer base units, always positive. */
  amount: number;
}

/**
 * A swap seen in one transaction: the wallet's own inputs gave one known asset and its own
 * outputs received another. Derived from observations, never stored.
 */
export interface LiquidSwap {
  txid: string;
  /** What the wallet gave, net of what came back to it in the same asset. When the wallet paid
   * the network fee in this asset, the fee is included. */
  sent: LiquidSwapLeg;
  /** What the wallet received, net of what it put in of the same asset. */
  received: LiquidSwapLeg;
  /** `from-bitcoin`: L-BTC to a stablecoin; `to-bitcoin`: the reverse; `between-stable`: one
   * stablecoin to another. */
  direction: 'from-bitcoin' | 'to-bitcoin' | 'between-stable';
  /** The transaction's fee output, whoever paid it. */
  fee?: LiquidSwapLeg;
}

/**
 * The swap one transaction makes for one wallet, or undefined. Ownership is decided from the
 * wallet's own outputs: every output the wallet ever received sits in a transaction of its own
 * script histories, so `previousOutput` finds it among the loaded transactions. An input whose
 * previous transaction is not loaded is therefore foreign, such as the counterparty's inputs
 * in an atomic swap. This holds only when the wallet's histories are complete, so callers ask
 * only for wallets whose scan is complete. Any own input or output whose asset or amount is
 * unknown (unblinding failed) means the rule cannot decide, so it answers undefined rather
 * than guessing. Movement of an asset that is not one of the known assets also means no swap.
 */
export function detectLiquidSwap(
  network: LiquidNetwork,
  transaction: LiquidTransaction,
  isOwnScript: (scriptPubKey: string) => boolean,
  previousOutput: (txid: string, vout: number) => LiquidTxOutput | undefined,
): LiquidSwap | undefined {
  const net = new Map<string, bigint>();
  const add = (output: LiquidTxOutput, sign: 1n | -1n) => {
    if (output.asset === undefined || output.amount === undefined) return false;
    net.set(output.asset, (net.get(output.asset) ?? 0n) + sign * BigInt(output.amount));
    return true;
  };
  let ownInputs = 0;
  for (const input of transaction.vin) {
    if (input.pegin) continue;
    const previous = previousOutput(input.txid, input.vout);
    if (!previous?.scriptPubKey || !isOwnScript(previous.scriptPubKey)) continue;
    ownInputs++;
    if (!add(previous, -1n)) return undefined;
  }
  let ownOutputs = 0;
  for (const output of transaction.vout) {
    if (output.scriptPubKey === undefined || !isOwnScript(output.scriptPubKey)) continue;
    ownOutputs++;
    if (!add(output, 1n)) return undefined;
  }
  if (!ownInputs || !ownOutputs) return undefined;
  const moved = [...net].filter(([, amount]) => amount !== 0n);
  const given = moved.filter(([, amount]) => amount < 0n);
  const taken = moved.filter(([, amount]) => amount > 0n);
  if (given.length !== 1 || taken.length !== 1) return undefined;
  const sentAsset = knownLiquidAsset(network, given[0][0]);
  const receivedAsset = knownLiquidAsset(network, taken[0][0]);
  if (!sentAsset || !receivedAsset) return undefined;
  const sentAmount = -given[0][1];
  const receivedAmount = taken[0][1];
  const limit = BigInt(Number.MAX_SAFE_INTEGER);
  if (sentAmount > limit || receivedAmount > limit) return undefined;
  const feeOutput = transaction.vout.find((output) => output.kind === 'fee');
  const feeAsset =
    feeOutput?.asset !== undefined ? knownLiquidAsset(network, feeOutput.asset) : undefined;
  return {
    txid: transaction.txid,
    sent: { asset: sentAsset, amount: Number(sentAmount) },
    received: { asset: receivedAsset, amount: Number(receivedAmount) },
    direction:
      sentAsset.role === 'bitcoin'
        ? 'from-bitcoin'
        : receivedAsset.role === 'bitcoin'
          ? 'to-bitcoin'
          : 'between-stable',
    ...(feeOutput?.amount !== undefined &&
      feeAsset && {
        fee: { asset: feeAsset, amount: feeOutput.amount },
      }),
  };
}
