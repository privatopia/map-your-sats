import {
  isOpReturn,
  outputScriptAddress,
  outputScriptHex,
  outputScriptType,
  sats,
  type Network,
  type TxInput,
  type TxOutput,
  type TxOutputDetails,
} from '../../../../../../Core/Bitcoin';
import {
  indexPreviousOutputs,
  resolvePreviousOutput,
  type PreviousOutputIndex,
  type Transaction,
  type TransactionObservations,
} from '../../../../../../Core/ChainData';
import type {
  GraphPrevout,
  GraphTx,
  GraphTxStatus,
  GraphVin,
  GraphVout,
} from '../explorerContract';

/** Previous output content for one input, or undefined when it is not known locally. */
export type PrevoutResolver = (
  input: Pick<TxInput, 'txid' | 'vout'>,
) => TxOutputDetails | undefined;

const COINBASE_TXID = '0'.repeat(64);
const COINBASE_VOUT = 0xffffffff;

const MEMPOOL_SCRIPT_TYPES: Readonly<Record<string, string>> = {
  pubkeyhash: 'p2pkh',
  scripthash: 'p2sh',
  witness_v0_keyhash: 'v0_p2wpkh',
  witness_v0_scripthash: 'v0_p2wsh',
  witness_v1_taproot: 'v1_p2tr',
  nulldata: 'op_return',
};

/** Mempool script-type name. Raw script bytes win over a conflicting reported type. */
export function mempoolScriptType(output: TxOutputDetails): string {
  if (output.scriptPubKey.type === 'nulldata' || isOpReturn(output.scriptPubKey.hex))
    return 'op_return';
  const type = outputScriptType({ n: 0, ...output });
  return (type && MEMPOOL_SCRIPT_TYPES[type]) ?? 'unknown';
}

function outputFields(output: TxOutputDetails, network: Network) {
  const full: TxOutput = { n: 0, ...output };
  return {
    scriptpubkey: outputScriptHex(full, network) ?? '',
    // Disassembly is not part of the saved observation.
    scriptpubkey_asm: '',
    scriptpubkey_type: mempoolScriptType(output),
    address: output.scriptPubKey.address ?? outputScriptAddress(full, network),
    value: sats(output.value),
  };
}

function prevoutOf(output: TxOutputDetails, network: Network): GraphPrevout {
  const { address, ...fields } = outputFields(output, network);
  return { ...fields, scriptpubkey_address: address ?? '' };
}

function voutOf(output: TxOutput, network: Network): GraphVout {
  const { address, ...fields } = outputFields(output, network);
  return address === undefined ? fields : { ...fields, scriptpubkey_address: address };
}

/** Status observation only; a height is never inferred from a chain tip. */
export function graphStatus(status: Transaction['status']): GraphTxStatus {
  const confirmed =
    status?.kind !== 'inactive' &&
    (status?.kind === 'confirmed' || status?.blockHeight !== undefined);
  if (!confirmed) return { confirmed: false };
  const time = status?.blocktime ?? status?.time;
  return {
    confirmed: true,
    ...(status?.blockHeight === undefined ? {} : { block_height: status.blockHeight }),
    ...(status?.blockhash === undefined ? {} : { block_hash: status.blockhash }),
    ...(time === undefined ? {} : { block_time: time }),
  };
}

// The explorer normalizes many transactions per expansion. Reuse one index while the
// immutable transactions record stays the same.
const previousOutputIndexes = new WeakMap<object, PreviousOutputIndex>();

/** Resolve previous outputs from workspace chain data, then from extra session-local reads. */
export function createPrevoutResolver(
  data: TransactionObservations,
  extra?: (txid: string) => Transaction | undefined,
): PrevoutResolver {
  let index = previousOutputIndexes.get(data.transactions);
  if (!index) {
    index = indexPreviousOutputs(data);
    previousOutputIndexes.set(data.transactions, index);
  }
  const resolved = index;
  return (input) => {
    const resolution = resolvePreviousOutput(data, input, resolved);
    if (resolution.status === 'loaded' || resolution.status === 'attached')
      return resolution.output;
    // A conflict stays unknown; a read outside the workspace cannot settle it.
    if (resolution.status === 'conflict' || !input.txid || input.vout === undefined)
      return undefined;
    return extra?.(input.txid.toLowerCase())?.vout.find((output) => output.n === input.vout);
  };
}

function vinOf(
  input: TxInput,
  network: Network,
  resolvePrevout: PrevoutResolver | undefined,
): GraphVin {
  if (input.coinbase !== undefined)
    return {
      txid: COINBASE_TXID,
      vout: COINBASE_VOUT,
      prevout: null,
      scriptsig: input.coinbase,
      scriptsig_asm: '',
      is_coinbase: true,
      sequence: input.sequence ?? 0,
    };
  const prevout = input.prevout ?? resolvePrevout?.(input);
  return {
    txid: input.txid ?? '',
    vout: input.vout ?? 0,
    prevout: prevout ? prevoutOf(prevout, network) : null,
    // Input scripts and witnesses are not retained by the chain data model.
    scriptsig: '',
    scriptsig_asm: '',
    is_coinbase: false,
    sequence: input.sequence ?? 0,
  };
}

function derivedFee(vin: GraphVin[], vout: GraphVout[]): number | undefined {
  if (!vin.length || vin.some((input) => input.is_coinbase || input.prevout === null))
    return undefined;
  let inputs = 0;
  for (const input of vin) inputs += input.prevout!.value;
  const outputs = vout.reduce((total, output) => total + output.value, 0);
  const fee = inputs - outputs;
  return Number.isSafeInteger(inputs) &&
    Number.isSafeInteger(outputs) &&
    Number.isSafeInteger(fee) &&
    fee >= 0
    ? fee
    : undefined;
}

/** Pure conversion of a chaingraph observation into the explorer's mempool-style shape. */
export function normalizeTransaction(
  transaction: Transaction,
  options: { network: Network; resolvePrevout?: PrevoutResolver },
): GraphTx {
  const vin = transaction.vin.map((input) => vinOf(input, options.network, options.resolvePrevout));
  const vout = transaction.vout.map((output) => voutOf(output, options.network));
  const fee = derivedFee(vin, vout);
  return {
    txid: transaction.txid,
    // Version, locktime and weight are not retained by the chain data model.
    version: 0,
    locktime: 0,
    size: transaction.size ?? 0,
    weight: transaction.vsize === undefined ? 0 : transaction.vsize * 4,
    fee: fee ?? 0,
    feeKnown: fee !== undefined,
    vin,
    vout,
    status: graphStatus(transaction.status),
  };
}
