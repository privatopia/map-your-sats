import { NETWORKS, type Network, type NetworkConfig, type ServerConfig } from './config';
import { CoreClient } from './core';
import { ElectrumChainSource } from './electrumChain';
import { ElectrumClient } from './electrum';
import { SafeError } from './errors';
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
  async genesis(signal: AbortSignal): Promise<string> {
    if (this.cachedGenesis) return this.cachedGenesis;
    if (!this.core) throw new SafeError('Bitcoin Core RPC is unavailable', 503);
    const result = await this.core.call('getblockhash', [0], signal);
    if (typeof result !== 'string' || !/^[0-9a-f]{64}$/i.test(result))
      throw new SafeError('Invalid Bitcoin genesis block');
    this.cachedGenesis = result.toLowerCase();
    return this.cachedGenesis;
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
  configured(): Network[] {
    return [...this.pairs.keys()];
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
      throw new SafeError('Specify a supported Bitcoin network', 400);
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
