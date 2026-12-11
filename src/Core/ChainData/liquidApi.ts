import { z } from 'zod';
import type { Network } from '../Bitcoin/network';
import {
  bitcoinNetworkForLiquid,
  isLiquidNetwork,
  LIQUID_NETWORKS,
  type LiquidNetwork,
} from '../Liquid/network';
import { HOSTED_MODE } from '../../buildMode';
import type { HistoryEntry, RpcFailureKind } from './chainFailure';
import { publicChainFailure } from './esplora/client';
import { esploraObservation, liquidSourceFor, openPublicChain } from './esplora/routing';
import { LiquidRpcError } from './liquidRpcError';
import { publicChainRoute } from './publicChainGate';
import type { ChainObservation } from './transaction';

/**
 * Liquid reads through the proxy's Liquid pair, or on the hosted build through a public Esplora
 * server once the open workspace holds a consent (`publicChainGate.ts`). Every request carries only a Liquid network
 * name, an Electrum method and parameters that are script hashes, txids or block heights.
 * Descriptors, addresses and blinding keys never leave the browser: callers pass script hashes,
 * and this module refuses any other parameter shape before a request is built.
 */

/** The Electrum methods a Liquid scan uses; the proxy admits these for Liquid networks. */
export type LiquidElectrumMethod =
  'blockchain.scripthash.get_history' | 'blockchain.transaction.get' | 'blockchain.block.header';

/** Upper bound of a raw Liquid transaction in hex characters (the proxy's 5 MiB response
 * limit holds the largest standard Elements transaction several times over). */
export const MAX_LIQUID_TRANSACTION_HEX = 8_000_000;
/** History entries accepted for one script, as for Bitcoin addresses. */
export const MAX_LIQUID_HISTORY = 10_000;

const HASH = /^[0-9a-f]{64}$/;

export { LiquidRpcError };

const UPSTREAM_FAILURES: Record<string, RpcFailureKind> = {
  upstream_tls_failed: 'backend-unavailable',
  upstream_unreachable: 'backend-unavailable',
  upstream_timeout: 'timeout',
  upstream_protocol_error: 'invalid-response',
};

/** Stable categories only, as for Bitcoin requests. Never reads upstream message text. */
export function classifyLiquidRpcFailure(error: unknown): RpcFailureKind {
  const publicFailure = publicChainFailure(error);
  if (publicFailure) return publicFailure;
  if (error instanceof LiquidRpcError) {
    if (error.code === 'network_not_configured') return 'backend-unavailable';
    // An indexer-only Liquid pair has no Elements node: a node call is refused by configuration,
    // not by an outage, and fails the same way on every retry.
    if (error.code === 'elements_rpc_not_configured') return 'backend-unavailable';
    if (error.code && Object.hasOwn(UPSTREAM_FAILURES, error.code))
      return UPSTREAM_FAILURES[error.code];
    if (error.status === 429) return 'rate-limited';
    if (error.code === 'address_history_limit') return 'history-limit';
    if (error.status === 503) return 'backend-unavailable';
    if (error.status === 408 || error.status === 504) return 'timeout';
    return error.failure ?? 'lookup-failed';
  }
  return 'lookup-failed';
}

function assertLiquidParams(params: readonly (string | number)[]): void {
  for (const param of params)
    if (
      typeof param === 'string'
        ? !HASH.test(param)
        : !Number.isSafeInteger(param) || param < 0 || param > 0x7fffffff
    )
      throw new LiquidRpcError(
        'Liquid requests accept only script hashes, transaction IDs and block heights.',
        undefined,
        undefined,
        'lookup-failed',
      );
}

async function liquidRpc(
  network: LiquidNetwork,
  method: LiquidElectrumMethod,
  params: readonly (string | number)[],
  signal?: AbortSignal,
): Promise<unknown> {
  // The hosted build has no backend; its Liquid reads are routed before they get here.
  if (HOSTED_MODE)
    throw new LiquidRpcError(
      'Live chain data is unavailable.',
      undefined,
      undefined,
      'backend-unavailable',
    );
  if (!isLiquidNetwork(network)) throw new Error('Choose a Liquid network for this request.');
  assertLiquidParams(params);
  const response = await fetch('/api/rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ network, target: 'electrum', method, params }),
    signal,
  }).catch(() => {
    signal?.throwIfAborted();
    throw new LiquidRpcError(
      'Backend request unavailable.',
      undefined,
      undefined,
      'backend-unavailable',
    );
  });
  const payload = await response.json().catch(() => {
    signal?.throwIfAborted();
    throw new LiquidRpcError(
      'Invalid upstream response.',
      undefined,
      response.status,
      'invalid-response',
    );
  });
  signal?.throwIfAborted();
  if (!payload || typeof payload !== 'object')
    throw new LiquidRpcError(
      'Invalid upstream response.',
      undefined,
      response.status,
      'invalid-response',
    );
  if (!response.ok || payload.error)
    throw new LiquidRpcError(
      typeof payload.error === 'string'
        ? payload.error.slice(0, 300)
        : 'Liquid upstream request failed.',
      typeof payload.code === 'string' ? payload.code : undefined,
      response.status,
    );
  if (!Object.hasOwn(payload, 'result'))
    throw new LiquidRpcError(
      'Invalid upstream response.',
      undefined,
      response.status,
      'invalid-response',
    );
  return payload.result;
}

const liquidNetworksSchema = z
  .array(
    z.object({
      network: z.enum(LIQUID_NETWORKS),
      bitcoinNetwork: z.enum(['mainnet', 'testnet4']),
      // Absent from proxies that predate it; those always had an Elements node.
      indexerOnly: z.boolean().optional(),
    }),
  )
  .max(LIQUID_NETWORKS.length);

/** A Liquid network the backend serves. `indexerOnly` means it has a Liquid indexer and no
 * Elements node: scans work (they use the indexer alone), node calls are refused with the code
 * `elements_rpc_not_configured`. */
export interface BackendLiquidNetwork {
  network: LiquidNetwork;
  indexerOnly: boolean;
}

/**
 * Liquid networks the backend serves with their mode, from the separate `liquidNetworks` field
 * of `/api/networks`. Each must be paired with its fixed Bitcoin network. With
 * `bitcoinNetwork`, only the Liquid network paired with it is returned.
 */
export async function backendLiquidNetworkModes(
  signal?: AbortSignal,
  bitcoinNetwork?: Network,
): Promise<BackendLiquidNetwork[]> {
  // A public server serves the Liquid network paired with each Bitcoin network, indexer only.
  if (HOSTED_MODE)
    return publicChainRoute()
      ? LIQUID_NETWORKS.filter(
          (network) =>
            bitcoinNetwork === undefined || bitcoinNetworkForLiquid(network) === bitcoinNetwork,
        ).map((network) => ({ network, indexerOnly: true }))
      : [];
  const response = await fetch('/api/networks', { signal });
  if (!response.ok) throw new Error('Could not discover configured Liquid networks.');
  const body: unknown = await response.json();
  signal?.throwIfAborted();
  const raw =
    body && typeof body === 'object' ? (body as { liquidNetworks?: unknown }).liquidNetworks : [];
  const parsed = liquidNetworksSchema.safeParse(raw ?? []);
  if (
    !parsed.success ||
    new Set(parsed.data.map((entry) => entry.network)).size !== parsed.data.length ||
    parsed.data.some((entry) => bitcoinNetworkForLiquid(entry.network) !== entry.bitcoinNetwork)
  )
    throw new Error('Backend returned invalid Liquid network capabilities.');
  return parsed.data
    .filter((entry) => bitcoinNetwork === undefined || entry.bitcoinNetwork === bitcoinNetwork)
    .map((entry) => ({ network: entry.network, indexerOnly: entry.indexerOnly ?? false }));
}

/** The Liquid networks the backend serves, whatever their mode (see `backendLiquidNetworkModes`). */
export async function backendLiquidNetworks(
  signal?: AbortSignal,
  bitcoinNetwork?: Network,
): Promise<LiquidNetwork[]> {
  return (await backendLiquidNetworkModes(signal, bitcoinNetwork)).map((entry) => entry.network);
}

/** Electrum history of one Liquid output script, by script hash only. */
export async function fetchLiquidHistory(
  network: LiquidNetwork,
  scripthash: string,
  signal?: AbortSignal,
): Promise<HistoryEntry[]> {
  if (HOSTED_MODE) {
    if (!isLiquidNetwork(network)) throw new Error('Choose a Liquid network for this request.');
    assertLiquidParams([scripthash]);
    const open = openPublicChain(signal);
    return liquidSourceFor(open.route.provider, network).history(scripthash, open.signal);
  }
  const data = await liquidRpc(network, 'blockchain.scripthash.get_history', [scripthash], signal);
  if (
    !Array.isArray(data) ||
    data.length > MAX_LIQUID_HISTORY ||
    data.some(
      (entry: unknown) =>
        !entry ||
        typeof entry !== 'object' ||
        typeof (entry as HistoryEntry).tx_hash !== 'string' ||
        !HASH.test((entry as HistoryEntry).tx_hash) ||
        !Number.isInteger((entry as HistoryEntry).height) ||
        (entry as HistoryEntry).height < -1 ||
        (entry as HistoryEntry).height > 0x7fffffff,
    )
  )
    throw new LiquidRpcError(
      'Invalid or oversized Liquid history.',
      undefined,
      undefined,
      'invalid-response',
    );
  return (data as HistoryEntry[]).map(({ tx_hash, height }) => ({ tx_hash, height }));
}

/** Raw Liquid transaction hex. Decoding and unblinding happen in the browser. */
export async function fetchLiquidTransactionHex(
  network: LiquidNetwork,
  txid: string,
  signal?: AbortSignal,
): Promise<string> {
  if (HOSTED_MODE) {
    if (!isLiquidNetwork(network)) throw new Error('Choose a Liquid network for this request.');
    assertLiquidParams([txid]);
    const open = openPublicChain(signal);
    return liquidSourceFor(open.route.provider, network).transactionHex(txid, open.signal);
  }
  const data = await liquidRpc(network, 'blockchain.transaction.get', [txid], signal);
  if (
    typeof data !== 'string' ||
    data.length === 0 ||
    data.length > MAX_LIQUID_TRANSACTION_HEX ||
    data.length % 2 !== 0 ||
    !/^[0-9a-fA-F]+$/.test(data)
  )
    throw new LiquidRpcError(
      'Invalid Liquid transaction response.',
      undefined,
      undefined,
      'invalid-response',
    );
  return data.toLowerCase();
}

/** Bytes before the time field of an Elements block header: version, previous block, merkle root. */
const HEADER_TIME_OFFSET = 68;

function readUint32LE(hex: string, offset: number): number {
  const bytes = hex.slice(offset * 2, offset * 2 + 8);
  return (
    (parseInt(bytes.slice(0, 2), 16) |
      (parseInt(bytes.slice(2, 4), 16) << 8) |
      (parseInt(bytes.slice(4, 6), 16) << 16) |
      (parseInt(bytes.slice(6, 8), 16) << 24)) >>>
    0
  );
}

/**
 * Block time of the Liquid block at `height`, read from its header. Liquid headers carry the
 * block height right after the time; a header that names another height is not trusted.
 * Optional metadata: any failure other than cancellation gives `undefined`.
 */
export async function fetchLiquidBlockTime(
  network: LiquidNetwork,
  height: number,
  signal?: AbortSignal,
): Promise<number | undefined> {
  if (HOSTED_MODE) {
    if (!isLiquidNetwork(network)) throw new Error('Choose a Liquid network for this request.');
    assertLiquidParams([height]);
    const open = openPublicChain(signal);
    // Optional metadata: the reader already turns failures other than cancellation into undefined.
    return liquidSourceFor(open.route.provider, network).blockTime(height, open.signal);
  }
  try {
    const data = await liquidRpc(network, 'blockchain.block.header', [height], signal);
    if (
      typeof data !== 'string' ||
      data.length < (HEADER_TIME_OFFSET + 8) * 2 ||
      data.length > 20_000 ||
      !/^[0-9a-fA-F]+$/.test(data)
    )
      return undefined;
    if (readUint32LE(data, HEADER_TIME_OFFSET + 4) !== height) return undefined;
    const time = readUint32LE(data, HEADER_TIME_OFFSET);
    return time > 0 ? time : undefined;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return undefined;
  }
}

/**
 * Where a Liquid scan's placements come from right now: the public server (with its provider)
 * on the hosted build, the user's Electrum-protocol indexer otherwise.
 */
export function liquidChainObservation(observedAt: string): ChainObservation {
  const route = HOSTED_MODE ? publicChainRoute() : undefined;
  return route
    ? esploraObservation(route.provider, observedAt)
    : { source: 'electrum', observedAt };
}
