import { z } from 'zod';
import {
  transactionScheduler,
  TRANSACTION_BATCH_CONCURRENCY,
  type TransactionFetchHints,
} from './transactionScheduler';
import type { AddressBalanceObservation, AddressUtxoObservation } from './observations';
import type { Transaction } from './transaction';
import type { TransactionObservations } from './prevouts';
import { validateTransactionAddresses } from './transactionValidation';
import { withHistoryHeight } from './transactionStatus';
import {
  type Network,
  outputScriptHash,
  outputScriptAddress,
  addressToScriptHash,
} from '../Bitcoin';
import { HOSTED_MODE, PUBLIC_CHAIN_NOT_CONNECTED_REASON } from '../../buildMode';
import { publicChainFailure } from './esplora/client';
import { esploraScriptHashFromElectrum } from './esplora/contract';
import { bitcoinReaderFor, esploraObservation, openPublicChain } from './esplora/routing';
import { publicChainRoute } from './publicChainGate';

import { parseVerboseTransaction } from './verboseTransaction';
import type { HistoryEntry, RpcFailureKind } from './chainFailure';
export type { HistoryEntry, RpcFailureKind } from './chainFailure';
export interface BackendStatus {
  network: Network;
  connected: boolean;
  height?: number;
  error?: string;
}
const MAX_MONEY_SATS = 2_100_000_000_000_000;
const addressBalanceResponseSchema = z.object({
  confirmed: z.number().int().min(0).max(MAX_MONEY_SATS),
  unconfirmed: z.number().int().min(-MAX_MONEY_SATS).max(MAX_MONEY_SATS),
});
const addressUtxoResponseSchema = z
  .array(
    z.object({
      tx_hash: z
        .string()
        .regex(/^[0-9a-f]{64}$/i)
        .transform((id) => id.toLowerCase()),
      tx_pos: z.number().int().min(0).max(0xffffffff),
      height: z.number().int().min(0).max(0x7fffffff),
      value: z.number().int().min(0).max(MAX_MONEY_SATS),
    }),
  )
  .max(10000);
/** Lookups that need a node of one's own and are not routed to a public server. */
export const HOSTED_NODE_ONLY_REASON =
  'This lookup needs your own Map Your Sats installation with a Bitcoin node.';
class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number,
    readonly failure?: RpcFailureKind,
    readonly backendMessage = false,
  ) {
    super(message);
  }
}
/** Transport failures the backend reports by category, never with upstream text. */
const UPSTREAM_FAILURES: Record<string, RpcFailureKind> = {
  upstream_tls_failed: 'backend-unavailable',
  upstream_unreachable: 'backend-unavailable',
  upstream_timeout: 'timeout',
  upstream_protocol_error: 'invalid-response',
};
/** The connection check reaches only Electrum, so its failures name that server. */
const ELECTRUM_CONNECTION_FAILURES: Record<string, string> = {
  upstream_tls_failed: "Couldn't reach your Electrum server: its certificate was not accepted.",
  upstream_unreachable:
    "Couldn't reach your Electrum server: the connection was refused or the host was not found.",
  upstream_timeout: "Couldn't reach your Electrum server: it did not respond in time.",
  upstream_protocol_error:
    "Couldn't use your Electrum server: it did not answer as an Electrum server for this network.",
};
/** Stable categories only. Never infer status from or return upstream message text. */
export function classifyRpcFailure(error: unknown): RpcFailureKind {
  // Public Esplora servers (hosted build) report the same kinds through their own error type.
  const publicFailure = publicChainFailure(error);
  if (publicFailure) return publicFailure;
  if (error instanceof RpcError) {
    if (error.code === 'network_not_configured') return 'backend-unavailable';
    if (error.code && Object.hasOwn(UPSTREAM_FAILURES, error.code))
      return UPSTREAM_FAILURES[error.code];
    if (error.status === 429) return 'rate-limited';
    if (error.code === 'address_history_limit') return 'history-limit';
    // Optional spending-index capability loss still permits the existing history fallback.
    if (error.code === 'core_spender_unavailable') return 'lookup-failed';
    if (error.status === 503) return 'backend-unavailable';
    if (error.status === 408 || error.status === 504) return 'timeout';
    return error.failure ?? 'lookup-failed';
  }
  return error instanceof z.ZodError ? 'invalid-response' : 'lookup-failed';
}

/** Only errors from the bounded backend payload may be repeated in UI feedback. */
export function backendRpcFailureMessage(error: unknown): string | undefined {
  return error instanceof RpcError && error.backendMessage ? error.message : undefined;
}
export async function rpc<T>(
  network: Network,
  target: 'core' | 'electrum',
  method: string,
  params: unknown[],
  signal?: AbortSignal,
): Promise<T> {
  // The hosted build has no backend. Refuse before any request is built, so the bundle keeps
  // no reachable /api path. Its public reads are routed before they get here; whatever still
  // arrives (node-only lookups) is not offered on the hosted site.
  if (HOSTED_MODE)
    throw new RpcError(
      publicChainRoute() ? HOSTED_NODE_ONLY_REASON : PUBLIC_CHAIN_NOT_CONNECTED_REASON,
      undefined,
      undefined,
      'backend-unavailable',
    );
  assertNetwork(network);
  const response = await fetch('/api/rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ network, target, method, params }),
    signal,
  }).catch(() => {
    signal?.throwIfAborted();
    throw new RpcError('Backend request unavailable.', undefined, undefined, 'backend-unavailable');
  });
  const payload = await response.json().catch(() => {
    signal?.throwIfAborted();
    throw new RpcError(
      'Invalid upstream response.',
      undefined,
      response.status,
      'invalid-response',
    );
  });
  signal?.throwIfAborted();
  if (!payload || typeof payload !== 'object')
    throw new RpcError(
      'Invalid upstream response.',
      undefined,
      response.status,
      'invalid-response',
    );
  if (!response.ok || payload.error)
    throw new RpcError(
      typeof payload.error === 'string' ? payload.error : 'Upstream request failed.',
      typeof payload.code === 'string' ? payload.code : undefined,
      response.status,
      undefined,
      typeof payload.error === 'string',
    );
  if (!Object.hasOwn(payload, 'result'))
    throw new RpcError(
      'Invalid upstream response.',
      undefined,
      response.status,
      'invalid-response',
    );
  return payload.result as T;
}
const networkSchema = z.enum(['mainnet', 'testnet4']);
let spenderIndexNetworks = new Set<Network>();
/** Networks whose backend has no Bitcoin Core: observations come from Electrum and mempool. */
let electrumSourceNetworks = new Set<Network>();
const capabilitiesSchema = z.object({
  spenderIndexNetworks: z.array(networkSchema).max(2).optional(),
  electrumSourceNetworks: z.array(networkSchema).max(2).optional(),
  networks: z
    .array(networkSchema)
    .max(2)
    .refine((networks) => new Set(networks).size === networks.length),
});
const statusSchema = z.object({
  network: networkSchema,
  connected: z.boolean(),
  height: z.number().int().min(0).max(0x7fffffff).optional(),
  error: z.string().max(1000).optional(),
  code: z.string().max(64).optional(),
});
function assertNetwork(network: Network): void {
  if (!networkSchema.safeParse(network).success)
    throw new Error('Choose mainnet or testnet4 for this request.');
}

/** Configured capabilities remain available when one upstream pair is offline. */
export async function backendNetworks(signal?: AbortSignal): Promise<Network[]> {
  // Public servers serve both Bitcoin networks; nothing is asked to know that.
  if (HOSTED_MODE) return publicChainRoute() ? ['mainnet', 'testnet4'] : [];
  const response = await fetch('/api/networks', { signal });
  if (!response.ok) throw new Error('Could not discover configured Bitcoin networks.');
  const parsed = capabilitiesSchema.safeParse(await response.json());
  signal?.throwIfAborted();
  if (!parsed.success) throw new Error('Backend returned invalid network capabilities.');
  const enabled = parsed.data.spenderIndexNetworks ?? [];
  const electrum = parsed.data.electrumSourceNetworks ?? [];
  if (
    [enabled, electrum].some(
      (list) =>
        new Set(list).size !== list.length || list.some((n) => !parsed.data.networks.includes(n)),
    )
  )
    throw new Error('Backend returned invalid network capabilities.');
  spenderIndexNetworks = new Set(enabled);
  electrumSourceNetworks = new Set(electrum);
  return parsed.data.networks;
}
export async function backendStatus(
  network: Network,
  signal?: AbortSignal,
): Promise<BackendStatus> {
  if (HOSTED_MODE) return publicChainStatus(network, signal);
  assertNetwork(network);
  const response = await fetch(`/api/status?network=${network}`, { signal });
  if (!response.ok) throw new Error('Backend unavailable');
  const parsed = statusSchema.safeParse(await response.json());
  signal?.throwIfAborted();
  if (!parsed.success) throw new Error('Backend returned invalid network status.');
  if (parsed.data.network !== network)
    throw new Error('Backend status belongs to a different Bitcoin network.');
  const { code, ...status } = parsed.data;
  return code && Object.hasOwn(ELECTRUM_CONNECTION_FAILURES, code)
    ? { ...status, error: ELECTRUM_CONNECTION_FAILURES[code] }
    : status;
}
/** Tip height from the public server (after its genesis check), only with an open gate. */
async function publicChainStatus(network: Network, signal?: AbortSignal): Promise<BackendStatus> {
  assertNetwork(network);
  if (!publicChainRoute())
    return { network, connected: false, error: PUBLIC_CHAIN_NOT_CONNECTED_REASON };
  const open = openPublicChain(signal);
  try {
    const height = await bitcoinReaderFor(open.route.provider, network).tipHeight(open.signal);
    return { network, connected: true, height };
  } catch (error) {
    open.signal.throwIfAborted();
    const failure = publicChainFailure(error);
    if (!failure) throw error;
    return { network, connected: false, error: (error as Error).message };
  }
}

/** A transaction from the public server: bytes hashed locally, placement from its status. */
async function fetchPublicTransaction(
  network: Network,
  txid: string,
  signal: AbortSignal,
): Promise<Transaction> {
  const open = openPublicChain(signal);
  return bitcoinReaderFor(open.route.provider, network).verifiedTransaction(
    txid.toLowerCase(),
    open.signal,
  );
}

/** Electrum-shaped history from the public server: confirmed by height, then mempool at 0. */
async function fetchPublicHistory(
  network: Network,
  scripthash: string,
  signal?: AbortSignal,
): Promise<HistoryEntry[]> {
  const open = openPublicChain(signal);
  const entries = await bitcoinReaderFor(open.route.provider, network).scriptHashHistory(
    esploraScriptHashFromElectrum(scripthash),
    open.signal,
  );
  const confirmed: HistoryEntry[] = [];
  const mempool: HistoryEntry[] = [];
  for (const entry of entries)
    if (entry.status.confirmed)
      confirmed.push({ tx_hash: entry.txid, height: entry.status.block_height });
    else mempool.push({ tx_hash: entry.txid, height: 0 });
  confirmed.sort((a, b) => a.height - b.height);
  return [...confirmed, ...mempool];
}

/** The source recorded for history placements: the public server on the hosted build. */
function historyObservationNow() {
  const route = HOSTED_MODE ? publicChainRoute() : undefined;
  return route
    ? esploraObservation(route.provider)
    : { source: 'electrum' as const, observedAt: new Date().toISOString() };
}

// A block hash fixes its height. Keep only bounded immutable coordinates in
// browser memory, never cached active-chain status or backend workspace state.
const blockHeights = new Map<string, number>();
type HeaderObservation = { height: number; active: boolean };
type HeaderRequest = {
  controller: AbortController;
  promise: Promise<HeaderObservation | undefined>;
  consumers: number;
};
// Leaf metadata requests do not acquire another scheduler slot. Keep same-block
// reuse within a session/refresh even though transactions have independent signals.
const headerRequests = new WeakMap<object, Map<string, HeaderRequest>>();
const headerSchema = z.object({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  height: z.number().int().min(0).max(0x7fffffff),
  confirmations: z.number().int().min(-1).max(0x7fffffff),
});
async function fetchBlockHeight(
  network: Network,
  hash: string,
  signal: AbortSignal,
  owner: object,
  fresh = false,
): Promise<HeaderObservation | undefined> {
  signal.throwIfAborted();
  const key = `${network}:${hash}`;
  const cached = blockHeights.get(key);
  // A spender block hint requires a fresh active-chain observation even when
  // its immutable height is known. Other callers retain main's verbose guard.
  if (!fresh && cached !== undefined) return { height: cached, active: true };
  let requests = headerRequests.get(owner);
  if (!requests) {
    requests = new Map();
    headerRequests.set(owner, requests);
  }
  let pending = requests.get(key);
  if (!pending) {
    const controller = new AbortController();
    const request: HeaderRequest = {
      controller,
      consumers: 0,
      promise: Promise.resolve().then(async () => {
        try {
          controller.signal.throwIfAborted();
          const data = await rpc(
            network,
            'core',
            'getblockheader',
            [hash, true],
            controller.signal,
          );
          const parsed = headerSchema.safeParse(data);
          if (!parsed.success || parsed.data.hash !== hash) return undefined;
          blockHeights.set(key, parsed.data.height);
          if (blockHeights.size > 512) blockHeights.delete(blockHeights.keys().next().value!);
          return { height: parsed.data.height, active: parsed.data.confirmations > 0 };
        } catch (error) {
          if (controller.signal.aborted) throw error;
          return undefined; // Optional metadata must not discard a loaded transaction.
        } finally {
          if (requests.get(key) === request) requests.delete(key);
        }
      }),
    };
    pending = request;
    requests.set(key, request);
  }
  const request = pending;
  request.consumers++;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (value?: HeaderObservation, error?: unknown) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', cancel);
      if (--request.consumers === 0) {
        if (requests.get(key) === request) requests.delete(key);
        request.controller.abort();
      }
      if (signal.aborted) reject(signal.reason);
      else if (error) reject(error);
      else resolve(value);
    };
    const cancel = () => finish();
    signal.addEventListener('abort', cancel, { once: true });
    void request.promise.then(
      (value) => finish(value),
      (error: unknown) => finish(undefined, error),
    );
  });
}

async function fetchTransactionRequest(
  network: Network,
  txid: string,
  signal: AbortSignal,
  historyHeight: number | undefined,
  headerOwner: object,
  blockhash?: string,
): Promise<Transaction> {
  if (!/^[0-9a-f]{64}$/i.test(txid)) throw new Error('Enter a 64-character transaction ID.');
  if (HOSTED_MODE) return fetchPublicTransaction(network, txid, signal);
  let data: unknown;
  let fromCore = true;
  try {
    data = await rpc(
      network,
      'core',
      'getrawtransaction',
      [txid.toLowerCase(), 2, ...(blockhash ? [blockhash] : [])],
      signal,
    );
  } catch (e) {
    if (signal?.aborted) throw e;
    if (classifyRpcFailure(e) === 'rate-limited') throw e;
    if (e instanceof RpcError && e.code === 'core_prevout_unavailable') {
      try {
        data = await rpc(
          network,
          'core',
          'getrawtransaction',
          [txid.toLowerCase(), 1, ...(blockhash ? [blockhash] : [])],
          signal,
        );
      } catch (fallbackError) {
        if (signal?.aborted) throw fallbackError;
        if (classifyRpcFailure(fallbackError) === 'rate-limited') throw fallbackError;
        fromCore = false;
        data = await rpc(
          network,
          'electrum',
          'blockchain.transaction.get',
          [txid.toLowerCase(), true],
          signal,
        );
      }
    } else {
      fromCore = false;
      data = await rpc(
        network,
        'electrum',
        'blockchain.transaction.get',
        [txid.toLowerCase(), true],
        signal,
      );
    }
  }
  const tx = parseVerboseTransaction(data);
  const observed = (
    value: Transaction,
    source: 'core' | 'electrum' = fromCore ? 'core' : 'electrum',
  ): Transaction => ({
    ...value,
    status: {
      kind: 'unknown',
      ...value.status,
      observation: { source, observedAt: new Date().toISOString() },
    },
  });
  if (tx.txid !== txid.toLowerCase())
    throw new RpcError(
      'Upstream returned a different transaction.',
      undefined,
      undefined,
      'conflicting-evidence',
    );
  try {
    validateTransactionAddresses(tx, network);
  } catch (error) {
    // These messages originate in our network/script validator, not upstream exception text.
    throw new RpcError(
      error instanceof Error ? error.message : 'Invalid transaction network.',
      undefined,
      undefined,
      'conflicting-evidence',
    );
  }
  if (fromCore && blockhash) {
    const active = (data as { in_active_chain?: unknown }).in_active_chain;
    if (tx.status?.blockhash !== blockhash || typeof active !== 'boolean')
      throw new Error('Invalid containing-block observation.');
    if (!active)
      return observed({
        ...tx,
        status: { ...tx.status, kind: 'inactive', confirmations: -1, blockHeight: undefined },
      });
  }
  if (tx.status?.kind === 'inactive') return observed(tx);
  // Core's no-blockhash lookup returns mempool transactions without a blockhash, and the
  // Electrum chain source adds mempool's explicit `confirmed: false` placement. A bare zero
  // confirmation count from imported or Electrum verbose data is insufficient evidence.
  // Coinbase transactions can never enter the mempool.
  if (
    (fromCore
      ? !blockhash
      : electrumSourceNetworks.has(network) &&
        (data as { confirmed?: unknown }).confirmed === false) &&
    !tx.status?.blockhash &&
    (tx.status?.confirmations === undefined || tx.status?.confirmations === 0) &&
    !tx.vin.some((input) => input.coinbase !== undefined)
  )
    return observed({ ...tx, status: { kind: 'mempool', confirmations: 0 } });
  if (
    tx.status?.blockhash &&
    (tx.status?.confirmations ?? 0) > 0 &&
    (fromCore || historyHeight === undefined)
  ) {
    const header = await fetchBlockHeight(
      network,
      tx.status?.blockhash,
      signal,
      headerOwner,
      blockhash !== undefined,
    );
    signal?.throwIfAborted();
    if (header)
      return observed({
        ...tx,
        status: header.active
          ? { ...tx.status, kind: 'confirmed', blockHeight: header.height }
          : { ...tx.status, kind: 'inactive', confirmations: -1, blockHeight: undefined },
      });
  }
  if (historyHeight !== undefined && !(historyHeight <= 0 && (tx.status?.confirmations ?? 0) > 0)) {
    // History and a later verbose fetch can straddle a reorganization. History
    // gives an actual height but cannot bind it to the verbose blockhash.
    return observed(
      withHistoryHeight(
        {
          ...tx,
          status: undefined,
        },
        historyHeight,
      ),
      'electrum',
    );
  }
  return observed(tx);
}

export function fetchTransaction(
  network: Network,
  txid: string,
  signal?: AbortSignal,
  historyHeight?: number,
  hints: TransactionFetchHints = {},
  blockhash?: string,
): Promise<Transaction> {
  const key = JSON.stringify([txid.toLowerCase(), historyHeight ?? null, blockhash ?? null]);
  return transactionScheduler.request(
    network,
    key,
    (physicalSignal) =>
      fetchTransactionRequest(
        network,
        txid,
        physicalSignal,
        historyHeight,
        hints.observation ?? hints.scope ?? transactionScheduler.standalone,
        blockhash,
      ),
    signal,
    hints,
  );
}
export async function fetchHistory(
  network: Network,
  scripthash: string,
  signal?: AbortSignal,
  address?: string,
): Promise<HistoryEntry[]> {
  if (HOSTED_MODE) return fetchPublicHistory(network, scripthash, signal);
  const data = await rpc<HistoryEntry[]>(
    network,
    'electrum',
    'blockchain.scripthash.get_history',
    address ? [scripthash, address] : [scripthash],
    signal,
  );
  if (
    !Array.isArray(data) ||
    data.length > 10000 ||
    data.some(
      (x) =>
        !x ||
        !/^[0-9a-f]{64}$/.test(x.tx_hash) ||
        !Number.isInteger(x.height) ||
        x.height < -1 ||
        x.height > 0x7fffffff,
    )
  )
    throw new Error('Invalid or oversized address history.');
  return data;
}
export async function fetchAddressBalance(
  network: Network,
  address: string,
  signal?: AbortSignal,
): Promise<AddressBalanceObservation> {
  const data = HOSTED_MODE
    ? await fetchPublicBalance(network, addressToScriptHash(address, network), signal)
    : await rpc<unknown>(
        network,
        'electrum',
        'blockchain.scripthash.get_balance',
        [addressToScriptHash(address, network)],
        signal,
      );
  const parsed = addressBalanceResponseSchema.safeParse(data);
  if (!parsed.success) throw new Error('Invalid address balance response.');
  return {
    network,
    confirmedSats: parsed.data.confirmed,
    unconfirmedSats: parsed.data.unconfirmed,
    checkedAt: new Date().toISOString(),
  };
}
export async function fetchAddressUtxos(
  network: Network,
  address: string,
  signal?: AbortSignal,
): Promise<AddressUtxoObservation> {
  const data = HOSTED_MODE
    ? await fetchPublicUtxos(network, addressToScriptHash(address, network), signal)
    : await rpc<unknown>(
        network,
        'electrum',
        'blockchain.scripthash.listunspent',
        [addressToScriptHash(address, network)],
        signal,
      );
  const parsed = addressUtxoResponseSchema.safeParse(data);
  if (!parsed.success) throw new Error('Invalid address UTXO response.');
  return {
    network,
    utxos: parsed.data.map((entry) => ({
      txid: entry.tx_hash,
      vout: entry.tx_pos,
      valueSats: entry.value,
      height: entry.height,
    })),
    checkedAt: new Date().toISOString(),
  };
}
/** Electrum `get_balance` shape from the public server's script counters. */
async function fetchPublicBalance(network: Network, scripthash: string, signal?: AbortSignal) {
  const open = openPublicChain(signal);
  const stats = await bitcoinReaderFor(open.route.provider, network).scriptHashStats(
    esploraScriptHashFromElectrum(scripthash),
    open.signal,
  );
  return {
    confirmed: stats.chain_stats.funded_txo_sum - stats.chain_stats.spent_txo_sum,
    unconfirmed: stats.mempool_stats.funded_txo_sum - stats.mempool_stats.spent_txo_sum,
  };
}

/** Electrum `listunspent` shape from the public server (mempool outputs at height 0). */
async function fetchPublicUtxos(network: Network, scripthash: string, signal?: AbortSignal) {
  const open = openPublicChain(signal);
  const utxos = await bitcoinReaderFor(open.route.provider, network).scriptHashUtxos(
    esploraScriptHashFromElectrum(scripthash),
    open.signal,
  );
  return utxos.map((utxo) => ({
    tx_hash: utxo.txid,
    tx_pos: utxo.vout,
    height: utxo.status.confirmed ? utxo.status.block_height : 0,
    value: utxo.value,
  }));
}

export async function mapLimit<T, R>(
  values: T[],
  limit: number,
  fn: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  let cursor = 0;
  let stopped = false;
  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, async () => {
      for (;;) {
        const i = cursor++;
        if (stopped || i >= values.length) return;
        try {
          out[i] = await fn(values[i], i);
        } catch (e) {
          stopped = true;
          throw e;
        }
      }
    }),
  );
  return out;
}
export interface ScanProgress {
  done: number;
  total?: number;
  message: string;
  /** Distinct transactions found so far, when the stage counts them. */
  transactions?: number;
}
export interface AddressHistoryLoadCallbacks {
  onHistory?: (history: HistoryEntry[], detailTotal: number, truncated: boolean) => void;
  onTransaction?: (transaction: Transaction) => void;
}
export const MAX_SCAN_TRANSACTIONS = 500;
export async function loadAddress(
  address: string,
  network: Network,
  existing: Record<string, Transaction>,
  signal?: AbortSignal,
  onProgress?: (p: ScanProgress) => void,
  hints: TransactionFetchHints = {},
  callbacks: AddressHistoryLoadCallbacks = {},
): Promise<{
  transactions: Transaction[];
  truncated: boolean;
  observedTransactionIds: string[];
  history: HistoryEntry[];
}> {
  const fetchHints: TransactionFetchHints = {
    ...hints,
    priority: 'background',
    observation: {},
  };
  const scope = fetchHints.scope ?? transactionScheduler.standalone;
  scope.beginObservation(fetchHints.observation!);
  const history = await fetchHistory(network, addressToScriptHash(address, network), signal);
  const historyObservation = historyObservationNow();
  const allIds = [...new Set(history.map((h) => h.tx_hash))];
  const heights = new Map(history.map((h) => [h.tx_hash, h.height]));
  const ids = [
    ...allIds.filter((id) => !existing[id]),
    ...allIds.filter(
      (id) =>
        existing[id] &&
        ((existing[id].status?.blockHeight === undefined &&
          (existing[id].status?.confirmations ?? 0) <= 0) ||
          (existing[id].status?.blockHeight !== undefined &&
            existing[id].status?.blockHeight !== heights.get(id)) ||
          (heights.get(id) ?? 0) <= 0),
    ),
  ];
  const detailTotal = Math.min(ids.length, MAX_SCAN_TRANSACTIONS);
  callbacks.onHistory?.(history, detailTotal, ids.length > MAX_SCAN_TRANSACTIONS);
  let loaded = 0;
  const transactions = await mapLimit(
    ids.slice(0, detailTotal),
    TRANSACTION_BATCH_CONCURRENCY,
    async (id) => {
      const transaction = await fetchTransaction(network, id, signal, heights.get(id), fetchHints);
      callbacks.onTransaction?.(transaction);
      onProgress?.({
        done: ++loaded,
        total: detailTotal,
        message: `Loading address history ${loaded}/${detailTotal}`,
      });
      return transaction;
    },
  );
  const requested = new Set(ids);
  for (const id of allIds) {
    if (!existing[id] || requested.has(id)) continue;
    const observed = scope.markObservation(
      withHistoryHeight(existing[id], heights.get(id)!, historyObservation),
      fetchHints.observation!,
    );
    if (observed !== existing[id]) {
      transactions.push(observed);
      callbacks.onTransaction?.(observed);
    }
  }
  return {
    transactions,
    truncated: ids.length > MAX_SCAN_TRANSACTIONS,
    observedTransactionIds: allIds,
    history,
  };
}
export async function loadFunding(
  network: Network,
  tx: Transaction,
  existing: Record<string, Transaction>,
  signal?: AbortSignal,
  hints: TransactionFetchHints = {},
): Promise<Transaction[]> {
  const ids = [...new Set(tx.vin.flatMap((i) => (i.txid && !existing[i.txid] ? [i.txid] : [])))];
  if (ids.length > 500)
    throw new Error('Funding expansion is limited to 500 transactions at a time.');
  return mapLimit(ids, TRANSACTION_BATCH_CONCURRENCY, (id) =>
    fetchTransaction(network, id, signal, undefined, hints),
  );
}
function spendingSignal(
  network: Network,
  hints: TransactionFetchHints,
  signal?: AbortSignal,
): AbortSignal {
  assertNetwork(network);
  const scope = hints.scope ?? transactionScheduler.standalone;
  if (scope.closed) throw new DOMException('Transaction request cancelled.', 'AbortError');
  if (scope.network && scope.network !== network)
    throw new Error('Transaction request belongs to a different network.');
  const owned = signal ? AbortSignal.any([signal, scope.signal]) : scope.signal;
  owned.throwIfAborted();
  return owned;
}

export interface SpendingOutpoint {
  txid: string;
  vout: number;
}
const pointKey = (point: SpendingOutpoint) => `${point.txid}:${point.vout}`;
const spenderHash = z.string().regex(/^[0-9a-f]{64}$/);
/** Distinct funding transactions per spender request; the Electrum source accepts no more. */
const MAX_SPENDER_FUNDING_TRANSACTIONS = 50;
const spenderPoint = z.strictObject({
  txid: spenderHash,
  vout: z.number().int().min(0).max(0x7fffffff),
});
const spenderReply = z
  .array(
    z.strictObject({
      txid: spenderHash,
      vout: z.number().int().min(0).max(0x7fffffff),
      spendingtxid: spenderHash.optional(),
      blockhash: spenderHash.optional(),
    }),
  )
  .max(500);
export interface IndexedSpenders {
  /** Whether Core supplied complete exact evidence for every requested outpoint. */
  exact: 'not-configured' | 'complete' | 'unavailable';
  transactions: Transaction[];
  unresolved: SpendingOutpoint[];
  inspected: number;
  unavailableTxids: string[];
}
/** Optional exact lookup. An empty resolved row is a node observation, never UTXO proof.
 * Results live only in this action. Saved conflicting spends are never erased. */
export async function fetchIndexedSpenders(
  network: Network,
  points: SpendingOutpoint[],
  existing: Record<string, Transaction>,
  signal?: AbortSignal,
  hints: TransactionFetchHints = {},
  beforeInspect?: (txid: string) => void | boolean,
): Promise<IndexedSpenders | undefined> {
  signal = spendingSignal(network, hints, signal);
  const fetchHints: TransactionFetchHints = {
    ...hints,
    priority: 'background',
    observation: hints.observation ?? {},
  };
  const scope = fetchHints.scope ?? transactionScheduler.standalone;
  scope.beginObservation(fetchHints.observation!);
  const unique = [...new Map(points.map((point) => [pointKey(point), point])).values()];
  if (
    !unique.length ||
    unique.length > 500 ||
    unique.some((p) => !spenderPoint.safeParse(p).success)
  )
    return undefined;
  const wanted = new Set(unique.map(pointKey));
  const transactions = new Map(
    Object.values(existing)
      .filter((tx) =>
        tx.vin.some(
          (input) =>
            input.txid !== undefined &&
            input.vout !== undefined &&
            wanted.has(pointKey({ txid: input.txid, vout: input.vout })),
        ),
      )
      .map((tx) => [tx.txid, tx]),
  );
  if (!spenderIndexNetworks.has(network))
    return {
      exact: 'not-configured',
      transactions: [...transactions.values()],
      unresolved: unique,
      inspected: 0,
      unavailableTxids: [],
    };
  // Split by funding transaction so every request stays within the backend's bound.
  const byFunding = new Map<string, SpendingOutpoint[]>();
  for (const point of unique)
    byFunding.set(point.txid, [...(byFunding.get(point.txid) ?? []), point]);
  const fundingGroups = [...byFunding.values()];
  const requests: SpendingOutpoint[][] = [];
  for (let n = 0; n < fundingGroups.length; n += MAX_SPENDER_FUNDING_TRANSACTIONS)
    requests.push(fundingGroups.slice(n, n + MAX_SPENDER_FUNDING_TRANSACTIONS).flat());
  // A failed request leaves only its own outpoints unresolved; validated replies are kept.
  let rows: z.infer<typeof spenderReply> = [];
  const unresolved: SpendingOutpoint[] = [];
  for (const [n, request] of requests.entries()) {
    try {
      const reply = spenderReply.parse(
        await rpc(
          network,
          'core',
          'gettxspendingprevout',
          [request, { mempool_only: false, return_spending_tx: false }],
          signal,
        ),
      );
      const requested = new Set(request.map(pointKey));
      if (
        reply.length !== request.length ||
        new Set(reply.map(pointKey)).size !== request.length ||
        reply.some(
          (row) =>
            !requested.has(pointKey(row)) ||
            (row.blockhash !== undefined && row.spendingtxid === undefined),
        )
      )
        throw new Error('Invalid spender coverage.');
      rows = [...rows, ...reply];
    } catch (error) {
      signal?.throwIfAborted();
      const failure = classifyRpcFailure(error);
      const unavailable = ['backend-unavailable', 'rate-limited'].includes(failure);
      if (beforeInspect && unavailable) throw error;
      // An unavailable backend will not answer the remaining requests either.
      for (const skipped of unavailable ? requests.slice(n) : [request])
        unresolved.push(...skipped);
      if (unavailable) break;
    }
  }
  // One transaction cannot simultaneously have inconsistent block observations.
  const blocks = new Map<string, string | undefined>();
  for (const row of rows)
    if (row.spendingtxid) {
      if (blocks.has(row.spendingtxid) && blocks.get(row.spendingtxid) !== row.blockhash)
        return {
          exact: 'unavailable',
          transactions: [...transactions.values()],
          unresolved: unique,
          inspected: 0,
          unavailableTxids: [],
        };
      blocks.set(row.spendingtxid, row.blockhash);
    }
  const groups = new Map<string, typeof rows>();
  for (const row of rows)
    if (row.spendingtxid) {
      const group = groups.get(row.spendingtxid) ?? [];
      group.push(row);
      groups.set(row.spendingtxid, group);
    }
  const boundedGroups = [...groups].slice(0, 250);
  let inspected = 0;
  for (const [, group] of [...groups].slice(250))
    unresolved.push(...group.map(({ txid, vout }) => ({ txid, vout })));
  await mapLimit(boundedGroups, TRANSACTION_BATCH_CONCURRENCY, async ([txid, group]) => {
    // Connection scans share this allowance with traversal and history fallback.
    // A declined candidate stays unresolved; thrown cancellation/deadline errors propagate.
    if (beforeInspect?.(txid) === false) {
      unresolved.push(...group.map(({ txid, vout }) => ({ txid, vout })));
      return;
    }
    inspected++;
    try {
      const blockhash = group[0].blockhash;
      let tx = existing[txid];
      if (tx) {
        validateTransactionAddresses(tx, network);
        if (blockhash) {
          const header = await fetchBlockHeight(
            network,
            blockhash,
            signal!,
            fetchHints.observation!,
            true,
          );
          if (!header) throw new Error('Containing block unavailable.');
          tx = {
            ...tx,
            status: {
              kind: header.active ? 'confirmed' : 'inactive',
              blockhash,
              blockHeight: header.active ? header.height : undefined,
              confirmations: header.active ? undefined : -1,
              blocktime: undefined,
              time: undefined,
            },
          };
        } else {
          tx = {
            ...tx,
            status: { kind: 'mempool', confirmations: 0 },
          };
        }
        tx = scope.markObservation(
          {
            ...tx,
            status: {
              ...tx.status!,
              observation: {
                source: electrumSourceNetworks.has(network) ? 'electrum' : 'core',
                observedAt: new Date().toISOString(),
              },
            },
          },
          fetchHints.observation!,
        );
      } else {
        tx = await fetchTransaction(network, txid, signal, undefined, fetchHints, blockhash);
      }
      signal?.throwIfAborted();
      if (
        group.some(
          (row) => !tx.vin.some((input) => input.txid === row.txid && input.vout === row.vout),
        )
      )
        throw new Error('Transaction does not spend the requested outpoint.');
      transactions.set(txid, tx);
      // A disconnected block, changed block, or uncertain fallback is not current coverage.
      if (
        (tx.status?.confirmations ?? 0) < 0 ||
        (blockhash
          ? tx.status?.blockhash !== blockhash || tx.status?.blockHeight === undefined
          : !(tx.status?.kind === 'mempool'))
      )
        unresolved.push(...group.map(({ txid, vout }) => ({ txid, vout })));
    } catch (error) {
      signal?.throwIfAborted();
      if (
        beforeInspect &&
        ['backend-unavailable', 'rate-limited'].includes(classifyRpcFailure(error))
      )
        throw error;
      unresolved.push(...group.map(({ txid, vout }) => ({ txid, vout })));
    }
  });
  signal?.throwIfAborted();
  const unresolvedKeys = new Set(unresolved.map(pointKey));
  return {
    exact: unresolved.length ? 'unavailable' : 'complete',
    transactions: [...transactions.values()],
    unresolved,
    inspected,
    unavailableTxids: [...groups]
      .filter(([, group]) => group.some((row) => unresolvedKeys.has(pointKey(row))))
      .map(([id]) => id),
  };
}

export interface SpendingLookupProvenance {
  /** Core index configuration or exact-query coverage for this action. */
  exact: 'not-configured' | 'complete' | 'unavailable' | 'not-attempted';
  /** Present only when bounded Electrum history was needed. */
  fallback?: 'complete' | 'partial' | 'history-limit';
}

export interface SpendingLoadResult {
  transactions: Transaction[];
  truncated: boolean;
  nextOffset?: number;
  /** Retained compatibility summary for existing callers. Prefer provenance for decisions. */
  lookup?: 'index' | 'electrum-fallback';
  failed?: number;
  unavailableTxids?: string[];
  provenance: SpendingLookupProvenance;
}

export async function loadSpending(
  tx: Transaction,
  w: TransactionObservations,
  vout: number | undefined,
  signal?: AbortSignal,
  offset = 0,
  hints: TransactionFetchHints = {},
  previousUnavailableTxids: readonly string[] = [],
): Promise<SpendingLoadResult> {
  if (!z.array(spenderHash).max(500).safeParse(previousUnavailableTxids).success)
    throw new Error('Invalid spending continuation.');
  if (!Number.isSafeInteger(offset) || offset < 0)
    throw new Error('Spending search offset must be a nonnegative safe integer.');
  signal = spendingSignal(w.network, hints, signal);
  // Finding spenders walks foreign addresses; the hosted site does not ask a public server.
  if (HOSTED_MODE)
    throw new RpcError(HOSTED_NODE_ONLY_REASON, undefined, undefined, 'backend-unavailable');
  const fetchHints: TransactionFetchHints = {
    ...hints,
    priority: 'background',
    observation: hints.observation ?? {},
  };
  const selected = tx.vout.filter((o) => vout === undefined || o.n === vout);
  const scope = fetchHints.scope ?? transactionScheduler.standalone;
  scope.beginObservation(fetchHints.observation!);
  // Continuations use the same complete script selection as the first fallback
  // page. Capability recovery must not change the list an offset addresses.
  const indexed =
    offset === 0
      ? await fetchIndexedSpenders(
          w.network,
          selected.map((o) => ({ txid: tx.txid, vout: o.n })),
          w.transactions,
          signal,
          fetchHints,
        )
      : undefined;
  if (indexed && !indexed.unresolved.length)
    return {
      transactions: indexed.transactions,
      truncated: false,
      lookup: 'index',
      provenance: { exact: indexed.exact },
    };
  const outputs = selected;
  const hashes = outputs.map((output) => outputScriptHash(output, w.network));
  // Use the same verified address hint for forward hops as for an initial address search.
  const scripts = new Map<string, string | undefined>();
  hashes.forEach((hash, index) => {
    if (hash && !scripts.has(hash))
      scripts.set(hash, outputScriptAddress(outputs[index], w.network));
  });
  if (!scripts.size && indexed)
    return {
      transactions: indexed.transactions,
      truncated: true,
      lookup: 'electrum-fallback',
      provenance: { exact: indexed.exact, fallback: 'partial' },
    };
  if (!scripts.size)
    throw new Error(
      'Load the creating transaction first: these outputs have no script data to search.',
    );
  let failed = 0;
  let historyLimit = false;
  const histories = await mapLimit([...scripts], 4, async ([hash, address]) => {
    try {
      return await fetchHistory(w.network, hash, signal, address);
    } catch (error) {
      signal?.throwIfAborted();
      if (classifyRpcFailure(error) === 'history-limit') {
        historyLimit = true;
      } else if (
        (!indexed || indexed.exact === 'not-configured') &&
        !previousUnavailableTxids.length
      )
        throw error;
      failed++;
      return [];
    }
  });
  const heights = new Map(
    histories.flatMap((history) => history.map((entry) => [entry.tx_hash, entry.height] as const)),
  );
  const historyObservation = { source: 'electrum' as const, observedAt: new Date().toISOString() };
  const ids = [...new Set(histories.flatMap((h) => h.map((e) => e.tx_hash)))]
    .filter((id) => id !== tx.txid)
    .sort();
  const wanted = new Set(outputs.map((o) => o.n));
  const budget = Math.max(0, 500 - (indexed?.inspected ?? 0));
  const nextOffset = offset + budget < ids.length ? offset + budget : undefined;
  const indexedTransactions = indexed
    ? new Map(indexed.transactions.map((transaction) => [transaction.txid, transaction]))
    : undefined;
  const candidates = await mapLimit(
    ids.slice(offset, offset + budget),
    TRANSACTION_BATCH_CONCURRENCY,
    async (id) => {
      try {
        const cached = indexedTransactions?.get(id) ?? w.transactions[id];
        return cached
          ? scope.markObservation(
              withHistoryHeight(cached, heights.get(id)!, historyObservation),
              fetchHints.observation!,
            )
          : await fetchTransaction(w.network, id, signal, heights.get(id), fetchHints);
      } catch (error) {
        signal?.throwIfAborted();
        if (!indexed && !previousUnavailableTxids.length) throw error;
        failed++;
        return undefined;
      }
    },
  );
  signal?.throwIfAborted();
  const matches = candidates.filter(
    (t): t is Transaction =>
      !!t && t.vin.some((i) => i.txid === tx.txid && i.vout !== undefined && wanted.has(i.vout)),
  );
  // An offset cannot advance over failed transaction bytes or a history union
  // missing one script. Retrying reuses successful downloads from the workspace.
  const fallbackFailed = failed > 0;
  const resolvedIds = new Set(
    matches.filter((t) => (t.status?.confirmations ?? 0) >= 0).map((t) => t.txid),
  );
  const unavailableTxids = [
    ...new Set([...previousUnavailableTxids, ...(indexed?.unavailableTxids ?? [])]),
  ].filter((id) => !resolvedIds.has(id));
  failed += unavailableTxids.length;
  const exact = indexed?.exact ?? 'not-attempted';
  const fallback = historyLimit
    ? 'history-limit'
    : nextOffset !== undefined || hashes.some((h) => h === undefined) || failed > 0
      ? 'partial'
      : 'complete';
  return {
    transactions: [
      ...new Map([...(indexed?.transactions ?? []), ...matches].map((t) => [t.txid, t])).values(),
    ],
    truncated: nextOffset !== undefined || hashes.some((h) => h === undefined) || failed > 0,
    ...((indexed !== undefined && indexed.exact !== 'not-configured') ||
    previousUnavailableTxids.length
      ? { lookup: 'electrum-fallback' as const, ...(failed ? { failed } : {}) }
      : {}),
    ...(unavailableTxids.length ? { unavailableTxids } : {}),
    ...(!fallbackFailed && nextOffset !== undefined ? { nextOffset } : {}),
    provenance: { exact, fallback },
  };
}
