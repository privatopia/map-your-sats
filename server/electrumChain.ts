import { parseTransaction } from '../src/Core/ChainData/transactionValidation';
import { address, networks, Transaction } from 'bitcoinjs-lib';
import { createHash } from 'node:crypto';
import type { NetworkConfig } from './config';
import type { ElectrumClient } from './electrum';
import { SafeError, transportFailure } from './errors';
import { Limiter } from './limit';
import { boundedText } from './prices';
import { validateSpenderResult } from './rpc-schema';

const GENESIS = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';
const hash = /^[0-9a-f]{64}$/;
const GENESIS_ROUTE = 'api/block-height/0';
/** How long a matching mempool genesis identifies the instance. Never applied to lookups. */
const IDENTITY_TTL_MS = 60_000;
/** Distinct funding transactions in one spender request. */
const MAX_SPENDER_TRANSACTIONS = 50;
/** Candidate transactions one spender request may download from Electrum. */
const MAX_SPENDER_CANDIDATES = 100;
const SPENDER_CONCURRENCY = 4;
const uint31 = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 0x7fffffff;
const uint32 = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 0xffffffff;

/** Mainnet observations via a verified Electrum socket and an explicitly configured mempool instance. */
export class ElectrumChainSource {
  private readonly requests: Limiter;
  private readonly lifetime = new AbortController();
  private readonly base: string;
  /** Identification only: when the mempool genesis last matched mainnet. */
  private mempoolVerifiedUntil = 0;
  constructor(
    private readonly config: NetworkConfig,
    private readonly electrum: Pick<ElectrumClient, 'call'>,
  ) {
    if (
      config.network !== 'mainnet' ||
      !config.electrumTls ||
      !config.mempoolUrl?.startsWith('https://')
    )
      throw new SafeError('Mainnet TLS Electrum and HTTPS mempool are required');
    this.base = config.mempoolUrl;
    this.requests = new Limiter(
      config.electrumConcurrency,
      config.electrumPending,
      config.queueTimeoutMs,
    );
  }
  close() {
    this.lifetime.abort();
  }
  /** Every chain lookup on the mempool instance first requires its verified mainnet identity. */
  private async get(route: string, signal: AbortSignal, maxBytes = 16_384): Promise<string> {
    if (route !== GENESIS_ROUTE) await this.checkMempoolGenesis(signal);
    return this.fetchText(route, signal, maxBytes);
  }
  private async fetchText(route: string, signal: AbortSignal, maxBytes: number): Promise<string> {
    const timeout = AbortSignal.timeout(this.config.requestTimeoutMs);
    const combined = AbortSignal.any([signal, timeout, this.lifetime.signal]);
    try {
      const response = await fetch(new URL(route, this.base), {
        redirect: 'error',
        signal: combined,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new SafeError('Mempool chain lookup failed', response.status === 429 ? 429 : 502);
      }
      return await boundedText(
        response,
        Math.min(this.config.maxResponseBytes, maxBytes),
        'Mempool response exceeds the size limit',
      );
    } catch (error) {
      if (error instanceof SafeError) throw error;
      if (combined.aborted)
        throw new SafeError(
          'Mempool request timed out or was cancelled',
          504,
          timeout.aborted && !signal.aborted ? 'upstream_timeout' : undefined,
        );
      throw transportFailure('Mempool', error) ?? new SafeError('Mempool chain lookup failed');
    }
  }
  private async json(
    route: string,
    signal: AbortSignal,
    maxBytes = 16_384,
  ): Promise<Record<string, unknown>> {
    const text = await this.get(route, signal, maxBytes);
    try {
      const value: unknown = JSON.parse(text);
      if (value && typeof value === 'object' && !Array.isArray(value))
        return value as Record<string, unknown>;
    } catch {
      /* Only a sanitized shape error leaves this boundary. */
    }
    throw new SafeError('Invalid mempool chain response');
  }
  private async addressHistory(endpoint: string, signal: AbortSignal) {
    const route = 'api/address/' + encodeURIComponent(endpoint);
    const stats = await this.json(route, signal);
    const count = (value: unknown) =>
      typeof value === 'object' && value !== null && 'tx_count' in value && uint31(value.tx_count)
        ? Number(value.tx_count)
        : undefined;
    const mined = count(stats.chain_stats);
    const pending = count(stats.mempool_stats);
    if (mined === undefined || pending === undefined)
      throw new SafeError('Invalid mempool address history');
    if (mined + pending > Math.min(100, this.config.maxHistory) || pending > 50)
      throw new SafeError('Address history exceeds lookup limit', 413, 'address_history_limit');
    const result = new Map<string, number>();
    let confirmed = 0;
    let cursor = '';
    while (result.size < mined + pending) {
      const page = await this.get(
        route + '/txs' + (cursor ? '/chain/' + cursor : ''),
        signal,
        this.config.maxResponseBytes,
      );
      let rows: unknown;
      try {
        rows = JSON.parse(page);
      } catch {
        throw new SafeError('Invalid mempool address history');
      }
      if (!Array.isArray(rows) || !rows.length || rows.length > (cursor ? 25 : 75))
        throw new SafeError('Incomplete mempool address history');
      for (const row of rows) {
        if (
          !row ||
          typeof row.txid !== 'string' ||
          !hash.test(row.txid) ||
          result.has(row.txid) ||
          typeof row.status?.confirmed !== 'boolean' ||
          (row.status.confirmed && !uint31(row.status.block_height))
        )
          throw new SafeError('Invalid mempool address history');
        if (row.status.confirmed) {
          cursor = row.txid;
          confirmed++;
        }
        result.set(row.txid, row.status.confirmed ? row.status.block_height : 0);
      }
      if (
        confirmed > mined ||
        result.size - confirmed !== pending ||
        (!cursor && confirmed < mined)
      )
        throw new SafeError('Mempool address history changed during lookup');
    }
    return [...result].map(([tx_hash, height]) => ({ tx_hash, height }));
  }
  private async electrumRead(method: string, params: unknown[], signal: AbortSignal) {
    try {
      return await this.electrum.call(method, params, GENESIS, signal);
    } catch (error) {
      if (error instanceof SafeError) throw error;
      throw new SafeError('Electrum request failed');
    }
  }
  /**
   * Holds a matching genesis for a short period, like the Core genesis hash, so one
   * slow identity probe does not gate every read. Electrum needs no separate probe:
   * ElectrumClient checks its connection's genesis before each call.
   */
  private async checkMempoolGenesis(signal: AbortSignal) {
    if (Date.now() < this.mempoolVerifiedUntil) return;
    const genesis = (await this.fetchText(GENESIS_ROUTE, signal, 16_384)).trim();
    if (genesis !== GENESIS) {
      this.mempoolVerifiedUntil = 0;
      throw new SafeError('Mempool network does not match mainnet', 503);
    }
    this.mempoolVerifiedUntil = Date.now() + IDENTITY_TTL_MS;
  }
  private async tip(signal: AbortSignal) {
    const text = (await this.get('api/blocks/tip/height', signal)).trim();
    const tip = Number(text);
    if (!/^\d{1,10}$/.test(text) || !uint31(tip))
      throw new SafeError('Invalid mempool chain height');
    return tip;
  }
  verifyMempoolNetwork(signal: AbortSignal) {
    return this.requests.run(() => this.checkMempoolGenesis(signal), signal);
  }
  private async electrumTip(signal: AbortSignal) {
    const header = await this.electrumRead('blockchain.headers.subscribe', [], signal);
    if (!header || typeof header !== 'object' || !('height' in header) || !uint31(header.height))
      throw new SafeError('Invalid Electrum chain height');
    return header.height;
  }
  status(signal: AbortSignal) {
    return this.requests.run(() => this.electrumTip(signal), signal);
  }
  rpc(target: 'core' | 'electrum', method: string, params: unknown[], signal: AbortSignal) {
    if (target === 'core' && method === 'gettxspendingprevout')
      return this.requests.run(() => this.spenders(params, signal), signal);
    if (
      target === 'core' &&
      !(method === 'getblockchaininfo' || (method === 'getblockheader' && params[1] !== false))
    )
      throw new SafeError('Bitcoin Core RPC is unavailable in Electrum mode', 503);
    return this.requests.run(async () => {
      if (target === 'electrum' && method !== 'blockchain.transaction.get') {
        // ElectrumClient verifies the mainnet genesis on the current TLS socket before each call.
        if (method === 'blockchain.scripthash.get_history' && params.length === 2) {
          try {
            return await this.electrumRead(method, [params[0]], signal);
          } catch (error) {
            if (!recoverableRead(error, signal)) throw error;
            return this.addressHistory(String(params[1]), signal);
          }
        }
        return this.electrumRead(method, params, signal);
      }
      if (target === 'core' && method === 'getblockchaininfo')
        return { chain: 'main', blocks: await this.electrumTip(signal) };
      if (target === 'core') {
        const id = String(params[0]).toLowerCase();
        if (!hash.test(id)) throw new SafeError('Invalid block hash', 400);
        const block = await this.block(id, signal);
        const active = await this.canonicalHash(block.height, signal);
        return {
          hash: id,
          height: block.height,
          confirmations: active === id ? await this.confirmations(block.height, signal) : -1,
        };
      }
      const id = String(params[0]).toLowerCase();
      if (!hash.test(id)) throw new SafeError('Invalid transaction ID', 400);
      // A verbose lookup needs mempool placement: check its identity before any upstream read.
      if (params[1]) await this.checkMempoolGenesis(signal);
      const raw = await this.electrumRead(method, [id, false], signal).catch((error: unknown) => {
        // Recover a rejected or unreachable Electrum read from the verified mempool
        // instance. Verify the bytes against the requested ID below.
        if (!recoverableRead(error, signal)) throw error;
        return this.get('api/tx/' + id + '/hex', signal, 8_000_000);
      });
      const decoded = decodeRaw(raw, id, this.config.maxResponseBytes);
      if (!params[1]) return raw;
      const status = await this.json('api/tx/' + id + '/status', signal).catch(
        async (error: unknown) => {
          if (!recoverableRead(error, signal)) throw error;
          const body = await this.json('api/tx/' + id, signal, this.config.maxResponseBytes);
          if (
            body.txid !== id ||
            !body.status ||
            typeof body.status !== 'object' ||
            Array.isArray(body.status)
          )
            throw new SafeError('Invalid mempool transaction placement');
          return body.status as Record<string, unknown>;
        },
      );
      if (
        status.confirmed === false &&
        status.block_hash === undefined &&
        status.block_height === undefined &&
        status.block_time === undefined
      )
        return { ...decoded, confirmed: false, confirmations: 0 };
      if (
        status.confirmed !== true ||
        !uint31(status.block_height) ||
        !uint32(status.block_time) ||
        typeof status.block_hash !== 'string' ||
        !hash.test(status.block_hash)
      )
        throw new SafeError('Invalid mempool transaction placement');
      let height = status.block_height;
      let timestamp = status.block_time;
      if ((await this.canonicalHash(height, signal)) !== status.block_hash) {
        // Some instances disagree about a transaction's height across endpoints.
        // Require the verified transaction ID in the named block and recheck its actual height.
        const block = await this.block(status.block_hash, signal);
        if (block.height === height)
          throw new SafeError('Mempool transaction block is no longer active');
        const body = await this.get(
          'api/block/' + status.block_hash + '/txids',
          signal,
          this.config.maxResponseBytes,
        );
        let ids: unknown;
        try {
          ids = JSON.parse(body);
        } catch {
          throw new SafeError('Invalid mempool block transaction list');
        }
        if (
          !Array.isArray(ids) ||
          !ids.includes(id) ||
          (await this.canonicalHash(block.height, signal)) !== status.block_hash
        )
          throw new SafeError('Mempool could not confirm transaction placement');
        height = block.height;
        timestamp = block.timestamp;
      }
      return {
        ...decoded,
        confirmed: true,
        blockhash: status.block_hash,
        blockheight: height,
        blocktime: timestamp,
        confirmations: await this.confirmations(height, signal),
      };
    }, signal);
  }
  /**
   * The Core `gettxspendingprevout` reply shape for this source. Each funding transaction
   * is answered by the verified mempool instance's outspends, or, when that is unavailable,
   * by a bounded Electrum search of the output script's history. Nothing is retained.
   */
  private async spenders(params: unknown[], signal: AbortSignal) {
    const outputs = [
      ...new Map(
        (params[0] as { txid: string; vout: number }[]).map(({ txid, vout }) => [
          `${txid.toLowerCase()}:${vout}`,
          { txid: txid.toLowerCase(), vout },
        ]),
      ).values(),
    ];
    const funding = new Map<string, number[]>();
    for (const { txid, vout } of outputs) funding.set(txid, [...(funding.get(txid) ?? []), vout]);
    if (funding.size > MAX_SPENDER_TRANSACTIONS)
      throw spenderLimit('Spender lookup covers too many transactions');
    let mempool = true;
    try {
      await this.checkMempoolGenesis(signal);
    } catch (error) {
      if (signal.aborted) throw error;
      mempool = false; // Electrum alone can still answer.
    }
    const search: SpenderSearch = {
      budget: MAX_SPENDER_CANDIDATES,
      transactions: new Map(),
      headers: new Map(),
    };
    const rows: SpenderRow[] = [];
    const queue = [...funding];
    await Promise.all(
      Array.from({ length: Math.min(SPENDER_CONCURRENCY, queue.length) }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const [txid, vouts] = next;
          let found: SpenderRow[] | undefined;
          if (mempool)
            found = await this.mempoolSpenders(txid, vouts, signal).catch((error: unknown) => {
              if (signal.aborted) throw error;
              return undefined;
            });
          rows.push(...(found ?? (await this.electrumSpenders(txid, vouts, signal, search))));
        }
      }),
    );
    // Answer in request order, as Core does.
    const position = new Map(outputs.map(({ txid, vout }, n) => [`${txid}:${vout}`, n]));
    rows.sort(
      (a, b) => position.get(`${a.txid}:${a.vout}`)! - position.get(`${b.txid}:${b.vout}`)!,
    );
    return validateSpenderResult(rows, outputs);
  }
  private async mempoolSpenders(txid: string, vouts: number[], signal: AbortSignal) {
    const body = await this.get(
      'api/tx/' + txid + '/outspends',
      signal,
      this.config.maxResponseBytes,
    );
    let spends: unknown;
    try {
      spends = JSON.parse(body);
    } catch {
      throw new SafeError('Invalid mempool outspends');
    }
    // One entry per output: a shorter list is unknown coverage, never unspent.
    if (!Array.isArray(spends) || spends.length > 100_000 || vouts.some((n) => n >= spends.length))
      throw new SafeError('Invalid mempool outspends');
    return vouts.map((vout): SpenderRow => {
      const spend: unknown = spends[vout];
      if (!spend || typeof spend !== 'object') throw new SafeError('Invalid mempool outspends');
      const { spent, txid: spender, vin, status } = spend as Record<string, unknown>;
      if (spent === false && spender === undefined) return { txid, vout };
      const placement = status as Record<string, unknown> | undefined;
      if (
        spent !== true ||
        typeof spender !== 'string' ||
        !hash.test(spender) ||
        spender === txid ||
        !uint31(vin) ||
        !placement ||
        typeof placement !== 'object' ||
        typeof placement.confirmed !== 'boolean' ||
        (placement.confirmed &&
          (typeof placement.block_hash !== 'string' || !hash.test(placement.block_hash)))
      )
        throw new SafeError('Invalid mempool outspends');
      return {
        txid,
        vout,
        spendingtxid: spender,
        ...(placement.confirmed && { blockhash: placement.block_hash as string }),
      };
    });
  }
  /**
   * Finds spenders among the script's later history. `listunspent` bounds the work:
   * a listed output cannot have a confirmed spender, so only mempool candidates are
   * read for it. An output neither listed nor found is an error, never unspent.
   */
  private async electrumSpenders(
    txid: string,
    vouts: number[],
    signal: AbortSignal,
    search: SpenderSearch,
  ): Promise<SpenderRow[]> {
    const funding = await this.electrumTransaction(txid, signal, search);
    const scripts = new Map<string, number[]>();
    for (const vout of vouts) {
      if (vout >= funding.outs.length) throw new SafeError('Transaction has no such output', 400);
      const scripthash = Buffer.from(
        createHash('sha256').update(funding.outs[vout].script).digest(),
      )
        .reverse()
        .toString('hex');
      scripts.set(scripthash, [...(scripts.get(scripthash) ?? []), vout]);
    }
    const rows: SpenderRow[] = [];
    for (const [scripthash, outputs] of scripts) {
      const history = electrumHistory(
        await this.electrumRead('blockchain.scripthash.get_history', [scripthash], signal),
      );
      const unspent = electrumUnspent(
        await this.electrumRead('blockchain.scripthash.listunspent', [scripthash], signal),
      );
      const own = history.find((entry) => entry.tx_hash === txid);
      if (!own) throw new SafeError('Electrum history changed during spender lookup');
      // Mempool heights are 0 or -1 and sort after every confirmed height.
      const order = (height: number) => (height > 0 ? height : Number.MAX_SAFE_INTEGER);
      const candidates = history
        .filter(
          (entry) =>
            entry.tx_hash !== txid &&
            (own.height > 0 ? entry.height <= 0 || entry.height >= own.height : entry.height <= 0),
        )
        .sort((a, b) => order(a.height) - order(b.height));
      const listed = new Set(outputs.filter((vout) => unspent.has(`${txid}:${vout}`)));
      const found = new Map<number, { spendingtxid: string; height: number }>();
      const pending = () => outputs.filter((vout) => !found.has(vout));
      // Proving a listed output unspent needs every mempool candidate. Transactions this
      // request already downloaded, for another script or output, cost nothing more.
      if (
        listed.size &&
        candidates.filter((entry) => entry.height <= 0 && !search.transactions.has(entry.tx_hash))
          .length > search.budget
      )
        throw spenderLimit('Spender search exceeds lookup limit');
      for (const candidate of candidates) {
        const open = pending();
        if (!open.length) break;
        // Only unlisted outputs can have a confirmed spender.
        if (candidate.height > 0 && open.every((vout) => listed.has(vout))) continue;
        const tx = await this.electrumTransaction(candidate.tx_hash, signal, search, true);
        for (const input of tx.ins) {
          if (Buffer.from(input.hash).reverse().toString('hex') !== txid) continue;
          if (!outputs.includes(input.index) || found.has(input.index)) continue;
          found.set(input.index, { spendingtxid: candidate.tx_hash, height: candidate.height });
        }
      }
      for (const vout of outputs) {
        const spender = found.get(vout);
        if (!spender) {
          if (!listed.has(vout))
            throw new SafeError('Electrum could not locate the spending transaction');
          rows.push({ txid, vout });
          continue;
        }
        rows.push({
          txid,
          vout,
          spendingtxid: spender.spendingtxid,
          ...(spender.height > 0 && {
            blockhash: await this.electrumBlockHash(spender.height, signal, search),
          }),
        });
      }
    }
    return rows;
  }
  private async electrumTransaction(
    id: string,
    signal: AbortSignal,
    search: SpenderSearch,
    candidate = false,
  ) {
    const known = search.transactions.get(id);
    if (known) return known;
    if (candidate && search.budget-- <= 0)
      throw spenderLimit('Spender search exceeds lookup limit');
    const request = this.electrumRead('blockchain.transaction.get', [id, false], signal).then(
      (raw) => rawTransaction(raw, id, this.config.maxResponseBytes),
    );
    search.transactions.set(id, request);
    return request;
  }
  private electrumBlockHash(height: number, signal: AbortSignal, search: SpenderSearch) {
    let request = search.headers.get(height);
    if (!request) {
      request = this.electrumRead('blockchain.block.header', [height], signal).then((header) => {
        if (typeof header !== 'string' || !/^[0-9a-f]{160}$/i.test(header))
          throw new SafeError('Invalid Electrum block header');
        const once = createHash('sha256').update(Buffer.from(header, 'hex')).digest();
        return Buffer.from(createHash('sha256').update(once).digest()).reverse().toString('hex');
      });
      search.headers.set(height, request);
    }
    return request;
  }
  private async block(id: string, signal: AbortSignal) {
    const block = await this.json('api/block/' + id, signal);
    if (block.id !== id || !uint31(block.height) || !uint32(block.timestamp))
      throw new SafeError('Invalid mempool block metadata');
    return { height: block.height, timestamp: block.timestamp };
  }
  private async canonicalHash(height: number, signal: AbortSignal) {
    const result = (await this.get('api/block-height/' + height, signal)).trim();
    if (!hash.test(result)) throw new SafeError('Invalid mempool block hash at this height');
    return result;
  }
  private async confirmations(height: number, signal: AbortSignal) {
    const tip = await this.tip(signal);
    if (height > tip) throw new SafeError('Mempool chain height disagrees with block placement');
    return tip - height + 1;
  }
}

interface SpenderRow {
  txid: string;
  vout: number;
  spendingtxid?: string;
  blockhash?: string;
}
/** Request-scoped deduplication and download budget; discarded with the reply. */
interface SpenderSearch {
  budget: number;
  transactions: Map<string, Promise<Transaction>>;
  headers: Map<number, Promise<string>>;
}
function spenderLimit(message: string) {
  return new SafeError(message, 413, 'spender_search_limit');
}
function electrumHistory(value: unknown) {
  if (
    !Array.isArray(value) ||
    value.some(
      (entry) =>
        !entry ||
        typeof entry.tx_hash !== 'string' ||
        !hash.test(entry.tx_hash) ||
        !Number.isInteger(entry.height) ||
        entry.height < -1 ||
        entry.height > 0x7fffffff,
    )
  )
    throw new SafeError('Invalid Electrum address history');
  return value as { tx_hash: string; height: number }[];
}
function electrumUnspent(value: unknown) {
  if (
    !Array.isArray(value) ||
    value.length > 100_000 ||
    value.some(
      (entry) =>
        !entry ||
        typeof entry.tx_hash !== 'string' ||
        !hash.test(entry.tx_hash) ||
        !uint32(entry.tx_pos),
    )
  )
    throw new SafeError('Invalid Electrum unspent outputs');
  return new Set(
    value.map((entry: { tx_hash: string; tx_pos: number }) => `${entry.tx_hash}:${entry.tx_pos}`),
  );
}

function recoverableRead(error: unknown, signal: AbortSignal) {
  return (
    !signal.aborted && error instanceof SafeError && (error.status === 502 || error.status === 504)
  );
}

/** Transaction bytes verified against the requested ID. */
function rawTransaction(raw: unknown, id: string, maxBytes: number) {
  if (
    typeof raw !== 'string' ||
    !raw.length ||
    raw.length > Math.min(8_000_000, maxBytes) ||
    raw.length % 2 ||
    !/^[\da-f]+$/i.test(raw)
  )
    throw new SafeError('Invalid Electrum transaction bytes');
  let tx: Transaction;
  try {
    tx = Transaction.fromHex(raw);
  } catch {
    throw new SafeError('Invalid Electrum transaction bytes');
  }
  if (tx.getId() !== id) throw new SafeError('Electrum returned a different transaction');
  return tx;
}

function decodeRaw(raw: unknown, id: string, maxBytes: number) {
  const tx = rawTransaction(raw, id, maxBytes);
  try {
    if (
      !tx.ins.length ||
      tx.ins.length > 10000 ||
      !tx.outs.length ||
      tx.outs.length > 10000 ||
      tx.weight() > 4000000
    )
      throw new SafeError('Unsupported transaction size');
    const coinbase = tx.isCoinbase();
    if (coinbase && tx.ins[0].index !== 0xffffffff)
      throw new SafeError('Invalid coinbase outpoint');
    const decoded = {
      txid: id,
      size: tx.byteLength(),
      vsize: tx.virtualSize(),
      version: tx.version,
      locktime: tx.locktime,
      vin: tx.ins.map((input) =>
        coinbase
          ? { coinbase: Buffer.from(input.script).toString('hex'), sequence: input.sequence }
          : {
              txid: Buffer.from(input.hash).reverse().toString('hex'),
              vout: input.index,
              sequence: input.sequence,
            },
      ),
      vout: tx.outs.map((out, n) => {
        let endpoint: string | undefined;
        try {
          endpoint = address.fromOutputScript(out.script, networks.bitcoin);
        } catch {
          /* Non-address outputs keep the script. */
        }
        return {
          n,
          value: Number(out.value) / 1e8,
          scriptPubKey: {
            hex: Buffer.from(out.script).toString('hex'),
            ...(endpoint && { address: endpoint }),
          },
        };
      }),
    };
    parseTransaction(decoded);
    return decoded;
  } catch (error) {
    if (error instanceof SafeError) throw error;
    throw new SafeError('Invalid Electrum transaction bytes');
  }
}
