import { z } from 'zod';
import { sats, type TxOutput, type Network } from '../Bitcoin';

import { HOSTED_MODE } from '../../buildMode';
import { rpc } from './api';
import { decodeVerified } from './esplora/bitcoin';
import { bitcoinReaderFor, openPublicChain } from './esplora/routing';

const resultSchema = z.object({
  bestblock: z.string().regex(/^[0-9a-f]{64}$/i),
  confirmations: z.number().int().min(0).max(0x7fffffff),
  value: z
    .number()
    .min(0)
    .max(21_000_000)
    .refine((value) => Number(value.toFixed(8)) === value),
  scriptPubKey: z.object({
    hex: z
      .string()
      .max(20_000)
      .regex(/^(?:[0-9a-f]{2})*$/i),
  }),
  coinbase: z.boolean(),
});

export interface UtxoObservation {
  network: Network;
  txid: string;
  vout: number;
  checkedAt: string;
  includeMempool: true;
  status: 'unspent' | 'absent';
  bestblock?: string;
  confirmations?: number;
}
export class UtxoObservationError extends Error {
  constructor(readonly code: 'invalid-response' | 'conflicting-evidence') {
    super(
      code === 'invalid-response'
        ? 'The node returned an invalid UTXO response.'
        : 'The UTXO response disagrees with the loaded output.',
    );
  }
}

/** A point-in-time Core UTXO-set observation, not a claim about cached spender history. */
export async function fetchCurrentUtxo(
  network: Network,
  txid: string,
  vout: number,
  expected?: Pick<TxOutput, 'value' | 'scriptPubKey'>,
  signal?: AbortSignal,
): Promise<UtxoObservation> {
  if (!/^[0-9a-f]{64}$/i.test(txid) || !Number.isSafeInteger(vout) || vout < 0 || vout > 0xffffffff)
    throw new Error('Select a valid transaction output.');
  signal?.throwIfAborted();
  if (HOSTED_MODE) return fetchPublicUtxo(network, txid.toLowerCase(), vout, expected, signal);
  const response = await rpc<unknown>(
    network,
    'core',
    'gettxout',
    [txid.toLowerCase(), vout, true],
    signal,
  );
  signal?.throwIfAborted();
  const base = {
    network,
    txid: txid.toLowerCase(),
    vout,
    checkedAt: new Date().toISOString(),
    includeMempool: true as const,
  };
  if (response === null) return { ...base, status: 'absent' };
  const parsed = resultSchema.safeParse(response);
  if (!parsed.success) throw new UtxoObservationError('invalid-response');
  if (
    expected &&
    (sats(parsed.data.value) !== sats(expected.value) ||
      (expected.scriptPubKey.hex !== undefined &&
        parsed.data.scriptPubKey.hex.toLowerCase() !== expected.scriptPubKey.hex.toLowerCase()))
  )
    throw new UtxoObservationError('conflicting-evidence');
  return {
    ...base,
    status: 'unspent',
    bestblock: parsed.data.bestblock.toLowerCase(),
    confirmations: parsed.data.confirmations,
  };
}

/**
 * The same observation from a public server (hosted build, after consent): the output's spend
 * state from `/tx/:txid/outspends`, checked against the transaction bytes, whose txid is
 * computed locally. A spend in the mempool counts as spent, as `gettxout` with mempool does.
 */
async function fetchPublicUtxo(
  network: Network,
  txid: string,
  vout: number,
  expected: Pick<TxOutput, 'value' | 'scriptPubKey'> | undefined,
  signal: AbortSignal | undefined,
): Promise<UtxoObservation> {
  const open = openPublicChain(signal);
  const reader = bitcoinReaderFor(open.route.provider, network);
  const [hex, outspends, status] = await Promise.all([
    reader.transactionHex(txid, open.signal),
    reader.outspends(txid, open.signal),
    reader.transactionStatus(txid, open.signal),
  ]);
  open.signal.throwIfAborted();
  const tx = decodeVerified(hex, txid);
  if (outspends.length !== tx.outs.length) throw new UtxoObservationError('invalid-response');
  const base = {
    network,
    txid,
    vout,
    checkedAt: new Date().toISOString(),
    includeMempool: true as const,
  };
  const output = tx.outs[vout];
  if (!output || outspends[vout].spent) return { ...base, status: 'absent' };
  const scriptHex = Array.from(output.script, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
  if (
    expected &&
    (BigInt(sats(expected.value)) !== BigInt(output.value) ||
      (expected.scriptPubKey.hex !== undefined &&
        scriptHex !== expected.scriptPubKey.hex.toLowerCase()))
  )
    throw new UtxoObservationError('conflicting-evidence');
  if (!status.confirmed) return { ...base, status: 'unspent', confirmations: 0 };
  const tip = await reader.tipHeight(open.signal);
  if (tip < status.block_height) throw new UtxoObservationError('invalid-response');
  return { ...base, status: 'unspent', confirmations: tip - status.block_height + 1 };
}
