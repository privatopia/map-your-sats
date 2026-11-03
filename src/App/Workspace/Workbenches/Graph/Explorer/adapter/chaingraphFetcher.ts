import { isProvablyUnspendable, type Network, type TxOutput } from '../../../../../../Core/Bitcoin';
import { validateTransactionAddresses, type Transaction } from '../../../../../../Core/ChainData';
import { MAX_SCAN_TRANSACTIONS } from '../../../../../../Core/ChainData/api';
import type { FetchPriority } from '../../../../../../Core/ChainData/transactionScheduler';
import type { UtxoObservation } from '../../../../../../Core/ChainData/utxoStatus';
import type { ChainDataAcquisition } from '../../../../../../Core/Workspace/Session/chainDataAcquisition';
import type { Workspace } from '../../../../../../Core/Workspace/workspace';
import { outpointReference } from '../../../../../../Core/Workspace/entityReferences';
import { indexLoadedSpends } from '../../TransactionFlow/transactionFlow';
import type { GraphExpansionFetcher, GraphOutspend, GraphTx } from '../explorerContract';
import { createPrevoutResolver, graphStatus, normalizeTransaction } from './normalizeTransaction';

/**
 * Persistence decision for the explorer spike: browsing never adds data to the workspace
 * document. The fetcher uses session reads only (never `observe`) and keeps what it reads in
 * a bounded in-memory cache owned by the session. Lock, switch or reload drops it.
 */
export const EXPLORER_CACHE_LIMIT = 2_000;
/** Mempool pages hold 25 transactions; address browsing honours the scan cap. */
const ADDRESS_PAGE_SIZE = 25;
/** Point-in-time UTXO checks per outspend request, so wide transactions stay cheap. */
const MAX_UTXO_CHECKS = 32;
const CONCURRENCY = 4;

const TXID = /^[0-9a-f]{64}$/i;

export type ExplorerWorkspace = Pick<Workspace, 'network'> & {
  chainData: Pick<Workspace['chainData'], 'transactions'>;
};

/** Session-bound reads. Each validates its own session; none publishes observations. */
export interface ExplorerReads {
  transaction: (id: string, signal?: AbortSignal, priority?: FetchPriority) => Promise<Transaction>;
  spending?: ChainDataAcquisition['read']['spending'];
  addressHistory?: ChainDataAcquisition['read']['addressHistory'];
  /** Core `gettxout` including mempool: the only positive evidence that an output is unspent. */
  currentUtxo?: (
    txid: string,
    vout: number,
    expected: Pick<TxOutput, 'value' | 'scriptPubKey'>,
    signal?: AbortSignal,
  ) => Promise<UtxoObservation>;
}

export interface ChaingraphFetcherDeps {
  network: Network;
  getWorkspace: () => ExplorerWorkspace | undefined;
  /** Undefined offline or in a demo; only workspace and cached data are then available. */
  reads?: ExplorerReads;
  cache: ExplorerTransactionCache;
  /** Explicit graph navigation keeps precedence over explorer browsing. */
  priority?: FetchPriority;
  /** False when no backend can be reached; reads would only fail. Defaults to true. */
  online?: boolean;
}

/** Least-recently-used transaction reads for one network and session. */
export class ExplorerTransactionCache {
  private readonly entries = new Map<string, Transaction>();
  constructor(
    readonly network: Network,
    readonly limit = EXPLORER_CACHE_LIMIT,
  ) {}
  get size() {
    return this.entries.size;
  }
  get(txid: string): Transaction | undefined {
    const transaction = this.entries.get(txid);
    if (transaction) {
      this.entries.delete(txid);
      this.entries.set(txid, transaction);
    }
    return transaction;
  }
  /** Without refreshing recency, for scans over every cached entry. */
  peek(txid: string): Transaction | undefined {
    return this.entries.get(txid);
  }
  set(transaction: Transaction) {
    this.entries.delete(transaction.txid);
    this.entries.set(transaction.txid, transaction);
    while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);
  }
  values() {
    return this.entries.values();
  }
}

const sessionCaches = new WeakMap<object, ExplorerTransactionCache>();
/** The cache shared by every explorer of one session (keyed by its read surface) and network. */
export function explorerCacheFor(session: object | undefined, network: Network) {
  const existing = session && sessionCaches.get(session);
  if (existing?.network === network) return existing;
  const cache = new ExplorerTransactionCache(network);
  if (session) sessionCaches.set(session, cache);
  return cache;
}

const loadedSpendIndexes = new WeakMap<object, ReturnType<typeof indexLoadedSpends>>();
function workspaceSpends(transactions: Record<string, Transaction>) {
  let index = loadedSpendIndexes.get(transactions);
  if (!index) {
    index = indexLoadedSpends(transactions);
    loadedSpendIndexes.set(transactions, index);
  }
  return index;
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

async function mapLimit<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return results;
}

/** Several valid loaded spends are alternatives, not a verdict; only one active spend counts. */
function activeSpender(candidates: readonly Transaction[]): Transaction | undefined {
  const active = candidates.filter(
    (candidate) =>
      candidate.status?.kind !== 'inactive' && (candidate.status?.confirmations ?? 0) >= 0,
  );
  if (active.length === 1) return active[0];
  const confirmed = active.filter((candidate) => graphStatus(candidate.status).confirmed);
  return confirmed.length === 1 ? confirmed[0] : undefined;
}

function spentBy(spender: Transaction, txid: string, vout: number): GraphOutspend {
  const vin = spender.vin.findIndex(
    (input) => input.txid?.toLowerCase() === txid && input.vout === vout,
  );
  return { spent: true, txid: spender.txid, vin, status: graphStatus(spender.status) };
}

const UNKNOWN: GraphOutspend = Object.freeze({ spent: false, unknown: true });

export function createChaingraphFetcher(deps: ChaingraphFetcherDeps): GraphExpansionFetcher {
  const { network, cache, reads } = deps;
  if (cache.network !== network) throw new Error('Explorer cache belongs to a different network.');

  const workspace = (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const current = deps.getWorkspace();
    if (!current) throw new Error('Open a workspace before exploring transactions.');
    if (current.network !== network)
      throw new Error('Transaction request belongs to a different network.');
    return current;
  };

  const canonical = (txid: string) => {
    if (!TXID.test(txid)) throw new Error('Enter a 64-character transaction ID.');
    return txid.toLowerCase();
  };

  const remember = (current: ExplorerWorkspace, transaction: Transaction) => {
    validateTransactionAddresses(transaction, network);
    if (!current.chainData.transactions[transaction.txid]) cache.set(transaction);
  };

  const loadRaw = async (
    id: string,
    signal?: AbortSignal,
    priority: FetchPriority = deps.priority ?? 'visible',
  ): Promise<Transaction> => {
    const txid = canonical(id);
    const current = workspace(signal);
    const known = current.chainData.transactions[txid] ?? cache.get(txid);
    if (known) return known;
    if (!reads) throw new Error('Connect to a matching Bitcoin backend to load this transaction.');
    const transaction = await reads.transaction(txid, signal, priority);
    const after = workspace(signal);
    if (transaction.txid.toLowerCase() !== txid)
      throw new Error('The node returned a different transaction.');
    remember(after, transaction);
    return transaction;
  };

  const normalize = (current: ExplorerWorkspace, transaction: Transaction): GraphTx =>
    normalizeTransaction(transaction, {
      network,
      resolvePrevout: createPrevoutResolver(
        { network, transactions: current.chainData.transactions },
        (txid) => cache.peek(txid),
      ),
    });

  const getTransaction = async (txid: string, signal?: AbortSignal) => {
    const transaction = await loadRaw(txid, signal);
    return normalize(workspace(signal), transaction);
  };

  const getTxOutspends = async (id: string, signal?: AbortSignal): Promise<GraphOutspend[]> => {
    const transaction = await loadRaw(id, signal);
    const txid = transaction.txid.toLowerCase();
    let current = workspace(signal);
    const result = new Map<number, GraphOutspend>();
    const resolveLocal = () => {
      const loaded = workspaceSpends(current.chainData.transactions);
      // Spenders read earlier in this session count as loaded evidence too.
      const cached = new Map<number, Transaction[]>();
      for (const tx of cache.values())
        for (const input of tx.vin)
          if (input.txid?.toLowerCase() === txid && input.vout !== undefined)
            cached.set(input.vout, [...(cached.get(input.vout) ?? []), tx]);
      for (const output of transaction.vout) {
        if (result.has(output.n)) continue;
        const candidates = new Map(
          [
            ...(loaded.get(outpointReference(txid, output.n)) ?? []),
            ...(cached.get(output.n) ?? []),
          ].map((tx) => [tx.txid, tx]),
        );
        const spender = activeSpender([...candidates.values()]);
        if (spender) result.set(output.n, spentBy(spender, txid, output.n));
        // An OP_RETURN output can never be spent: positive evidence, not a missing spender.
        else if (isProvablyUnspendable(output)) result.set(output.n, { spent: false });
      }
    };
    const open = () => transaction.vout.filter((output) => !result.has(output.n));

    resolveLocal();
    let searched = false;
    if (open().length && reads?.spending) {
      const pending = open();
      try {
        const found = await reads.spending(
          transaction,
          pending.length === 1 ? pending[0].n : undefined,
          signal,
        );
        current = workspace(signal);
        for (const spender of found.transactions) remember(current, spender);
        // Offline reads return only saved links; there is no live node to ask further.
        searched =
          found.provenance.exact !== 'not-attempted' || found.provenance.fallback !== undefined;
        resolveLocal();
      } catch (error) {
        signal?.throwIfAborted();
        if (isAbort(error)) throw error;
        // A failed search leaves its outputs unknown; it is not evidence either way.
      }
    }

    // A spender search that found nothing is never proof of an unspent output, whether exact
    // or a partial history fallback. Only a current UTXO-set check is.
    const unchecked = open();
    if (searched && unchecked.length && reads?.currentUtxo) {
      const checks = await mapLimit(unchecked.slice(0, MAX_UTXO_CHECKS), async (output) => {
        try {
          return { output, observation: await reads.currentUtxo!(txid, output.n, output, signal) };
        } catch (error) {
          signal?.throwIfAborted();
          if (isAbort(error)) throw error;
          return { output, observation: undefined };
        }
      });
      workspace(signal);
      // Absent from the UTXO set (mempool included) means spent, but only for a confirmed
      // transaction: an unconfirmed one may simply have left the mempool.
      const confirmed = graphStatus(transaction.status).confirmed;
      for (const { output, observation } of checks)
        if (observation?.status === 'unspent') result.set(output.n, { spent: false });
        else if (observation?.status === 'absent' && confirmed)
          result.set(output.n, { spent: true, unknown: true });
    }

    signal?.throwIfAborted();
    return transaction.vout.map((output) => result.get(output.n) ?? { ...UNKNOWN });
  };

  const getAddressTxs = async (
    address: string,
    maxPages = 1,
    signal?: AbortSignal,
  ): Promise<GraphTx[]> => {
    if (!reads?.addressHistory)
      throw new Error('Connect to a matching Bitcoin backend to load address history.');
    workspace(signal);
    const history = await reads.addressHistory(address, signal);
    const pages = Number.isSafeInteger(maxPages) && maxPages > 0 ? maxPages : 1;
    const limit = Math.min(pages * ADDRESS_PAGE_SIZE, MAX_SCAN_TRANSACTIONS);
    // Mempool entries first, then newest confirmed, as in mempool-style address pages.
    const ids = [...history.history]
      .sort((a, b) => Number(b.height <= 0) - Number(a.height <= 0) || b.height - a.height)
      .slice(0, limit)
      .map((entry) => entry.tx_hash);
    const transactions = await mapLimit(ids, (txid) => loadRaw(txid, signal, 'background'));
    const current = workspace(signal);
    return transactions.map((transaction) => normalize(current, transaction));
  };

  const hasLocal = (id: string) => {
    if (!TXID.test(id)) return false;
    const txid = id.toLowerCase();
    const current = deps.getWorkspace();
    return !!current?.chainData.transactions[txid] || !!cache.peek(txid);
  };
  const localSpender = (id: string, vout: number) => {
    const current = deps.getWorkspace();
    if (!current || !TXID.test(id)) return undefined;
    const txid = id.toLowerCase();
    const candidates = new Map(
      (
        workspaceSpends(current.chainData.transactions).get(outpointReference(txid, vout)) ?? []
      ).map((tx) => [tx.txid, tx]),
    );
    for (const tx of cache.values())
      if (tx.vin.some((input) => input.txid?.toLowerCase() === txid && input.vout === vout))
        candidates.set(tx.txid, tx);
    return activeSpender([...candidates.values()])?.txid;
  };
  const local = { online: deps.online ?? true, hasLocal, localSpender };
  return reads?.addressHistory
    ? { getTransaction, getTxOutspends, getAddressTxs, ...local }
    : { getTransaction, getTxOutspends, ...local };
}
