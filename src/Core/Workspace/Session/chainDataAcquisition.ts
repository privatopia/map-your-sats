import { HOSTED_MODE } from '../../../buildMode';
import type { FetchPriority, TransactionFetchScope } from '../../ChainData/transactionScheduler';
import {
  clearContextProvenance,
  markContextTransactions,
  promoteInputContext,
} from '../transactionContext';
import { mergeTransactionObservations, type Transaction } from '../../ChainData';

import {
  fetchTransaction,
  fetchAddressBalance,
  fetchAddressUtxos,
  fetchHistory,
  fetchIndexedSpenders,
  loadAddress,
  loadSpending,
  type ScanProgress,
  type SpendingOutpoint,
} from '../../ChainData/api';
import { addressToScriptHash } from '../../Bitcoin/scripts';
import {
  addressHistorySchema,
  addressBalanceSchema,
  addressUtxoObservationSchema,
  type AddressHistoryObservation,
} from '../../ChainData/observations';
import type { Workspace } from '../workspace';
import type { Network } from '../../Bitcoin/network';
import { scanWallet } from '../Wallets/scanning';
import {
  applyLiquidWalletScan,
  scanLiquidWallet,
  type LiquidScanOptions,
  type LiquidScanResult,
} from '../Wallets/liquidScanning';
import { applyWalletScan } from '../Wallets/walletActivity';
import { sameWalletDerivation } from '../Wallets/walletDerivation';
import { MAX_WORKSPACE_WALLET_ADDRESSES, type Wallet } from '../Wallets/wallets';
import {
  addressSetAddresses,
  applyWalletKindScan,
  bitcoinWalletAddressCount,
  bitcoinWalletViews,
  findWalletKind,
  markWalletKindRefreshed,
  sameWalletKindBinding,
  scanAddressSetWallet,
  scanMultisigWallet,
  type WalletKindRecord,
} from '../Wallets/walletKinds';
import {
  addressNeedsCoinCheck,
  fetchWalletUtxos,
  type WalletUtxoBatch,
} from '../Wallets/WalletUtxos/fetchWalletUtxos';
import { MAX_ADDRESS_OBSERVATIONS } from '../budgets';
import type { AddressUtxoObservation } from '../../ChainData/observations';
import {
  analysisInputFingerprint,
  analysisScanScope,
  analysisScanMatches,
  scanAnalysis,
  scanDefaults,
  mergeScanFindingsWithLimit,
  reviewLinkedFindingIds,
  type AnalysisScan,
} from '../Analysis/analysisScan';

export interface RecordTransactionOptions {
  promotionIds?: string[];
  contextIds?: string[];
  /** Reject a late result when the action's source no longer exists. */
  accept?: (workspace: Workspace) => boolean;
  /**
   * A human edit made together with admitting the transactions, such as confirming the
   * suggestion they explain. The admission and the edit are then one Undo step.
   */
  edit?: (workspace: Workspace) => Workspace;
}

/** Session-bound reads and accepted observations. Reads alone never change the document. */
export interface ChainDataAcquisition {
  readonly network?: Network;
  read: {
    spending: (
      transaction: Transaction,
      vout: number | undefined,
      signal?: AbortSignal,
      offset?: number,
      unavailableTxids?: readonly string[],
    ) => ReturnType<typeof loadSpending>;
    transaction: (
      id: string,
      signal?: AbortSignal,
      priority?: FetchPriority,
      height?: number,
      fresh?: boolean,
    ) => Promise<Transaction>;
    addressBalance: (
      address: string,
      signal?: AbortSignal,
    ) => ReturnType<typeof fetchAddressBalance>;
    addressUtxos: (address: string, signal?: AbortSignal) => ReturnType<typeof fetchAddressUtxos>;
    addressHistory: (address: string, signal?: AbortSignal) => Promise<AddressHistoryObservation>;
    /**
     * Spending transactions through the node's spender index only, never the Electrum history
     * fallback. Only spenders `wanted` accepts are downloaded. `available` is false when the
     * node has no spender index or it could not answer.
     */
    indexedSpenders: (
      points: SpendingOutpoint[],
      signal: AbortSignal | undefined,
      wanted: (txid: string) => boolean,
    ) => Promise<{ available: boolean; transactions: Transaction[] }>;
  };
  observe: {
    /** One refresh intention: accepted discovery, bounded coin batches, then changed-evidence analysis. */
    walletRefresh: (wallet: Wallet, options: WalletRefreshOptions) => Promise<WalletRefreshResult>;
    /**
     * One scan of a Liquid wallet with the given Liquid primitives, accepted in one edit that is
     * not an Undo step. Resolves to undefined when the wallet is gone or was replaced meanwhile.
     */
    liquidWallet: (
      walletId: string,
      options: Omit<LiquidScanOptions, 'otherWallets'>,
    ) => Promise<LiquidScanResult | undefined>;
    /**
     * One scan of a multisig or address-list wallet with a check of its coins, accepted in one
     * edit that is not an Undo step. Resolves to undefined when the wallet is gone or was
     * replaced meanwhile.
     */
    walletKind: (
      walletId: string,
      options: Omit<WalletRefreshOptions, 'activeOnly' | 'analysis'>,
    ) => Promise<WalletKindRefreshResult | undefined>;
    /** One analysis pass over the union of the wallets' loaded transactions, accepted in one edit. */
    walletAnalysis: (
      walletIds: readonly string[],
      options?: { signal?: AbortSignal },
    ) => Promise<AnalysisScan | undefined>;
    /** Retain completed watched-address checks if a later address fails or is cancelled. */
    watchedAddresses: (
      addresses: readonly string[],
      options?: { signal?: AbortSignal; accept?: (workspace: Workspace) => boolean },
    ) => Promise<{ added: number; refreshed: number; partial: boolean }>;
    /** A real refresh, accepted without changing Graph scope or resurrecting removed data. */
    refreshTransaction: (id: string, signal?: AbortSignal) => Promise<boolean>;
    transactions: (
      id: string,
      transactions: Transaction[],
      options?: RecordTransactionOptions,
    ) => boolean;
    /** Completed address batches can publish together at the workflow's existing checkpoint. */
    addresses: (
      observations: AddressObservations,
      accept?: (workspace: Workspace) => boolean,
    ) => boolean;
    /** Raw history and small detail batches are accepted progressively, including completed work on cancellation. */
    addressHistory: (
      address: string,
      options?: {
        signal?: AbortSignal;
        accept?: (workspace: Workspace) => boolean;
        onProgress?: (progress: ScanProgress) => void;
        onHistory?: (detailTotal: number) => void;
      },
    ) => ReturnType<typeof loadAddress>;
  };
}

export type WalletRefreshOptions = Pick<
  Parameters<typeof scanWallet>[3],
  'gap' | 'maxIndex' | 'signal' | 'onProgress' | 'activeOnly'
> & {
  /** False defers wallet analysis to the caller, for example until a bulk import ends. */
  analysis?: boolean;
};

export type WalletRefreshResult = Awaited<ReturnType<typeof scanWallet>> & {
  snapshot: Workspace;
  coins: WalletUtxoBatch;
  analysis?: AnalysisScan;
  /** Addresses whose coins were not queried because their history did not change. */
  unchangedAddresses?: number;
};

export interface WalletKindRefreshResult {
  wallet: WalletKindRecord;
  transactions: Transaction[];
  truncated: boolean;
  coins: WalletUtxoBatch;
}

/** The same coins with the same placement, regardless of check time or order. */
export function sameAddressUtxos(
  previous: AddressUtxoObservation | undefined,
  next: AddressUtxoObservation,
): boolean {
  if (!previous || previous.network !== next.network) return false;
  if (previous.utxos.length !== next.utxos.length) return false;
  const key = (utxo: AddressUtxoObservation['utxos'][number]) =>
    `${utxo.txid}:${utxo.vout}:${utxo.valueSats}:${utxo.height}`;
  const keys = new Set(previous.utxos.map(key));
  return next.utxos.every((utxo) => keys.has(key(utxo)));
}

export type AddressObservations = Pick<
  Workspace['chainData'],
  'addressHistories' | 'addressBalances' | 'addressUtxos'
>;

interface Inputs {
  /** Transient admission from App connection policy, never a document restriction. */
  allowNetwork?: boolean;
  activeWorkspace?: Pick<Workspace, 'id' | 'network' | 'demo'>;
  getUnlocked: (id: string) =>
    | {
        fetchScope: TransactionFetchScope;
        data: Workspace;
        locking: boolean;
        edit: (update: (current: Workspace) => Workspace, undo?: boolean) => void;
      }
    | undefined;
  fetchScope?: TransactionFetchScope;
}

/** Wallet addresses a workspace holds, which saving limits to `MAX_WORKSPACE_WALLET_ADDRESSES`. */
function walletAddressCount(workspace: Workspace): number {
  return bitcoinWalletAddressCount(workspace.wallets);
}

function addressLimitError(wallet: Pick<Wallet, 'name'>): Error {
  return new Error(
    `${wallet.name} was not refreshed: the workspace would exceed its ${MAX_WORKSPACE_WALLET_ADDRESSES.toLocaleString('en-US')} wallet address limit.`,
  );
}

export function createChainDataAcquisition({
  allowNetwork = true,
  activeWorkspace,
  getUnlocked,
  fetchScope,
}: Inputs): ChainDataAcquisition {
  const analyzedInputs = new Map<string, string>();
  // Capture the original session token, not only its persistent workspace ID.
  const currentSession = (id: string) => {
    const session = getUnlocked(id);
    return id === activeWorkspace?.id &&
      session &&
      session.data.network === activeWorkspace.network &&
      session.fetchScope === fetchScope &&
      !fetchScope?.closed &&
      !session.locking
      ? session
      : undefined;
  };
  const settleOnAbort = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const abort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      if (signal.aborted) return abort();
      signal.addEventListener('abort', abort, { once: true });
      work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  const requireSession = (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    if (!activeWorkspace) throw new Error('Open a workspace first.');
    const session = currentSession(activeWorkspace.id);
    if (!session) throw new DOMException('Workspace session ended.', 'AbortError');
    return session;
  };
  const requestSignal = (signal?: AbortSignal) => {
    requireSession(signal);
    if (!allowNetwork || activeWorkspace?.demo)
      throw new Error(
        'Live Bitcoin data is unavailable. Connect to a matching backend to load or refresh records.',
      );
    return signal ? AbortSignal.any([signal, fetchScope!.signal]) : fetchScope!.signal;
  };
  const getTransaction = async (
    id: string,
    signal?: AbortSignal,
    priority: FetchPriority = 'navigation',
    height?: number,
    fresh = false,
  ) => {
    const session = requireSession(signal);
    const txid = id.toLowerCase();
    return (
      (fresh ? undefined : session.data.chainData.transactions[txid]) ??
      fetchTransaction(session.data.network, txid, requestSignal(signal), height, {
        scope: fetchScope,
        priority,
      })
    );
  };
  const getAddressBalance = async (address: string, signal?: AbortSignal) => {
    const session = requireSession(signal),
      identity = {};
    fetchScope!.beginObservation(identity);
    const result = await fetchAddressBalance(session.data.network, address, requestSignal(signal));
    requireSession(signal);
    return fetchScope!.markDataObservation(result, identity);
  };
  const getAddressUtxos = async (address: string, signal?: AbortSignal) => {
    const session = requireSession(signal),
      identity = {};
    fetchScope!.beginObservation(identity);
    const result = await fetchAddressUtxos(session.data.network, address, requestSignal(signal));
    requireSession(signal);
    return fetchScope!.markDataObservation(result, identity);
  };
  const getAddressHistory = async (address: string, signal?: AbortSignal) => {
    const session = requireSession(signal),
      identity = {};
    fetchScope!.beginObservation(identity);
    const history = await fetchHistory(
      session.data.network,
      addressToScriptHash(address, session.data.network),
      requestSignal(signal),
      address,
    );
    requireSession(signal);
    return fetchScope!.markDataObservation(
      { history, truncated: false, scannedAt: new Date().toISOString() },
      identity,
    );
  };
  const withAddressObservations = (current: Workspace, observations: AddressObservations) => {
    let data = current.chainData;
    for (const kind of ['addressHistories', 'addressBalances', 'addressUtxos'] as const) {
      for (const [address, observation] of Object.entries(observations[kind] ?? {})) {
        addressToScriptHash(address, current.network);
        const schema =
          kind === 'addressHistories'
            ? addressHistorySchema
            : kind === 'addressBalances'
              ? addressBalanceSchema
              : addressUtxoObservationSchema;
        schema.parse(observation);
        if ('network' in observation && observation.network !== current.network)
          throw new Error('Address observation belongs to a different network.');
        const previous = current.chainData[kind]?.[address];
        if (previous && fetchScope!.isOlderDataObservation(observation, previous)) continue;
        if (data === current.chainData) data = { ...data };
        // Each map retains its own observation shape; validation above checks that shape.
        Object.assign(data, { [kind]: { ...data[kind], [address]: observation } });
      }
    }
    if (
      data.addressBalances !== current.chainData.addressBalances &&
      Object.keys(data.addressBalances ?? {}).length > MAX_ADDRESS_OBSERVATIONS
    )
      throw new Error('The workspace balance limit was reached.');
    return data === current.chainData ? current : { ...current, chainData: data };
  };
  /** Changed coin sets only, within the observation budget. Redundant empty results for
   * addresses whose wallet history is empty make room first; anything still over the
   * budget is returned as not recorded rather than failing the whole refresh. */
  const withWalletCoins = (
    current: Workspace,
    observations: Record<string, AddressUtxoObservation>,
  ): { workspace: Workspace; dropped: string[] } => {
    const existing = current.chainData.addressUtxos ?? {};
    const changed = Object.entries(observations).filter(
      ([address, observation]) => !sameAddressUtxos(existing[address], observation),
    );
    if (!changed.length) return { workspace: current, dropped: [] };
    let base = current;
    let room = MAX_ADDRESS_OBSERVATIONS - Object.keys(existing).length;
    const added = changed.filter(([address]) => !existing[address]).length;
    if (added > room) {
      const redundant = new Set<string>();
      for (const wallet of bitcoinWalletViews(current.wallets))
        for (const address of wallet.addresses)
          if (
            address.history &&
            !address.history.length &&
            existing[address.address]?.utxos.length === 0
          )
            redundant.add(address.address);
      if (redundant.size) {
        const kept = Object.fromEntries(
          Object.entries(existing).filter(([address]) => !redundant.has(address)),
        );
        room += redundant.size;
        base = { ...current, chainData: { ...current.chainData, addressUtxos: kept } };
      }
    }
    const accepted: Record<string, AddressUtxoObservation> = {};
    const dropped: string[] = [];
    const retained = base.chainData.addressUtxos ?? {};
    for (const [address, observation] of changed) {
      if (!retained[address]) {
        if (room <= 0) {
          dropped.push(address);
          continue;
        }
        room--;
      }
      accepted[address] = observation;
    }
    return { workspace: withAddressObservations(base, { addressUtxos: accepted }), dropped };
  };
  const recordAddressObservations = (
    observations: AddressObservations,
    accept?: (workspace: Workspace) => boolean,
  ) => {
    let accepted = false;
    if (!activeWorkspace) return false;
    currentSession(activeWorkspace.id)?.edit((current) => {
      if (accept && !accept(current)) return current;
      accepted = true;
      return withAddressObservations(current, observations);
    }, false);
    return accepted;
  };
  const observeAddressHistory: ChainDataAcquisition['observe']['addressHistory'] = async (
    address,
    options = {},
  ) => {
    const session = requireSession(options.signal);
    const identity = {};
    fetchScope!.beginObservation(identity);
    let pending: Transaction[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publicationController = new AbortController();
    let publicationError: unknown;
    let publicationFailed = false;
    const flush = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      const batch = pending;
      pending = [];
      if (batch.length) recordTransactions(session.data.id, batch, { accept: options.accept });
    };
    try {
      const result = await loadAddress(
        address,
        session.data.network,
        session.data.chainData.transactions,
        AbortSignal.any([requestSignal(options.signal), publicationController.signal]),
        options.onProgress,
        { scope: fetchScope },
        {
          onHistory: (history, detailTotal, truncated) => {
            const observation = fetchScope!.markDataObservation(
              { history, truncated, scannedAt: new Date().toISOString() },
              identity,
            );
            recordAddressObservations(
              { addressHistories: { [address]: observation } },
              options.accept,
            );
            options.onHistory?.(detailTotal);
          },
          onTransaction: (transaction) => {
            pending.push(transaction);
            if (!timer)
              timer = setTimeout(() => {
                try {
                  flush();
                } catch (error) {
                  publicationError = error;
                  publicationFailed = true;
                  publicationController.abort();
                }
              }, 16);
          },
        },
      );
      if (publicationFailed) throw publicationError;
      flush();
      recordTransactions(session.data.id, [], {
        promotionIds: result.observedTransactionIds,
        accept: options.accept,
      });
      return result;
    } catch (error) {
      throw publicationFailed ? publicationError : error;
    } finally {
      if (timer) clearTimeout(timer);
      if (!publicationFailed) flush();
    }
  };
  const recordTransactions = (
    id: string,
    transactions: Transaction[],
    options: RecordTransactionOptions = {},
  ) => {
    const promotionIds =
      options.promotionIds ?? transactions.map((transaction) => transaction.txid);
    let accepted = false;
    currentSession(id)?.edit((current) => {
      if (options.accept && !options.accept(current)) return current;
      accepted = true;
      if (!transactions.length && !promotionIds.length)
        return options.edit ? options.edit(current) : current;
      const promoted = options.contextIds
        ? promoteInputContext(current, promotionIds)
        : clearContextProvenance(current, promotionIds);
      const merged = !transactions.length
        ? promoted
        : {
            ...promoted,
            chainData: {
              ...promoted.chainData,
              transactions: {
                ...promoted.chainData.transactions,
                ...Object.fromEntries(
                  transactions.map((transaction) => [
                    transaction.txid,
                    mergeTransactionObservations(
                      promoted.chainData.transactions[transaction.txid],
                      transaction,
                      current.network,
                    ),
                  ]),
                ),
              },
            },
          };
      const admitted = options.contextIds
        ? markContextTransactions(merged, options.contextIds)
        : merged;
      return options.edit ? options.edit(admitted) : admitted;
    }, !!options.edit);
    return accepted;
  };
  const refreshTransaction = async (id: string, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    if (!activeWorkspace) throw new Error('Open a workspace first.');
    const session = currentSession(activeWorkspace.id);
    if (!session || session.locking)
      throw new DOMException('Workspace session ended.', 'AbortError');
    requestSignal(signal);
    const txid = id.toLowerCase();
    if (!session.data.chainData.transactions[txid]) return false;
    const transaction = await fetchTransaction(activeWorkspace.network, txid, signal, undefined, {
      scope: fetchScope,
      priority: 'navigation',
      observation: {},
    });
    signal?.throwIfAborted();
    return recordTransactions(activeWorkspace.id, [transaction], {
      promotionIds: [],
      accept: (workspace) => !!workspace.chainData.transactions[txid],
    });
  };
  return {
    network: activeWorkspace?.network,
    read: {
      spending: async (transaction, vout, signal, offset, unavailableTxids) => {
        const session = requireSession(signal);
        // The hosted site never looks for spenders on a public server: loaded evidence only.
        if (!allowNetwork || activeWorkspace?.demo || HOSTED_MODE) {
          const wanted = new Set(
            transaction.vout
              .filter((output) => vout === undefined || output.n === vout)
              .map((output) => output.n),
          );
          return {
            transactions: Object.values(session.data.chainData.transactions).filter((candidate) =>
              candidate.vin.some(
                (input) =>
                  input.txid === transaction.txid &&
                  input.vout !== undefined &&
                  wanted.has(input.vout),
              ),
            ),
            truncated: true,
            provenance: { exact: 'not-attempted' },
          };
        }
        const result = await loadSpending(
          transaction,
          {
            network: session.data.network,
            transactions: session.data.chainData.transactions,
          },
          vout,
          requestSignal(signal),
          offset,
          { scope: fetchScope, priority: 'background' },
          unavailableTxids,
        );
        requireSession(signal);
        return result;
      },
      transaction: getTransaction,
      addressBalance: getAddressBalance,
      addressUtxos: getAddressUtxos,
      addressHistory: getAddressHistory,
      indexedSpenders: async (points, signal, wanted) => {
        const session = requireSession(signal);
        if (!allowNetwork || activeWorkspace?.demo || HOSTED_MODE)
          return { available: false, transactions: [] };
        // The index answered when a spender was offered or every point was resolved.
        let answered = false;
        const result = await fetchIndexedSpenders(
          session.data.network,
          points,
          {},
          requestSignal(signal),
          { scope: fetchScope, priority: 'background' },
          (txid) => {
            answered = true;
            return wanted(txid);
          },
        );
        requireSession(signal);
        return {
          available: !!result && (answered || result.exact === 'complete'),
          transactions: result?.transactions ?? [],
        };
      },
    },
    observe: {
      walletRefresh: async (wallet, options) => {
        const session = requireSession(options.signal);
        const isBound = (current: Workspace) =>
          current.wallets.definitions.some(
            (entry) => entry.id === wallet.id && sameWalletDerivation(entry, wallet),
          );
        if (!isBound(session.data))
          throw new DOMException('Wallet was removed or replaced.', 'AbortError');
        const before =
          session.data.wallets.definitions.find((entry) => entry.id === wallet.id) ?? wallet;
        const result = await scanWallet(
          wallet,
          session.data.network,
          session.data.chainData.transactions,
          {
            ...options,
            signal: requestSignal(options.signal),
            fetchHints: { scope: fetchScope },
          },
        );
        const latest = requireSession(options.signal);
        if (!isBound(latest.data))
          throw new DOMException('Wallet was removed or replaced.', 'AbortError');
        // Discovery, changed coins, analysis findings and completion are accepted together in
        // one edit below. Discovery is kept even if checking coins later fails or is cancelled.
        const baseAddresses = latest.data.wallets.definitions.find(
          (entry) => entry.id === wallet.id,
        )!.addresses;
        const sameBase = (current: Workspace) =>
          isBound(current) &&
          current.wallets.definitions.some(
            (entry) => entry.id === wallet.id && entry.addresses === baseAddresses,
          );
        const discoveredWorkspace = applyWalletScan(
          latest.data,
          result.wallet,
          result.transactions,
        );
        // A workspace over the address limit could no longer be saved.
        if (walletAddressCount(discoveredWorkspace) > MAX_WORKSPACE_WALLET_ADDRESSES)
          throw addressLimitError(wallet);
        const discovered = discoveredWorkspace.wallets.definitions.find(
          (entry) => entry.id === wallet.id,
        )!;
        let coins: WalletUtxoBatch = {
          network: session.data.network,
          walletId: wallet.id,
          records: [],
          observations: {},
          checkedAt: '',
          totalAddresses: 0,
          checkedAddresses: 0,
          successfulAddresses: 0,
          errors: [],
        };
        let analysis: AnalysisScan | undefined;
        let unchangedAddresses = 0;
        let coinsComplete = false;
        let failure: { error: unknown } | undefined;
        try {
          // History lists every receive and spend, including the mempool, so an address whose
          // history did not change since its saved coin check still has the same coins.
          const savedHistory = new Map(
            before.addresses.map((address) => [address.address, JSON.stringify(address.history)]),
          );
          const saved = latest.data.chainData.addressUtxos ?? {};
          const toCheck = discovered.addresses.filter((address) => {
            if (!addressNeedsCoinCheck(address)) return false;
            if (
              options.activeOnly &&
              saved[address.address] &&
              savedHistory.get(address.address) === JSON.stringify(address.history)
            ) {
              unchangedAddresses++;
              return false;
            }
            return true;
          });
          let cursor = 0;
          while (toCheck.length) {
            if (!sameBase(requireSession(options.signal).data))
              throw new DOMException('Wallet changed during refresh.', 'AbortError');
            const batch = await fetchWalletUtxos(
              session.data.network,
              { ...discovered, addresses: toCheck },
              {
                cursor,
                signal: requestSignal(options.signal),
                readAddressUtxos: getAddressUtxos,
                onProgress: (loaded, total) =>
                  options.onProgress?.({
                    done: loaded,
                    total,
                    message: `Checking coins ${loaded}/${total}`,
                  }),
              },
            );
            coins =
              cursor > 0
                ? {
                    ...batch,
                    records: [...coins.records, ...batch.records],
                    observations: { ...coins.observations, ...batch.observations },
                    successfulAddresses: coins.successfulAddresses + batch.successfulAddresses,
                    errors: [...coins.errors, ...batch.errors],
                  }
                : batch;
            if (batch.nextCursor === undefined) break;
            cursor = batch.nextCursor;
          }
          if (!sameBase(requireSession(options.signal).data))
            throw new DOMException('Wallet changed during refresh.', 'AbortError');
          coinsComplete = true;
          if (options.analysis !== false) {
            const provisional = withWalletCoins(
              applyWalletScan(
                requireSession(options.signal).data,
                result.wallet,
                result.transactions,
              ),
              coins.observations,
            ).workspace;
            const scope = analysisScanScope(provisional, undefined, discovered);
            const fingerprint = analysisInputFingerprint(provisional, scope.txids);
            if (scope.txids.length && analyzedInputs.get(wallet.id) !== fingerprint) {
              options.onProgress?.({ done: 0, message: 'Updating wallet analysis' });
              analysis = await scanAnalysis(
                provisional,
                scope,
                scanDefaults(),
                requestSignal(options.signal),
              );
            }
          }
        } catch (error) {
          failure = { error };
        }
        let accepted = false;
        let analysisAccepted = false;
        let droppedFindings = 0;
        const committed = currentSession(session.data.id);
        committed?.edit((current) => {
          if (!isBound(current)) return current;
          let next = applyWalletScan(current, result.wallet, result.transactions);
          if (walletAddressCount(next) > MAX_WORKSPACE_WALLET_ADDRESSES) {
            failure ??= { error: addressLimitError(wallet) };
            return current;
          }
          accepted = true;
          if (!sameBase(current)) return next;
          if (coinsComplete || Object.keys(coins.observations).length) {
            const recorded = withWalletCoins(next, coins.observations);
            next = recorded.workspace;
            if (recorded.dropped.length)
              coins = {
                ...coins,
                errors: [
                  ...coins.errors,
                  ...recorded.dropped.map((address) => ({
                    address,
                    message:
                      'The workspace observation limit was reached. These coins were not saved.',
                  })),
                ],
              };
          }
          const completed = analysis;
          if (completed && analysisScanMatches(completed, next)) {
            analysisAccepted = true;
            const merged = mergeScanFindingsWithLimit(
              next.analysis.findings,
              completed,
              reviewLinkedFindingIds(next),
            );
            droppedFindings = merged.dropped;
            next = { ...next, analysis: { ...next.analysis, findings: merged.findings } };
          }
          if (
            !failure &&
            result.wallet.scanComplete &&
            !coins.errors.length &&
            (!analysis || (analysisAccepted && !analysis.reports.some((r) => r.status === 'error')))
          ) {
            const refreshedAt = new Date().toISOString();
            next = {
              ...next,
              wallets: {
                ...next.wallets,
                definitions: next.wallets.definitions.map((entry) =>
                  entry.id === wallet.id ? { ...entry, refreshedAt } : entry,
                ),
              },
            };
          }
          return next;
        }, false);
        if (failure) throw failure.error;
        if (!accepted) throw new DOMException('Wallet was removed or replaced.', 'AbortError');
        // Findings for evidence that changed meanwhile are dropped and the next refresh
        // analyses again; failed tools are likewise retried rather than marked complete.
        // Findings dropped at the workspace limit are retried too, once space is available.
        if (
          analysis &&
          analysisAccepted &&
          !droppedFindings &&
          !analysis.reports.some((report) => report.status === 'error')
        )
          analyzedInputs.set(wallet.id, analysis.inputFingerprint ?? '');
        const completedSnapshot = requireSession(options.signal).data;
        return {
          ...result,
          wallet: completedSnapshot.wallets.definitions.find((entry) => entry.id === wallet.id)!,
          coins,
          analysis: analysisAccepted && analysis ? { ...analysis, droppedFindings } : undefined,
          unchangedAddresses,
          snapshot: completedSnapshot,
        };
      },
      liquidWallet: async (walletId, options) => {
        const session = requireSession(options.signal);
        if (activeWorkspace?.demo)
          throw new Error('Live Liquid data is unavailable in this demo workspace.');
        const wallets = session.data.wallets.liquid ?? [];
        const wallet = wallets.find((entry) => entry.id === walletId);
        if (!wallet) return undefined;
        const signal = options.signal
          ? AbortSignal.any([options.signal, fetchScope!.signal])
          : fetchScope!.signal;
        // Cancelling settles the call at once, even if a lookup inside the scan never does;
        // a result that arrives later is dropped by the check below.
        const result = await settleOnAbort(
          scanLiquidWallet(wallet, session.data.network, session.data.chainData.liquid, {
            ...options,
            signal,
            otherWallets: wallets.filter((entry) => entry.id !== walletId),
          }),
          signal,
        );
        let accepted = false;
        requireSession(options.signal).edit((current) => {
          const next = applyLiquidWalletScan(current, result);
          accepted = next !== current;
          return next;
        }, false);
        return accepted ? result : undefined;
      },
      walletKind: async (walletId, options) => {
        const session = requireSession(options.signal);
        const found = findWalletKind(session.data.wallets, walletId);
        if (!found) return undefined;
        const network = session.data.network;
        const scanOptions = {
          ...options,
          signal: requestSignal(options.signal),
          fetchHints: { scope: fetchScope },
        };
        const scan =
          found.kind === 'multisig'
            ? await scanMultisigWallet(
                found.wallet,
                network,
                session.data.chainData.transactions,
                scanOptions,
              )
            : await scanAddressSetWallet(
                found.wallet,
                network,
                session.data.chainData.transactions,
                scanOptions,
              );
        const scanned = { kind: found.kind, wallet: scan.wallet } as WalletKindRecord;
        const isBound = (current: Workspace) => {
          const latest = findWalletKind(current.wallets, walletId);
          return !!latest && sameWalletKindBinding(latest, found);
        };
        if (!isBound(requireSession(options.signal).data)) return undefined;
        // Coins of every address with history, as for a single-key wallet's refresh.
        const addresses =
          scanned.kind === 'multisig'
            ? scanned.wallet.addresses
            : addressSetAddresses(scanned.wallet);
        let coins: WalletUtxoBatch = {
          network,
          walletId,
          records: [],
          observations: {},
          checkedAt: '',
          totalAddresses: 0,
          checkedAddresses: 0,
          successfulAddresses: 0,
          errors: [],
        };
        let coinsComplete = false;
        let failure: { error: unknown } | undefined;
        try {
          let cursor = 0;
          for (;;) {
            const batch = await fetchWalletUtxos(
              network,
              { id: walletId, addresses },
              {
                cursor,
                signal: requestSignal(options.signal),
                readAddressUtxos: getAddressUtxos,
                onProgress: (loaded, total) =>
                  options.onProgress?.({
                    done: loaded,
                    total,
                    message: `Checking coins ${loaded}/${total}`,
                  }),
              },
            );
            coins =
              cursor > 0
                ? {
                    ...batch,
                    records: [...coins.records, ...batch.records],
                    observations: { ...coins.observations, ...batch.observations },
                    successfulAddresses: coins.successfulAddresses + batch.successfulAddresses,
                    errors: [...coins.errors, ...batch.errors],
                  }
                : batch;
            if (batch.nextCursor === undefined) break;
            cursor = batch.nextCursor;
          }
          coinsComplete = true;
        } catch (error) {
          failure = { error };
        }
        let accepted = false;
        currentSession(session.data.id)?.edit((current) => {
          if (!isBound(current)) return current;
          let next = applyWalletKindScan(current, scanned, scan.transactions);
          // A workspace over the address limit could no longer be saved.
          if (walletAddressCount(next) > MAX_WORKSPACE_WALLET_ADDRESSES) {
            failure ??= { error: addressLimitError(found.wallet) };
            return current;
          }
          accepted = true;
          if (Object.keys(coins.observations).length) {
            const recorded = withWalletCoins(next, coins.observations);
            next = recorded.workspace;
            // Coins over the observation limit were not saved: not a complete refresh.
            if (recorded.dropped.length)
              coins = {
                ...coins,
                errors: [
                  ...coins.errors,
                  ...recorded.dropped.map((address) => ({
                    address,
                    message:
                      'The workspace observation limit was reached. These coins were not saved.',
                  })),
                ],
              };
          }
          if (!failure && coinsComplete && scan.wallet.scanComplete && !coins.errors.length)
            next = markWalletKindRefreshed(next, walletId, new Date().toISOString());
          return next;
        }, false);
        if (failure) throw failure.error;
        if (!accepted) return undefined;
        const latest = findWalletKind(requireSession(options.signal).data.wallets, walletId);
        return latest
          ? { wallet: latest, transactions: scan.transactions, truncated: scan.truncated, coins }
          : undefined;
      },
      walletAnalysis: async (walletIds, options = {}) => {
        const session = requireSession(options.signal);
        const wallets = session.data.wallets.definitions.filter((entry) =>
          walletIds.includes(entry.id),
        );
        const txids = [
          ...new Set(
            wallets.flatMap((entry) => analysisScanScope(session.data, undefined, entry).txids),
          ),
        ].sort();
        if (!txids.length) return undefined;
        const scope = {
          kind: 'wallet' as const,
          label: wallets.length === 1 ? `Wallet ${wallets[0].name}` : `${wallets.length} wallets`,
          explanation:
            'Loaded transactions associated with verified derived addresses of these wallets. Unloaded history and undiscovered addresses are not scanned.',
          txids,
        };
        const analysis = await scanAnalysis(
          session.data,
          scope,
          scanDefaults(),
          requestSignal(options.signal),
        );
        let accepted = false;
        let droppedFindings = 0;
        const fingerprints = new Map<string, string>();
        requireSession(options.signal).edit((current) => {
          if (!analysisScanMatches(analysis, current)) return current;
          accepted = true;
          // Each wallet's own input fingerprint, so its next refresh skips unchanged evidence.
          for (const entry of current.wallets.definitions.filter((item) =>
            walletIds.includes(item.id),
          ))
            fingerprints.set(
              entry.id,
              analysisInputFingerprint(current, analysisScanScope(current, undefined, entry).txids),
            );
          const merged = mergeScanFindingsWithLimit(
            current.analysis.findings,
            analysis,
            reviewLinkedFindingIds(current),
          );
          droppedFindings = merged.dropped;
          return { ...current, analysis: { ...current.analysis, findings: merged.findings } };
        }, false);
        if (!accepted)
          throw new DOMException('Wallet evidence changed during analysis.', 'AbortError');
        if (!droppedFindings && !analysis.reports.some((report) => report.status === 'error'))
          for (const [id, fingerprint] of fingerprints) analyzedInputs.set(id, fingerprint);
        return { ...analysis, droppedFindings };
      },
      watchedAddresses: async (addresses, options = {}) => {
        const session = requireSession(options.signal);
        const known = { ...session.data.chainData.transactions };
        const completed: {
          address: string;
          result: Awaited<ReturnType<typeof loadAddress>>;
          observation: AddressHistoryObservation;
        }[] = [];
        let added = 0,
          refreshed = 0,
          partial = false;
        try {
          for (const address of addresses) {
            const latest = requireSession(options.signal);
            if (!latest.data.chainData.watchedAddresses.includes(address)) continue;
            const identity = {};
            fetchScope!.beginObservation(identity);
            const result = await loadAddress(
              address,
              session.data.network,
              known,
              requestSignal(options.signal),
              undefined,
              { scope: fetchScope },
            );
            requireSession(options.signal);
            completed.push({
              address,
              result,
              observation: fetchScope!.markDataObservation(
                {
                  history: result.history,
                  truncated: result.truncated,
                  scannedAt: new Date().toISOString(),
                },
                identity,
              ),
            });
            for (const tx of result.transactions) {
              if (known[tx.txid]) refreshed++;
              else added++;
              known[tx.txid] = mergeTransactionObservations(
                known[tx.txid],
                tx,
                session.data.network,
              );
            }
            partial ||= result.truncated;
          }
        } finally {
          const latest = currentSession(session.data.id);
          if (latest && (!options.accept || options.accept(latest.data))) {
            const retained = completed.filter(({ address }) =>
              latest.data.chainData.watchedAddresses.includes(address),
            );
            recordTransactions(
              session.data.id,
              retained.flatMap(({ result }) => result.transactions),
              {
                promotionIds: retained.flatMap(({ result }) => result.observedTransactionIds),
                accept: options.accept,
              },
            );
            recordAddressObservations(
              {
                addressHistories: Object.fromEntries(
                  retained.map(({ address, observation }) => [address, observation]),
                ),
              },
              options.accept,
            );
          }
        }
        return { added, refreshed, partial };
      },
      transactions: recordTransactions,
      refreshTransaction,
      addresses: recordAddressObservations,
      addressHistory: observeAddressHistory,
    },
  };
}
