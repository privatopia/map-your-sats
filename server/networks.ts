import {
  NETWORKS,
  type BitcoinNetwork,
  type Network,
  type NetworkConfig,
  type ServerConfig,
} from './config';
import { CoreClient } from './core';
import { ElectrumChainSource } from './electrumChain';
import { ElectrumClient } from './electrum';
import { SafeError } from './errors';
import {
  isLiquidNetwork,
  LIQUID_BITCOIN_NETWORK,
  LIQUID_GENESIS,
  LIQUID_NETWORKS,
  type LiquidNetwork,
} from './liquid';
import { MempoolPriceClient } from './prices';
import { validateSpenderResult } from './rpc-schema';

/** A whole EUR series is about 2 MB; the bound leaves room for growth and more currencies. */
const MAX_PRICE_BYTES = 16 * 1024 * 1024;

/** Connection metadata only. Each pair owns its sockets, queues and genesis identity. */
class NetworkPair {
  readonly standalone?: ElectrumChainSource;
  readonly core?: CoreClient;
  readonly electrum: ElectrumClient;
  /** Historical prices from the configured private or public provider. */
  readonly prices?: MempoolPriceClient;
  private cachedGenesis?: string;
  // Operational capability metadata only. Never retain outpoints or results.
  private spenderRetryAt = 0;
  constructor(readonly config: NetworkConfig) {
    this.electrum = new ElectrumClient(config);
    if (isLiquidNetwork(config.network)) {
      // A Liquid pair has elementsd and its indexer, or the indexer alone. No mempool or prices.
      if (config.chainSource !== 'electrum') this.core = new CoreClient(config);
      return;
    }
    if (config.chainSource === 'electrum')
      this.standalone = new ElectrumChainSource(config, this.electrum);
    else this.core = new CoreClient(config);
    const priceUrl =
      config.priceProvider === 'mempool.space' ? 'https://mempool.space/' : config.mempoolUrl;
    if (priceUrl)
      this.prices = new MempoolPriceClient({
        baseUrl: priceUrl,
        timeoutMs: config.requestTimeoutMs,
        maxBytes: MAX_PRICE_BYTES,
      });
  }
  /** A Liquid pair served by its indexer alone, without Elements RPC. */
  get indexerOnly(): boolean {
    return isLiquidNetwork(this.config.network) && !this.core;
  }
  async genesis(signal: AbortSignal): Promise<string> {
    if (this.cachedGenesis) return this.cachedGenesis;
    if (isLiquidNetwork(this.config.network)) return this.liquidGenesis(signal);
    if (!this.core) throw new SafeError('Bitcoin Core RPC is unavailable', 503);
    const result = await this.core.call('getblockhash', [0], signal);
    if (typeof result !== 'string' || !/^[0-9a-f]{64}$/i.test(result))
      throw new SafeError('Invalid Bitcoin genesis block');
    this.cachedGenesis = result.toLowerCase();
    return this.cachedGenesis;
  }
  /**
   * A Liquid network is identified by its fixed genesis hash. Elements RPC, when configured, must
   * report it; the Electrum connection is checked against the same value before every call.
   */
  private async liquidGenesis(signal: AbortSignal): Promise<string> {
    const expected = LIQUID_GENESIS[this.config.network as LiquidNetwork];
    if (this.core) {
      const result = await this.core.call('getblockhash', [0], signal);
      if (typeof result !== 'string' || result.toLowerCase() !== expected)
        throw new SafeError('Elements RPC is not on the configured Liquid network', 503);
    }
    this.cachedGenesis = expected;
    return expected;
  }
  /** The tip height reported by the indexer of an indexer-only Liquid pair. */
  async indexerHeight(signal: AbortSignal): Promise<number> {
    const header = await this.electrum.call(
      'blockchain.headers.subscribe',
      [],
      await this.genesis(signal),
      signal,
    );
    if (
      !header ||
      typeof header !== 'object' ||
      !('height' in header) ||
      !Number.isSafeInteger(header.height) ||
      Number(header.height) < 0 ||
      Number(header.height) > 0x7fffffff
    )
      throw new SafeError('Invalid Electrum chain height');
    return Number(header.height);
  }
  /** Indexer-only Liquid reads: Electrum calls only, checked against the Liquid genesis. */
  async indexerRead(
    target: 'core' | 'electrum',
    method: string,
    params: unknown[],
    signal: AbortSignal,
  ): Promise<unknown> {
    if (target === 'core')
      throw new SafeError(
        'Elements RPC is not configured for this Liquid network',
        503,
        'elements_rpc_not_configured',
      );
    return this.electrum.call(method, params, await this.genesis(signal), signal);
  }
  async spendingPrevouts(params: unknown[], signal: AbortSignal) {
    if (!this.core || !this.config.useTxoSpenderIndex || Date.now() < this.spenderRetryAt)
      throw new SafeError(
        'Bitcoin RPC spender lookup is unavailable',
        503,
        'core_spender_unavailable',
      );
    const outputs = [
      ...new Map(
        (params[0] as { txid: string; vout: number }[]).map(({ txid, vout }) => [
          `${txid.toLowerCase()}:${vout}`,
          { txid: txid.toLowerCase(), vout },
        ]),
      ).values(),
    ];
    try {
      await this.core.chainInfo(signal);
      const result = await this.core.call(
        'gettxspendingprevout',
        [outputs, { mempool_only: false, return_spending_tx: false }],
        signal,
      );
      return validateSpenderResult(result, outputs);
    } catch (error) {
      // A caller changing workspace must not disable this capability for others.
      if (signal.aborted) throw error;
      this.spenderRetryAt = Date.now() + 30_000;
      throw new SafeError(
        'Bitcoin RPC spender lookup is unavailable; retry later',
        503,
        'core_spender_unavailable',
      );
    }
  }
  close() {
    this.standalone?.close();
    this.core?.close();
    this.electrum.close();
  }
}

export class NetworkRegistry {
  private readonly pairs = new Map<Network, NetworkPair>();
  constructor(config: ServerConfig) {
    for (const network of NETWORKS) {
      const pair = config.networks[network];
      if (pair) this.pairs.set(network, new NetworkPair(pair));
    }
  }
  /** Configured Bitcoin networks. Liquid networks are listed apart, so older clients see no change. */
  configured(): BitcoinNetwork[] {
    return [...this.pairs.keys()].filter(
      (network): network is BitcoinNetwork => !isLiquidNetwork(network),
    );
  }
  /**
   * Configured Liquid networks, each with the Bitcoin network it is paired with and whether it is
   * served by its indexer alone, without Elements RPC. Configuration only.
   */
  liquidNetworks(): {
    network: LiquidNetwork;
    bitcoinNetwork: BitcoinNetwork;
    indexerOnly: boolean;
  }[] {
    const configured = LIQUID_NETWORKS.filter((network) => this.pairs.has(network));
    return configured.map((network) => ({
      network,
      bitcoinNetwork: LIQUID_BITCOIN_NETWORK[network],
      indexerOnly: this.pairs.get(network)!.indexerOnly,
    }));
  }
  /** Networks answering exact-output spender lookups: a Core spender index or an Electrum source. */
  spenderIndexNetworks(): Network[] {
    return [...this.pairs]
      .filter(([, pair]) => pair.config.useTxoSpenderIndex || pair.standalone)
      .map(([network]) => network);
  }
  /** Networks without Bitcoin Core, observed through Electrum and mempool. Configuration only. */
  electrumSourceNetworks(): Network[] {
    return [...this.pairs].filter(([, pair]) => pair.standalone).map(([network]) => network);
  }
  priceNetworks(): Network[] {
    return [...this.pairs].filter(([, pair]) => pair.prices).map(([network]) => network);
  }
  get(network: unknown): NetworkPair {
    if (typeof network !== 'string' || !NETWORKS.includes(network as Network))
      throw new SafeError('Specify a supported network', 400);
    const pair = this.pairs.get(network as Network);
    if (!pair)
      throw new SafeError(
        `This backend does not support ${network}`,
        404,
        'network_not_configured',
      );
    return pair;
  }
  close() {
    for (const pair of this.pairs.values()) pair.close();
  }
}
