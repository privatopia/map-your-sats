import { scriptHashHex } from '../../src/Core/Bitcoin/scripts';
import {
  encodeFakeLiquidTransaction,
  fakeLiquidTxid,
  type FakeLiquidOutput,
} from '../../src/Core/Liquid/fakeLiquidPrimitives';

type RpcBody = { network: string; target: string; method: string; params: (string | number)[] };

const le32 = (value: number) =>
  [0, 8, 16, 24].map((shift) => ((value >>> shift) & 0xff).toString(16).padStart(2, '0')).join('');

/**
 * A synthetic Liquid indexer behind the proxy's `/api/networks` and `/api/rpc`, for transactions
 * of the fake Liquid primitives. It serves Liquid mainnet paired with Bitcoin mainnet, records
 * every request body, and answers nothing it was not given. Test-only.
 */
export class FakeLiquidIndexer {
  readonly histories = new Map<string, { tx_hash: string; height: number }[]>();
  readonly raw = new Map<string, string>();
  readonly requests: string[] = [];
  /** Liquid networks `/api/networks` lists. */
  liquidNetworks = [{ network: 'liquid', bitcoinNetwork: 'mainnet' }];

  /** Add a transaction paying `outputs`, listed in the history of every script it pays. */
  add(
    outputs: FakeLiquidOutput[],
    height: number,
    inputs: { txid: string; vout: number }[] = [{ txid: 'ab'.repeat(32), vout: 0 }],
  ): string {
    const hex = encodeFakeLiquidTransaction({ network: 'liquid', inputs, outputs });
    const txid = fakeLiquidTxid(hex);
    this.raw.set(txid, hex);
    for (const script of new Set(outputs.flatMap((output) => output.scriptPubKey ?? []))) {
      const hash = scriptHashHex(script);
      this.histories.set(hash, [...(this.histories.get(hash) ?? []), { tx_hash: txid, height }]);
    }
    return txid;
  }

  readonly fetch = async (url: string, init?: RequestInit) => {
    const body = (init?.body as string | undefined) ?? '';
    this.requests.push(body);
    init?.signal?.throwIfAborted();
    const reply = (payload: unknown) => ({
      ok: true,
      status: 200,
      json: async () => payload,
    });
    if (url.endsWith('/api/networks'))
      return reply({ networks: ['mainnet'], liquidNetworks: this.liquidNetworks });
    const request = JSON.parse(body) as RpcBody;
    if (request.method === 'blockchain.scripthash.get_history')
      return reply({ result: this.histories.get(request.params[0] as string) ?? [] });
    if (request.method === 'blockchain.transaction.get')
      return reply({ result: this.raw.get(request.params[0] as string) });
    if (request.method === 'blockchain.block.header') {
      const height = request.params[0] as number;
      return reply({
        result: '00'.repeat(68) + le32(1_736_000_000 + height) + le32(height) + '00'.repeat(40),
      });
    }
    return { ok: false, status: 400, json: async () => ({ error: 'RPC method is not allowed' }) };
  };
}
