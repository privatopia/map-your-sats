import type { Network } from '../../Bitcoin/network';
import type { AddressHistoryObservation } from '../../ChainData/observations';
import type { HistoryEntry, ScanProgress } from '../../ChainData/api';
import { mapLimit } from '../../ChainData/api';
import {
  liquidTransactionSchema,
  observedLiquidAmount,
  type LiquidTransaction,
  type LiquidTxOutput,
} from '../../ChainData/liquidTransaction';
import type { ChainObservation, TransactionStatus } from '../../ChainData/transaction';
import {
  classifyLiquidRpcFailure,
  fetchLiquidBlockTime,
  fetchLiquidHistory,
  fetchLiquidTransactionHex,
  liquidChainObservation,
  LiquidRpcError,
} from '../../ChainData/liquidApi';
import { LiquidDescriptorError, type CtDescriptor } from '../../Liquid/descriptor';
import { liquidNetworkFor, type LiquidNetwork } from '../../Liquid/network';
import {
  LiquidPrimitiveError,
  type LiquidBlindingKey,
  type LiquidDecodedTransaction,
  type LiquidPrimitives,
  type LiquidScriptSlot,
} from '../../Liquid/primitives';
import { MAX_LIQUID_TRANSACTIONS, type LiquidChainData } from '../chainData';
import {
  deriveLiquidScripts,
  liquidWalletDescriptor,
  sameLiquidScripts,
  toLiquidWalletAddress,
} from './liquidWallets';
import type { LiquidWallet, LiquidWalletAddress } from './wallets';
import type { Workspace } from '../workspace';
import { assertWorkspaceBudget } from '../budgets';
import { unlinkRemovedLiquidTrades } from '../Trades/liquidSwapTrades';

/**
 * Browser-side scan of one Liquid wallet: the Liquid counterpart of `scanning.ts`.
 *
 * Only script hashes and txids reach the proxy. Raw transactions are decoded here and own
 * outputs are unblinded with per-script keys derived from the master blinding key; those keys
 * exist only for the call that uses them. An output that does not open stays `blinded`
 * (unknown, never zero). Scans are bounded by gap, address limit, batch size, concurrency and a
 * transaction budget; a scan that stops at a bound is recorded as incomplete.
 */

/** Transactions loaded by one scan; more history is loaded by the next scan. */
export const MAX_LIQUID_SCAN_TRANSACTIONS = 500;
/** Scripts derived and checked per branch per round. */
export const LIQUID_SCAN_BATCH = 10;
const HISTORY_CONCURRENCY = 4;
const TRANSACTION_CONCURRENCY = 4;

export interface LiquidScanOptions {
  primitives: LiquidPrimitives;
  /** Unused scripts in a row that end a branch (1 to 100). */
  gap: number;
  /** Scripts checked per branch at most (1 to 1,000). */
  maxIndex: number;
  signal?: AbortSignal;
  onProgress?: (progress: ScanProgress) => void;
  /** The workspace's other Liquid wallets: outputs that pay them are opened as well. */
  otherWallets?: readonly LiquidWallet[];
}

export interface LiquidScanResult {
  /** The wallet with its scripts and scan state; apply with `applyLiquidWalletScan`. */
  wallet: LiquidWallet;
  /** Fresh histories of the scripts this scan read, keyed by script hash. */
  histories: Record<string, AddressHistoryObservation>;
  /** New and changed Liquid transactions. */
  transactions: LiquidTransaction[];
  /** The transaction budget stopped loading; the next scan continues. */
  truncated: boolean;
  /** Transactions that could not be read and were skipped (the scan is incomplete). */
  unreadableTransactionCount: number;
  /** Transactions previously seen for this wallet that no fresh history lists any more
   * (replaced or reorganized away). They are kept as evidence, not deleted. */
  missingTransactionCount: number;
}

/** Errors that may leave a scan: cancellation and the fixed-message error classes. Anything
 * else is replaced, so no text from a primitive implementation can carry key material out. */
function safeScanError(error: unknown): unknown {
  if (error instanceof DOMException && error.name === 'AbortError') return error;
  if (
    error instanceof LiquidRpcError ||
    error instanceof LiquidPrimitiveError ||
    error instanceof LiquidDescriptorError
  )
    return error;
  return new Error('The Liquid wallet scan failed.');
}

/**
 * History placement as a Liquid transaction status. `observed` is the time of an Electrum
 * observation, or the full observation (for example a public Esplora server with its provider).
 */
export function liquidStatusFromHeight(
  height: number,
  observed: string | ChainObservation,
  blocktime?: number,
): TransactionStatus {
  const observation: ChainObservation =
    typeof observed === 'string' ? { source: 'electrum', observedAt: observed } : observed;
  return height > 0
    ? {
        kind: 'confirmed',
        blockHeight: height,
        ...(blocktime !== undefined && { blocktime }),
        observation,
      }
    : { kind: 'mempool', confirmations: 0, observation };
}

/**
 * A decoded transaction as an observation. Fee and explicit outputs keep their values; a
 * confidential output is unblinded when `keyFor` knows its script and the key opens it, and
 * otherwise stays `blinded` without asset or amount.
 */
export function observeLiquidTransaction(
  decoded: LiquidDecodedTransaction,
  primitives: LiquidPrimitives,
  keyFor: (scriptPubKey: string) => LiquidBlindingKey | undefined,
): LiquidTransaction {
  const vout = decoded.outputs.map((output, n): LiquidTxOutput => {
    if (output.fee) {
      const amount = output.amount === undefined ? undefined : observedLiquidAmount(output.amount);
      return { n, kind: 'fee', asset: output.asset, amount };
    }
    const script = { scriptPubKey: output.scriptPubKey };
    if (!output.confidential && output.asset !== undefined && output.amount !== undefined) {
      const amount = observedLiquidAmount(output.amount);
      return {
        n,
        kind: 'explicit',
        ...script,
        asset: output.asset,
        ...(amount !== undefined && { amount }),
      };
    }
    const key = keyFor(output.scriptPubKey);
    if (key !== undefined)
      try {
        const value = primitives.unblindOutput(output, key);
        const amount = observedLiquidAmount(value.amount);
        return {
          n,
          kind: 'unblinded',
          ...script,
          asset: value.asset.toLowerCase(),
          ...(amount !== undefined && { amount }),
        };
      } catch (error) {
        if (!(error instanceof LiquidPrimitiveError) || error.code !== 'unblind-failed')
          throw error;
      }
    return { n, kind: 'blinded', ...script };
  });
  return {
    txid: decoded.txid,
    vin: decoded.inputs.map((input) => ({
      txid: input.txid,
      vout: input.vout,
      ...(input.pegin && { pegin: { txid: input.pegin.txid, vout: input.pegin.vout } }),
    })),
    vout,
  };
}

/** Keep outputs a previous observation opened when a new one could not open them. */
export function mergeLiquidTransaction(
  previous: LiquidTransaction | undefined,
  next: LiquidTransaction,
): LiquidTransaction {
  if (!previous || previous.vout.length !== next.vout.length) return next;
  const vout = next.vout.map((output, index) => {
    const before = previous.vout[index];
    return output.kind === 'blinded' &&
      before.kind === 'unblinded' &&
      before.scriptPubKey === output.scriptPubKey
      ? before
      : output;
  });
  return { ...next, vout, status: next.status ?? previous.status };
}

/** Whether a saved transaction's status differs from the placement a history gives it. */
const placementChanged = (saved: LiquidTransaction, height: number) =>
  saved.status?.blockHeight !== (height > 0 ? height : undefined) ||
  saved.status?.kind !== (height > 0 ? 'confirmed' : 'mempool') ||
  (height > 0 && saved.status?.blocktime === undefined);

/**
 * At most `limit` calls of `fn` at a time. A queued call rejects as soon as `signal` aborts, and
 * every finished call hands its slot on, so an abort never leaves a caller waiting.
 */
function createLimiter(limit: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  const pump = () => {
    while (active < limit) {
      const next = queue.shift();
      if (!next) return;
      next();
    }
  };
  return function run<R>(fn: () => Promise<R>, signal: AbortSignal): Promise<R> {
    signal.throwIfAborted();
    return new Promise<R>((resolve, reject) => {
      let queued = true;
      const start = () => {
        queued = false;
        signal.removeEventListener('abort', abortQueued);
        active++;
        Promise.resolve()
          .then(() => {
            signal.throwIfAborted();
            return fn();
          })
          .then(resolve, reject)
          .finally(() => {
            active--;
            pump();
          });
      };
      const abortQueued = () => {
        if (!queued) return;
        queued = false;
        const index = queue.indexOf(start);
        if (index >= 0) queue.splice(index, 1);
        reject(signal.reason ?? new DOMException('Request cancelled.', 'AbortError'));
      };
      if (active < limit) start();
      else {
        queue.push(start);
        signal.addEventListener('abort', abortQueued, { once: true });
      }
    });
  };
}

/**
 * Scan one Liquid wallet of a workspace on `network` (the Bitcoin network; the paired Liquid
 * network is used). `existing` is the workspace's current Liquid chain data.
 */
export async function scanLiquidWallet(
  wallet: LiquidWallet,
  network: Network,
  existing: LiquidChainData | undefined,
  options: LiquidScanOptions,
): Promise<LiquidScanResult> {
  if (
    !Number.isInteger(options.gap) ||
    options.gap < 1 ||
    options.gap > 100 ||
    !Number.isInteger(options.maxIndex) ||
    options.maxIndex < 1 ||
    options.maxIndex > 1000
  )
    throw new Error(
      'Use a gap between 1 and 100 and an address limit between 1 and 1,000 per branch.',
    );
  const liquidNetwork: LiquidNetwork = liquidNetworkFor(network);
  if (existing && existing.network !== liquidNetwork)
    throw new Error('Liquid chain data belongs to a different network.');
  try {
    return await scan(wallet, network, existing, options);
  } catch (error) {
    throw safeScanError(error);
  }
}

async function scan(
  wallet: LiquidWallet,
  network: Network,
  existing: LiquidChainData | undefined,
  options: LiquidScanOptions,
): Promise<LiquidScanResult> {
  const { primitives } = options;
  const liquidNetwork: LiquidNetwork = liquidNetworkFor(network);
  // One failed branch stops the other one's requests as well.
  const scanController = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, scanController.signal])
    : scanController.signal;
  signal.throwIfAborted();
  const descriptor = liquidWalletDescriptor(wallet, network, primitives);
  const savedHistories = existing?.histories ?? {};
  const savedTransactions = existing?.transactions ?? {};
  const limitHistory = createLimiter(HISTORY_CONCURRENCY);
  const historyLimitScripts = new Set<string>();
  // Scripts an earlier scan found over the history limit are used, history unknown.
  const previousLimit = new Set(wallet.historyLimitScripts ?? []);
  const histories: Record<string, AddressHistoryObservation> = {};
  const observedAt = new Date().toISOString();
  // The source is fixed for the whole scan: the indexer it started with.
  const observation = liquidChainObservation(observedAt);
  let checked = 0;
  const seenIds = new Set<string>();

  const readHistory = (scripthash: string) =>
    limitHistory(
      () =>
        fetchLiquidHistory(liquidNetwork, scripthash, signal).catch((error: unknown): undefined => {
          signal.throwIfAborted();
          if (classifyLiquidRpcFailure(error) !== 'history-limit') throw error;
          historyLimitScripts.add(scripthash);
          return undefined;
        }),
      signal,
    );

  const scanBranch = async (branch: 0 | 1) => {
    const addresses: LiquidWalletAddress[] = [];
    const knownUsed = Math.max(
      -1,
      ...wallet.addresses
        .filter(
          (a) =>
            a.branch === branch &&
            (savedHistories[a.scripthash]?.history.length || previousLimit.has(a.scripthash)),
        )
        .map((a) => a.index),
    );
    let gap = 0;
    let index = 0;
    const unfinished = () => gap < options.gap || index <= knownUsed;
    while (index < options.maxIndex && unfinished()) {
      signal.throwIfAborted();
      const size = Math.min(LIQUID_SCAN_BATCH, options.maxIndex - index);
      const derived = deriveLiquidScripts(descriptor, primitives, branch, index, size);
      const results = await Promise.all(derived.map((script) => readHistory(script.scripthash)));
      for (const [i, script] of derived.entries()) {
        const history: HistoryEntry[] | undefined = results[i];
        addresses.push(toLiquidWalletAddress(script));
        checked++;
        if (history === undefined) {
          // Over the server's history limit: certainly used, history unknown.
          gap = 0;
          continue;
        }
        histories[script.scripthash] = { history, truncated: false, scannedAt: observedAt };
        gap = history.length ? 0 : gap + 1;
        for (const entry of history) seenIds.add(entry.tx_hash);
      }
      index += size;
      options.onProgress?.({
        done: checked,
        transactions: seenIds.size,
        message: `${wallet.name}: checked ${checked} addresses · ${seenIds.size} transactions`,
      });
    }
    return { addresses, complete: !unfinished() };
  };

  const branchScans = ([0, 1] as const).map((branch) =>
    scanBranch(branch).catch((error: unknown) => {
      scanController.abort();
      throw error;
    }),
  );
  let branches: Awaited<ReturnType<typeof scanBranch>>[];
  try {
    branches = await Promise.all(branchScans);
  } catch (error) {
    await Promise.allSettled(branchScans);
    throw error;
  }
  const scanned = branches.flatMap((branch) => branch.addresses);
  const scannedSlots = new Set(scanned.map((a) => `${a.branch}/${a.index}`));
  const retained = wallet.addresses.filter((a) => !scannedSlots.has(`${a.branch}/${a.index}`));
  const addresses = [...scanned, ...retained];

  // Scripts whose outputs this scan may open: this wallet's and the workspace's other wallets'.
  // A view key written `/<0;1>/*` blinds each script with the key of its own slot.
  const descriptorByScript = new Map<
    string,
    { descriptor: CtDescriptor; slot: LiquidScriptSlot }
  >();
  for (const other of options.otherWallets ?? []) {
    if (other.id === wallet.id) continue;
    const otherDescriptor = liquidWalletDescriptor(other, network, primitives);
    if (sameLiquidScripts(otherDescriptor, descriptor)) continue;
    for (const { scriptPubKey, branch, index } of other.addresses)
      descriptorByScript.set(scriptPubKey, {
        descriptor: otherDescriptor,
        slot: { branch, index },
      });
  }
  for (const { scriptPubKey, branch, index } of addresses)
    descriptorByScript.set(scriptPubKey, { descriptor, slot: { branch, index } });
  const keyFor = (scriptPubKey: string) => {
    const owner = descriptorByScript.get(scriptPubKey);
    return owner
      ? primitives.blindingKeyFor(owner.descriptor, scriptPubKey, owner.slot)
      : undefined;
  };

  const heights = new Map<string, number>();
  for (const observation of Object.values(histories))
    for (const entry of observation.history) heights.set(entry.tx_hash, entry.height);
  // Load unknown transactions, and saved ones with a blinded output paying a script whose key
  // this scan knows: the key may not have been known when it was first observed, or an earlier
  // scan's budget may have stopped reopening it. Unknown ones come first within the budget.
  const toLoad: string[] = [];
  const toReopen: string[] = [];
  const statusOnly: string[] = [];
  for (const [txid, height] of heights) {
    const saved = savedTransactions[txid];
    if (!saved) toLoad.push(txid);
    else if (
      saved.vout.some(
        (output) =>
          output.kind === 'blinded' &&
          output.scriptPubKey !== undefined &&
          descriptorByScript.has(output.scriptPubKey),
      )
    )
      toReopen.push(txid);
    else if (placementChanged(saved, height)) statusOnly.push(txid);
  }
  // Per-scan budget, and room for new records within the workspace's Liquid transaction limit.
  let room = MAX_LIQUID_TRANSACTIONS - Object.keys(savedTransactions).length;
  const loading: string[] = [];
  toLoad.push(...toReopen);
  for (const txid of toLoad) {
    if (loading.length >= MAX_LIQUID_SCAN_TRANSACTIONS) break;
    if (!savedTransactions[txid]) {
      if (room <= 0) continue;
      room--;
    }
    loading.push(txid);
  }
  const truncated = toLoad.length > loading.length;
  // A saved transaction the budget left for the next reopening still gets its placement.
  const reopening = new Set(loading);
  for (const txid of toReopen)
    if (!reopening.has(txid) && placementChanged(savedTransactions[txid], heights.get(txid)!))
      statusOnly.push(txid);

  const blockTimes = new Map<number, number | undefined>();
  const blockTime = async (height: number) => {
    if (height <= 0) return undefined;
    if (!blockTimes.has(height))
      blockTimes.set(height, await fetchLiquidBlockTime(liquidNetwork, height, signal));
    return blockTimes.get(height);
  };

  let loaded = 0;
  let unreadable = 0;
  const fetched = await mapLimit(loading, TRANSACTION_CONCURRENCY, async (txid) => {
    signal.throwIfAborted();
    const hex = await fetchLiquidTransactionHex(liquidNetwork, txid, signal);
    let observed: LiquidTransaction | undefined;
    try {
      const decoded = primitives.decodeTransaction(hex, liquidNetwork);
      if (decoded.txid !== txid) throw new LiquidPrimitiveError('invalid-transaction');
      const candidate = observeLiquidTransaction(decoded, primitives, keyFor);
      const parsed = liquidTransactionSchema.safeParse(candidate);
      if (parsed.success) observed = parsed.data;
    } catch (error) {
      if (!(error instanceof LiquidPrimitiveError) || error.code === 'unavailable') throw error;
    }
    options.onProgress?.({
      done: checked,
      transactions: seenIds.size,
      message: `${wallet.name}: loading transactions ${++loaded}/${loading.length}`,
    });
    if (!observed) {
      unreadable++;
      return undefined;
    }
    const height = heights.get(txid)!;
    return mergeLiquidTransaction(savedTransactions[txid], {
      ...observed,
      status: liquidStatusFromHeight(height, observation, await blockTime(height)),
    });
  });
  const transactions = fetched.filter((tx): tx is LiquidTransaction => tx !== undefined);
  for (const txid of statusOnly) {
    signal.throwIfAborted();
    const saved = savedTransactions[txid];
    const height = heights.get(txid)!;
    const time =
      height > 0 && saved.status?.blockHeight === height && saved.status.blocktime !== undefined
        ? saved.status.blocktime
        : await blockTime(height);
    transactions.push({ ...saved, status: liquidStatusFromHeight(height, observation, time) });
  }
  signal.throwIfAborted();

  // A limited script this scan did not read again stays unresolved.
  for (const scripthash of previousLimit)
    if (!histories[scripthash] && addresses.some((a) => a.scripthash === scripthash))
      historyLimitScripts.add(scripthash);
  // Scripts over the history limit were not read: their saved history proves nothing missing.
  const previousIds = new Set(
    wallet.addresses
      .filter((a) => !historyLimitScripts.has(a.scripthash))
      .flatMap((a) => (savedHistories[a.scripthash]?.history ?? []).map((h) => h.tx_hash)),
  );
  const missingTransactionCount = [...previousIds].filter((id) => !heights.has(id)).length;
  const complete = branches.every((branch) => branch.complete);
  const { historyLimitScripts: _previousLimit, ...unchanged } = wallet;
  return {
    wallet: {
      ...unchanged,
      addresses,
      scannedAt: observedAt,
      scanComplete: complete && !truncated && unreadable === 0 && historyLimitScripts.size === 0,
      scanLimit: options.maxIndex,
      scanGap: options.gap,
      ...(historyLimitScripts.size && { historyLimitScripts: [...historyLimitScripts].sort() }),
    },
    histories,
    transactions,
    truncated,
    unreadableTransactionCount: unreadable,
    missingTransactionCount,
  };
}

/**
 * Merge a Liquid scan into the latest workspace, preserving edits made during I/O: the
 * wallet's name and colour stay as they are now, and a wallet removed or given another
 * descriptor meanwhile is not brought back. Throws when the result would exceed the
 * workspace's Liquid budgets, so a workspace never becomes unsaveable.
 *
 * A transaction a re-read script's history listed before, and that no current history lists
 * any more (replaced or reorganized away), stays as evidence but becomes `inactive`, so it is
 * no swap, balance or provenance fact any more; a trade confirmed from it loses its link
 * (`unlinkRemovedLiquidTrades`). A history that lists it again makes it active again.
 */
export function applyLiquidWalletScan(current: Workspace, result: LiquidScanResult): Workspace {
  const scanned = result.wallet;
  const wallets = current.wallets.liquid ?? [];
  if (
    !wallets.some((wallet) => wallet.id === scanned.id && wallet.descriptor === scanned.descriptor)
  )
    return current;
  const network = liquidNetworkFor(current.network);
  const previous = current.chainData.liquid;
  if (previous && previous.network !== network)
    throw new Error('Liquid chain data belongs to a different network.');
  const transactions = { ...previous?.transactions };
  for (const transaction of result.transactions)
    transactions[transaction.txid] = mergeLiquidTransaction(
      transactions[transaction.txid],
      transaction,
    );
  const histories = { ...previous?.histories, ...result.histories };
  const listed = new Set(
    Object.values(histories).flatMap((observation) =>
      observation.history.map((entry) => entry.tx_hash),
    ),
  );
  const left = new Set<string>();
  for (const scripthash of Object.keys(result.histories))
    for (const { tx_hash: txid } of previous?.histories?.[scripthash]?.history ?? [])
      if (!listed.has(txid) && transactions[txid] && transactions[txid].status?.kind !== 'inactive')
        left.add(txid);
  for (const txid of left)
    transactions[txid] = { ...transactions[txid], status: { kind: 'inactive', confirmations: -1 } };
  const liquid: LiquidChainData = { network, transactions, histories };
  const nextWallets = wallets.map((wallet) =>
    wallet.id === scanned.id
      ? {
          ...scanned,
          name: wallet.name,
          color: wallet.color,
          ...(wallet.refreshedAt !== undefined && { refreshedAt: wallet.refreshedAt }),
        }
      : wallet,
  );
  assertWorkspaceBudget({ chainData: { liquid }, wallets: { liquid: nextWallets } });
  // Trades read the transactions' dates before they leave.
  const unlinked = left.size
    ? unlinkRemovedLiquidTrades(current, (txid) => left.has(txid))
    : current;
  return {
    ...unlinked,
    wallets: { ...unlinked.wallets, liquid: nextWallets },
    chainData: { ...unlinked.chainData, liquid },
  };
}
