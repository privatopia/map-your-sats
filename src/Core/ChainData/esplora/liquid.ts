import type { z } from 'zod';
import type { LiquidNetwork } from '../../Liquid/network';
import { isLiquidNetwork } from '../../Liquid/network';
import type { HistoryEntry, RpcFailureKind } from '../api';
import { LiquidRpcError } from '../liquidApi';
import type { PublicChainProviderId } from './consent';
import {
  ESPLORA_CONFIRMED_PAGE_SIZE,
  ESPLORA_MEMPOOL_PAGE_MAX,
  esploraBlockSchema,
  esploraBlockStatusSchema,
  esploraHashTextSchema,
  esploraHeightTextSchema,
  esploraHistoryPageSchema,
  esploraOutspendsSchema,
  esploraScriptHashFromElectrum,
  esploraScriptHashStatsSchema,
  esploraTransactionHexSchema,
  esploraTxStatusSchema,
  esploraUrl,
  HOSTED_MAX_HISTORY_PER_SCRIPT,
  PUBLIC_CHAIN_GENESIS,
  type EsploraBitcoinTransaction,
  type EsploraBlock,
  type EsploraBlockStatus,
  type EsploraHistoryEntry,
  type EsploraOutspend,
  type EsploraRoute,
  type EsploraScriptHash,
  type EsploraScriptHashStats,
  type EsploraTxStatus,
  type EsploraUtxo,
  type PublicChainReader,
} from './contract';

/**
 * Liquid reads from a public Esplora server (hosted build, after consent). Only routes from
 * `esploraUrl` are requested: script hashes, txids, block hashes and heights. Descriptors,
 * blinding keys and confidential addresses never reach this module, so they cannot reach a
 * request. Transactions are taken as raw hex only; the caller decodes them locally, checks the
 * txid and unblinds its own outputs. Amounts the server shows as commitments are never read
 * from the server, so a hidden amount stays unknown, never zero.
 */

/**
 * One GET to the provider and network a reader is bound to, returning the response body as
 * text. The Esplora client (throttle, retries, size caps) supplies this; `esploraTextGet` is a
 * plain fetch-based version for callers without one.
 */
export type EsploraTextGet = (route: EsploraRoute, signal?: AbortSignal) => Promise<string>;

/** The subset of `fetch` the plain getter uses; tests pass a fake. */
export type EsploraFetch = (
  url: string,
  init: RequestInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'text'>>;

/** Longest response body accepted, in characters (a raw transaction is capped at 8 MB of hex). */
export const MAX_ESPLORA_RESPONSE_CHARS = 10_000_000;

function failure(message: string, kind: RpcFailureKind, status?: number): LiquidRpcError {
  return new LiquidRpcError(message, undefined, status, kind);
}

function failureForStatus(status: number): RpcFailureKind {
  if (status === 429) return 'rate-limited';
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 500) return 'backend-unavailable';
  return 'lookup-failed';
}

/**
 * A fetch-based `EsploraTextGet` for one provider and network: no cookies, no referrer, no
 * cache, no redirects. Fails with `LiquidRpcError` failure kinds and never repeats upstream
 * text or the URL in a message.
 */
export function esploraTextGet(
  provider: PublicChainProviderId,
  network: LiquidNetwork,
  fetchFn: EsploraFetch = (url, init) => fetch(url, init),
): EsploraTextGet {
  return async (route, signal) => {
    const url = esploraUrl(provider, network, route);
    signal?.throwIfAborted();
    const response = await fetchFn(url, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'error',
      signal,
    }).catch(() => {
      signal?.throwIfAborted();
      throw failure('The public server could not be reached.', 'backend-unavailable');
    });
    signal?.throwIfAborted();
    if (!response.ok)
      throw failure(
        'The public server refused the request.',
        failureForStatus(response.status),
        response.status,
      );
    const text = await response.text().catch(() => {
      signal?.throwIfAborted();
      throw failure('The public server sent an unreadable reply.', 'invalid-response');
    });
    signal?.throwIfAborted();
    if (text.length > MAX_ESPLORA_RESPONSE_CHARS)
      throw failure('The public server sent an oversized reply.', 'invalid-response');
    return text;
  };
}

function invalid(): LiquidRpcError {
  return failure('The public server sent an invalid reply.', 'invalid-response');
}

function parseJson<T>(schema: z.ZodType<T>, text: string): T {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid();
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw invalid();
  return parsed.data;
}

function parseText<T>(schema: z.ZodType<T>, text: string): T {
  const parsed = schema.safeParse(text);
  if (!parsed.success) throw invalid();
  return parsed.data;
}

const HEX32 = /^[0-9a-f]{64}$/;

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export interface LiquidEsploraReaderOptions {
  provider: PublicChainProviderId;
  network: LiquidNetwork;
  get: EsploraTextGet;
}

/**
 * `PublicChainReader` for `liquid` and `liquidtestnet`. The genesis check runs once before the
 * first other request; until it passes nothing else is asked. A server that answers for
 * another chain fails every later call as well.
 */
export class LiquidEsploraReader implements PublicChainReader {
  readonly provider: PublicChainProviderId;
  readonly network: LiquidNetwork;
  private readonly get: EsploraTextGet;
  private verified?: Promise<void>;
  private wrongNetwork = false;
  /** Block time per height as seen in history pages, so a scan needs no block requests. */
  private readonly blockTimes = new Map<number, { hash: string; time: number } | null>();

  constructor(options: LiquidEsploraReaderOptions) {
    if (!isLiquidNetwork(options.network))
      throw new Error('The Liquid reader serves Liquid networks only.');
    this.provider = options.provider;
    this.network = options.network;
    this.get = options.get;
  }

  async verifyNetwork(signal?: AbortSignal): Promise<void> {
    if (this.wrongNetwork) throw this.wrongNetworkError();
    const genesis = parseText(
      esploraHashTextSchema,
      await this.get({ kind: 'block-hash-at-height', height: 0 }, signal),
    );
    if (genesis !== PUBLIC_CHAIN_GENESIS[this.network]) {
      this.wrongNetwork = true;
      throw this.wrongNetworkError();
    }
  }

  private wrongNetworkError(): LiquidRpcError {
    return failure('The public server serves a different network.', 'backend-unavailable');
  }

  /** Runs the genesis check once; a failed check (other than a wrong network) is retried. */
  private async ensureVerified(signal?: AbortSignal): Promise<void> {
    for (;;) {
      signal?.throwIfAborted();
      const pending = (this.verified ??= this.verifyNetwork(signal));
      try {
        await pending;
        return;
      } catch (error) {
        if (this.verified === pending && !this.wrongNetwork) this.verified = undefined;
        // Another caller's cancellation is not ours: try again with our own signal.
        if (isAbort(error) && !signal?.aborted && !this.wrongNetwork) continue;
        throw error;
      }
    }
  }

  private async request(route: EsploraRoute, signal?: AbortSignal): Promise<string> {
    await this.ensureVerified(signal);
    return this.get(route, signal);
  }

  async tipHeight(signal?: AbortSignal): Promise<number> {
    return parseText(esploraHeightTextSchema, await this.request({ kind: 'tip-height' }, signal));
  }

  /**
   * Every history entry of one script: the first page (mempool, then confirmed) and further
   * confirmed pages. Deduplicated by txid; more than `HOSTED_MAX_HISTORY_PER_SCRIPT` entries, or
   * a full mempool page (the server shows no more), fail with `history-limit`.
   */
  async scriptHashHistory(
    scriptHash: EsploraScriptHash,
    signal?: AbortSignal,
  ): Promise<EsploraHistoryEntry[]> {
    const entries = new Map<string, EsploraHistoryEntry>();
    const tooMany = () =>
      failure('This address has more history than the public server lists.', 'history-limit');
    let route: EsploraRoute = { kind: 'scripthash-txs', scriptHash };
    for (let page = 0; ; page++) {
      if (page > Math.ceil(HOSTED_MAX_HISTORY_PER_SCRIPT / ESPLORA_CONFIRMED_PAGE_SIZE) + 1)
        throw tooMany();
      const items: EsploraHistoryEntry[] = parseJson(
        esploraHistoryPageSchema,
        await this.request(route, signal),
      );
      const firstConfirmed = items.findIndex((entry) => entry.status.confirmed);
      const mempool = firstConfirmed < 0 ? items : items.slice(0, firstConfirmed);
      const confirmed = firstConfirmed < 0 ? [] : items.slice(firstConfirmed);
      if (
        confirmed.some((entry) => !entry.status.confirmed) ||
        confirmed.length > ESPLORA_CONFIRMED_PAGE_SIZE ||
        (page > 0 && mempool.length > 0)
      )
        throw invalid();
      if (mempool.length >= ESPLORA_MEMPOOL_PAGE_MAX) throw tooMany();
      let added = 0;
      for (const entry of items) {
        const previous = entries.get(entry.txid);
        if (previous?.status.confirmed) continue;
        if (!previous) added++;
        entries.set(entry.txid, entry);
        this.rememberBlockTime(entry.status);
      }
      if (entries.size > HOSTED_MAX_HISTORY_PER_SCRIPT) throw tooMany();
      if (confirmed.length < ESPLORA_CONFIRMED_PAGE_SIZE) break;
      // A full page that adds nothing would page forever.
      if (page > 0 && added === 0) throw invalid();
      route = {
        kind: 'scripthash-txs-chain',
        scriptHash,
        lastSeenTxid: confirmed[confirmed.length - 1].txid,
      };
    }
    return [...entries.values()];
  }

  private rememberBlockTime(status: EsploraTxStatus): void {
    if (!status.confirmed) return;
    const known = this.blockTimes.get(status.block_height);
    if (known === null) return;
    if (known && known.hash !== status.block_hash) {
      // Two different blocks at one height (a reorg between pages): ask the block instead.
      this.blockTimes.set(status.block_height, null);
      return;
    }
    if (status.block_time > 0)
      this.blockTimes.set(status.block_height, {
        hash: status.block_hash,
        time: status.block_time,
      });
  }

  /**
   * Time of the block at `height`: from a history page already read, otherwise from
   * `/block-height/:height` and `/block/:hash`. Optional metadata: any failure other than
   * cancellation gives `undefined`, as `fetchLiquidBlockTime` does.
   */
  async blockTimeAt(height: number, signal?: AbortSignal): Promise<number | undefined> {
    if (!Number.isInteger(height) || height <= 0) return undefined;
    const known = this.blockTimes.get(height);
    if (known) return known.time;
    try {
      const hash = parseText(
        esploraHashTextSchema,
        await this.request({ kind: 'block-hash-at-height', height }, signal),
      );
      const block = await this.block(hash, signal);
      if (block.id !== hash || block.height !== height || block.timestamp <= 0) return undefined;
      return block.timestamp;
    } catch (error) {
      signal?.throwIfAborted();
      if (isAbort(error)) throw error;
      return undefined;
    }
  }

  async scriptHashStats(
    scriptHash: EsploraScriptHash,
    signal?: AbortSignal,
  ): Promise<EsploraScriptHashStats> {
    // On Liquid the sums count explicit outputs only; use the counts, never the sums, as totals.
    return parseJson(
      esploraScriptHashStatsSchema,
      await this.request({ kind: 'scripthash', scriptHash }, signal),
    );
  }

  /**
   * Not offered on Liquid: Esplora lists confidential outputs there with commitments in place
   * of values, and a value read from the server would turn a hidden amount into a number.
   * Balances come from locally unblinded transactions.
   */
  async scriptHashUtxos(
    _scriptHash: EsploraScriptHash,
    _signal?: AbortSignal,
  ): Promise<EsploraUtxo[]> {
    throw failure(
      'Liquid outputs are read from transactions, not from the server.',
      'lookup-failed',
    );
  }

  /** Raw Elements serialization, lowercase hex. The caller decodes it and checks the txid. */
  async transactionHex(txid: string, signal?: AbortSignal): Promise<string> {
    return parseText(
      esploraTransactionHexSchema,
      (await this.request({ kind: 'tx-hex', txid }, signal)).toLowerCase(),
    );
  }

  async transactionStatus(txid: string, signal?: AbortSignal): Promise<EsploraTxStatus> {
    const status = parseJson(
      esploraTxStatusSchema,
      await this.request({ kind: 'tx-status', txid }, signal),
    );
    this.rememberBlockTime(status);
    return status;
  }

  /** Bitcoin networks only: Liquid transactions are read from hex. */
  async transaction(_txid: string, _signal?: AbortSignal): Promise<EsploraBitcoinTransaction> {
    throw failure('Liquid transactions are read from their raw form only.', 'lookup-failed');
  }

  async outspends(txid: string, signal?: AbortSignal): Promise<EsploraOutspend[]> {
    return parseJson(
      esploraOutspendsSchema,
      await this.request({ kind: 'tx-outspends', txid }, signal),
    );
  }

  async block(blockHash: string, signal?: AbortSignal): Promise<EsploraBlock> {
    const block = parseJson(
      esploraBlockSchema,
      await this.request({ kind: 'block', blockHash }, signal),
    );
    if (block.id !== blockHash) throw invalid();
    return block;
  }

  async blockStatus(blockHash: string, signal?: AbortSignal): Promise<EsploraBlockStatus> {
    return parseJson(
      esploraBlockStatusSchema,
      await this.request({ kind: 'block-status', blockHash }, signal),
    );
  }
}

/**
 * The three reads a Liquid wallet scan makes (`fetchLiquidHistory`, `fetchLiquidTransactionHex`,
 * `fetchLiquidBlockTime`), answered by a public Esplora reader. Same inputs and outputs as the
 * proxy versions: Electrum-order script hashes in, Electrum-shaped history out (confirmed by
 * height, then mempool at height 0), so routing can swap one for the other.
 */
export interface LiquidChainSource {
  history(electrumScriptHash: string, signal?: AbortSignal): Promise<HistoryEntry[]>;
  transactionHex(txid: string, signal?: AbortSignal): Promise<string>;
  blockTime(height: number, signal?: AbortSignal): Promise<number | undefined>;
}

export function liquidChainSource(reader: LiquidEsploraReader): LiquidChainSource {
  return {
    async history(electrumScriptHash, signal) {
      if (!HEX32.test(electrumScriptHash))
        throw failure(
          'Liquid requests accept only script hashes, transaction IDs and block heights.',
          'lookup-failed',
        );
      const entries = await reader.scriptHashHistory(
        esploraScriptHashFromElectrum(electrumScriptHash),
        signal,
      );
      const confirmed = entries
        .filter((entry) => entry.status.confirmed)
        .map((entry) => ({
          tx_hash: entry.txid,
          height: entry.status.confirmed ? entry.status.block_height : 0,
        }))
        .sort((a, b) => a.height - b.height);
      const mempool = entries
        .filter((entry) => !entry.status.confirmed)
        .map((entry) => ({ tx_hash: entry.txid, height: 0 }));
      return [...confirmed, ...mempool];
    },
    transactionHex: (txid, signal) => reader.transactionHex(txid, signal),
    blockTime: (height, signal) => reader.blockTimeAt(height, signal),
  };
}
