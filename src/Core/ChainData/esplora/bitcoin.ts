import { hexToBytes } from '@noble/hashes/utils.js';
import { Transaction as BitcoinTransaction } from 'bitcoinjs-lib';
import { z } from 'zod';
import { scriptToAddress, type Network } from '../../Bitcoin';
import type { ChainObservation, Transaction, TransactionStatus } from '../transaction';
import { parseTransaction, validateTransactionAddresses } from '../transactionValidation';
import { EsploraClient, PublicChainError, type EsploraClientOptions } from './client';
import type { PublicChainProviderId } from './consent';
import {
  ESPLORA_CONFIRMED_PAGE_SIZE,
  ESPLORA_MEMPOOL_PAGE_MAX,
  esploraBitcoinTransactionSchema,
  esploraBlockSchema,
  esploraBlockStatusSchema,
  esploraHashTextSchema,
  esploraHeightTextSchema,
  esploraHistoryPageSchema,
  esploraOutspendsSchema,
  esploraScriptHashStatsSchema,
  esploraTransactionHexSchema,
  esploraTxStatusSchema,
  esploraUtxosSchema,
  HOSTED_MAX_HISTORY_PER_SCRIPT,
  PUBLIC_CHAIN_GENESIS,
  type EsploraBitcoinTransaction,
  type EsploraBlock,
  type EsploraBlockStatus,
  type EsploraHistoryEntry,
  type EsploraOutput,
  type EsploraOutspend,
  type EsploraScriptHash,
  type EsploraScriptHashStats,
  type EsploraTxStatus,
  type EsploraUtxo,
  type PublicChainReader,
} from './contract';

/**
 * Bitcoin (mainnet, testnet4) reader for a public Esplora server. Nothing is trusted before the
 * server's genesis block matched; transaction bytes are hashed locally and must give the
 * requested txid; of the transaction JSON only `prevout` and `status` are used.
 */

const HEX32 = /^[0-9a-f]{64}$/;

function txidOf(value: string): string {
  if (!HEX32.test(value)) throw new Error('Invalid transaction ID.');
  return value;
}

function sameStatus(left: EsploraTxStatus, right: EsploraTxStatus): boolean {
  if (!left.confirmed || !right.confirmed) return left.confirmed === right.confirmed;
  return left.block_hash === right.block_hash && left.block_height === right.block_height;
}

const confirmedHeight = (entry: EsploraHistoryEntry) =>
  entry.status.confirmed ? entry.status.block_height : undefined;

export class EsploraBitcoinReader implements PublicChainReader {
  readonly client: EsploraClient;
  private verified?: Promise<void>;

  constructor(
    readonly provider: PublicChainProviderId,
    readonly network: Network,
    options: EsploraClientOptions & { client?: EsploraClient } = {},
  ) {
    if (network !== 'mainnet' && network !== 'testnet4')
      throw new Error('Unsupported Bitcoin network.');
    this.client = options.client ?? new EsploraClient(provider, network, options);
    if (this.client.provider !== provider || this.client.network !== network)
      throw new Error('Esplora client does not match the reader.');
  }

  /** Genesis check, cached once it passed; a failure is retried on the next call. */
  verifyNetwork(signal?: AbortSignal): Promise<void> {
    if (!this.verified) {
      const attempt = this.client
        .getText({ kind: 'block-hash-at-height', height: 0 }, esploraHashTextSchema, signal)
        .then((hash) => {
          if (hash !== PUBLIC_CHAIN_GENESIS[this.network])
            throw new PublicChainError('conflicting-evidence');
        });
      this.verified = attempt;
      attempt.catch(() => {
        if (this.verified === attempt) this.verified = undefined;
      });
    }
    return this.verified;
  }

  async tipHeight(signal?: AbortSignal): Promise<number> {
    await this.verifyNetwork(signal);
    return this.client.getText({ kind: 'tip-height' }, esploraHeightTextSchema, signal);
  }

  /**
   * Full history: the first page (up to 50 mempool entries, then 25 confirmed), then confirmed
   * pages after the last confirmed txid until a short page. Mempool entries come first, then
   * confirmed ones newest first, each txid once. A page boundary may fall inside a block, so a
   * repeated txid with the same placement is dropped; a contradicting placement, a page that
   * goes back up the chain, or a page that adds nothing fails instead of looping.
   */
  async scriptHashHistory(
    scriptHash: EsploraScriptHash,
    signal?: AbortSignal,
  ): Promise<EsploraHistoryEntry[]> {
    await this.verifyNetwork(signal);
    const mempool = new Map<string, EsploraHistoryEntry>();
    const confirmed = new Map<string, EsploraHistoryEntry>();
    let lowest = Infinity;
    const add = (entry: EsploraHistoryEntry) => {
      const height = confirmedHeight(entry);
      if (height === undefined) {
        const known = confirmed.get(entry.txid);
        if (known) return; // Seen confirmed already; a mempool claim adds nothing.
        mempool.set(entry.txid, entry);
        return;
      }
      const known = confirmed.get(entry.txid);
      if (known) {
        if (!sameStatus(known.status, entry.status))
          throw new PublicChainError('conflicting-evidence');
        return;
      }
      if (height > lowest) throw new PublicChainError('conflicting-evidence');
      lowest = height;
      mempool.delete(entry.txid);
      confirmed.set(entry.txid, entry);
      if (mempool.size + confirmed.size > HOSTED_MAX_HISTORY_PER_SCRIPT)
        throw new PublicChainError('history-limit');
    };

    const first = await this.client.getJson(
      { kind: 'scripthash-txs', scriptHash },
      esploraHistoryPageSchema,
      signal,
    );
    const firstMempool = first.filter((entry) => !entry.status.confirmed);
    const firstConfirmed = first.filter((entry) => entry.status.confirmed);
    // Mempool entries precede confirmed ones on this page.
    if (!first.every((entry, index) => entry.status.confirmed === index >= firstMempool.length))
      throw new PublicChainError('invalid-response');
    if (firstConfirmed.length > ESPLORA_CONFIRMED_PAGE_SIZE)
      throw new PublicChainError('invalid-response');
    // A full mempool part means the server may have cut it; the history would be incomplete.
    if (firstMempool.length >= ESPLORA_MEMPOOL_PAGE_MAX)
      throw new PublicChainError('history-limit');
    for (const entry of first) add(entry);

    let page = firstConfirmed;
    while (page.length === ESPLORA_CONFIRMED_PAGE_SIZE) {
      const lastSeenTxid = page[page.length - 1].txid;
      const before = confirmed.size;
      page = await this.client.getJson(
        { kind: 'scripthash-txs-chain', scriptHash, lastSeenTxid },
        esploraHistoryPageSchema,
        signal,
      );
      if (
        page.length > ESPLORA_CONFIRMED_PAGE_SIZE ||
        page.some((entry) => !entry.status.confirmed)
      )
        throw new PublicChainError('invalid-response');
      for (const entry of page) add(entry);
      if (page.length && confirmed.size === before) throw new PublicChainError('invalid-response');
    }
    return [...mempool.values(), ...confirmed.values()];
  }

  async scriptHashStats(
    scriptHash: EsploraScriptHash,
    signal?: AbortSignal,
  ): Promise<EsploraScriptHashStats> {
    await this.verifyNetwork(signal);
    return this.client.getJson(
      { kind: 'scripthash', scriptHash },
      esploraScriptHashStatsSchema,
      signal,
    );
  }

  async scriptHashUtxos(
    scriptHash: EsploraScriptHash,
    signal?: AbortSignal,
  ): Promise<EsploraUtxo[]> {
    await this.verifyNetwork(signal);
    return this.client.getJson({ kind: 'scripthash-utxo', scriptHash }, esploraUtxosSchema, signal);
  }

  /** Raw bytes whose locally computed txid equals `txid`; anything else is rejected. */
  async transactionHex(txid: string, signal?: AbortSignal): Promise<string> {
    const id = txidOf(txid);
    await this.verifyNetwork(signal);
    const hex = await this.client.getText(
      { kind: 'tx-hex', txid: id },
      esploraTransactionHexSchema,
      signal,
    );
    decodeVerified(hex, id);
    return hex;
  }

  async transactionStatus(txid: string, signal?: AbortSignal): Promise<EsploraTxStatus> {
    const id = txidOf(txid);
    await this.verifyNetwork(signal);
    return this.client.getJson({ kind: 'tx-status', txid: id }, esploraTxStatusSchema, signal);
  }

  /** Esplora's transaction JSON, checked to answer for `txid`. Not proof of content alone. */
  async transaction(txid: string, signal?: AbortSignal): Promise<EsploraBitcoinTransaction> {
    const id = txidOf(txid);
    await this.verifyNetwork(signal);
    const tx = await this.client.getJson(
      { kind: 'tx', txid: id },
      esploraBitcoinTransactionSchema,
      signal,
    );
    if (tx.txid !== id) throw new PublicChainError('conflicting-evidence');
    return tx;
  }

  /**
   * The app's transaction model for `txid`: inputs and outputs from locally hashed bytes,
   * previous outputs and placement from the JSON after its outpoints matched the bytes, values
   * in BTC, observation `esplora` with this provider. Foreign prevout values stay unverified.
   */
  async verifiedTransaction(txid: string, signal?: AbortSignal): Promise<Transaction> {
    const id = txidOf(txid);
    const [hex, json] = await Promise.all([
      this.transactionHex(id, signal),
      this.transaction(id, signal),
    ]);
    return bitcoinTransactionFromEsplora(hex, json, this.network, {
      source: 'esplora',
      provider: this.provider,
      observedAt: new Date().toISOString(),
    });
  }

  async outspends(txid: string, signal?: AbortSignal): Promise<EsploraOutspend[]> {
    const id = txidOf(txid);
    await this.verifyNetwork(signal);
    return this.client.getJson({ kind: 'tx-outspends', txid: id }, esploraOutspendsSchema, signal);
  }

  async block(blockHash: string, signal?: AbortSignal): Promise<EsploraBlock> {
    const hash = txidOf(blockHash);
    await this.verifyNetwork(signal);
    const block = await this.client.getJson(
      { kind: 'block', blockHash: hash },
      esploraBlockSchema,
      signal,
    );
    if (block.id !== hash) throw new PublicChainError('conflicting-evidence');
    return block;
  }

  /** Header timestamp of a block, from `GET /block/:hash` after the id matched. */
  async blockTime(blockHash: string, signal?: AbortSignal): Promise<number> {
    return (await this.block(blockHash, signal)).timestamp;
  }

  async blockStatus(blockHash: string, signal?: AbortSignal): Promise<EsploraBlockStatus> {
    const hash = txidOf(blockHash);
    await this.verifyNetwork(signal);
    return this.client.getJson(
      { kind: 'block-status', blockHash: hash },
      esploraBlockStatusSchema,
      signal,
    );
  }
}

/** Decode bytes and require the locally computed txid to equal `txid`. */
export function decodeVerified(hex: string, txid: string): BitcoinTransaction {
  let tx: BitcoinTransaction;
  try {
    tx = BitcoinTransaction.fromHex(hex);
  } catch {
    throw new PublicChainError('invalid-response');
  }
  if (tx.getId() !== txid) throw new PublicChainError('conflicting-evidence');
  return tx;
}

const btc = (sats: number | bigint) => Number(sats) / 1e8;

function outputDetails(
  script: Uint8Array,
  scriptHex: string,
  value: number | bigint,
  network: Network,
) {
  const address = scriptToAddress(script, network);
  return { value: btc(value), scriptPubKey: { hex: scriptHex, ...(address && { address }) } };
}

function prevoutDetails(prevout: EsploraOutput, network: Network) {
  return outputDetails(
    hexToBytes(prevout.scriptpubkey),
    prevout.scriptpubkey,
    prevout.value,
    network,
  );
}

function statusFromEsplora(
  status: EsploraTxStatus,
  observation: ChainObservation,
): TransactionStatus {
  return status.confirmed
    ? {
        kind: 'confirmed',
        blockHeight: status.block_height,
        blockhash: status.block_hash,
        blocktime: status.block_time,
        observation,
      }
    : { kind: 'mempool', confirmations: 0, observation };
}

const bytesToHexString = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * Build the app's transaction from verified bytes plus Esplora JSON. The JSON must describe the
 * same transaction: same txid, same input outpoints in order, same output count, same output
 * scripts and values. Only `prevout` and `status` are taken from it.
 */
export function bitcoinTransactionFromEsplora(
  hex: string,
  json: EsploraBitcoinTransaction,
  network: Network,
  observation: ChainObservation,
): Transaction {
  const tx = decodeVerified(hex, json.txid);
  const coinbase = tx.isCoinbase();
  if (
    json.vin.length !== tx.ins.length ||
    json.vout.length !== tx.outs.length ||
    tx.ins.some((input, index) => {
      const claimed = json.vin[index];
      return (
        claimed.is_coinbase !== coinbase ||
        (!coinbase &&
          (claimed.txid !== bytesToHexString(Uint8Array.from(input.hash).reverse()) ||
            claimed.vout !== input.index))
      );
    }) ||
    tx.outs.some((output, index) => {
      const claimed = json.vout[index];
      return (
        claimed.scriptpubkey !== bytesToHexString(output.script) ||
        BigInt(claimed.value) !== BigInt(output.value)
      );
    })
  )
    throw new PublicChainError('conflicting-evidence');

  const candidate: Transaction = {
    txid: json.txid,
    vin: tx.ins.map((input, index) =>
      coinbase
        ? { coinbase: bytesToHexString(input.script), sequence: input.sequence }
        : {
            txid: json.vin[index].txid,
            vout: input.index,
            sequence: input.sequence,
            ...(json.vin[index].prevout && {
              prevout: prevoutDetails(json.vin[index].prevout!, network),
            }),
          },
    ),
    vout: tx.outs.map((output, n) => ({
      n,
      ...outputDetails(output.script, bytesToHexString(output.script), output.value, network),
    })),
    status: statusFromEsplora(json.status, observation),
    size: tx.byteLength(),
    vsize: tx.virtualSize(),
  };
  let parsed: Transaction;
  try {
    parsed = parseTransaction(candidate);
    validateTransactionAddresses(parsed, network);
  } catch (error) {
    if (error instanceof z.ZodError) throw new PublicChainError('invalid-response');
    throw new PublicChainError('conflicting-evidence');
  }
  return parsed;
}
