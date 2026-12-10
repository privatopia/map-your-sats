import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'dotenv';
import { productEnv, productEnvName } from './environmentNames';
import {
  isLiquidNetwork,
  LIQUID_BITCOIN_NETWORK,
  LIQUID_NETWORKS,
  type LiquidNetwork,
} from './liquid';

export const BITCOIN_NETWORKS = ['mainnet', 'testnet4'] as const;
export type BitcoinNetwork = (typeof BITCOIN_NETWORKS)[number];
/** Bitcoin networks first; each Liquid network is served only beside its paired Bitcoin network. */
export const NETWORKS = [...BITCOIN_NETWORKS, ...LIQUID_NETWORKS] as const;
export type Network = BitcoinNetwork | LiquidNetwork;
export interface NetworkConfig {
  readonly network: Network;
  /**
   * Bitcoin: Electrum plus an HTTPS mempool instead of Core. Liquid: the indexer alone,
   * without Elements RPC.
   */
  readonly chainSource?: 'electrum';
  readonly coreUrl?: string;
  readonly coreUser?: string;
  readonly corePassword?: string;
  readonly coreCookieFile?: string;
  readonly electrumHost: string;
  readonly electrumPort: number;
  readonly electrumTls: boolean;
  readonly connectTimeoutMs: number;
  readonly requestTimeoutMs: number;
  readonly queueTimeoutMs: number;
  readonly coreConcurrency: number;
  readonly corePending: number;
  readonly useTxoSpenderIndex: boolean;
  readonly electrumConcurrency: number;
  readonly electrumPending: number;
  readonly maxResponseBytes: number;
  readonly maxHistory: number;
  /** The user's own mempool instance for historical prices, ending in `/`; absent when unset. */
  readonly mempoolUrl?: string;
  /** Optional public market-data provider. Never used for chain queries. */
  readonly priceProvider?: 'mempool.space';
}
export interface ServerConfig {
  readonly networks: Readonly<Partial<Record<Network, NetworkConfig>>>;
  readonly host: string;
  readonly port: number;
  readonly allowedOrigins: readonly string[];
  readonly handlerTimeoutMs: number;
  readonly maxResponseBytes: number;
  readonly rateLimitMax: number;
  readonly rateLimitWindowMs: number;
}
function integer(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  min = 1,
  max = 2_147_483_647,
) {
  const raw = env[name] ?? String(fallback);
  if (!/^\d+$/.test(raw)) throw new Error(`Invalid configuration: ${name}`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`Invalid configuration: ${name}`);
  return value;
}
function required(env: NodeJS.ProcessEnv, name: string) {
  const value = env[name];
  if (!value?.length) throw new Error(`Missing configuration: ${name}`);
  return value;
}
function coreSettings(env: NodeJS.ProcessEnv, prefix: 'BITCOIN' | 'ELEMENTS' = 'BITCOIN') {
  let coreUrl: URL;
  try {
    coreUrl = new URL(required(env, `${prefix}_RPC_URL`));
  } catch {
    throw new Error(`Invalid configuration: ${prefix}_RPC_URL`);
  }
  if (
    !['http:', 'https:'].includes(coreUrl.protocol) ||
    coreUrl.username ||
    coreUrl.password ||
    coreUrl.search ||
    coreUrl.hash
  )
    throw new Error(`Invalid configuration: ${prefix}_RPC_URL`);
  const coreUser = env[`${prefix}_RPC_USER`];
  const corePassword = env[`${prefix}_RPC_PASSWORD`];
  const coreCookieFile = env[`${prefix}_RPC_COOKIE_FILE`];
  const passwordAuth = coreUser !== undefined || corePassword !== undefined;
  if (coreCookieFile ? passwordAuth : !coreUser || !corePassword)
    throw new Error(
      `Configure exactly one ${prefix === 'BITCOIN' ? 'Bitcoin' : 'Elements'} RPC authentication mode`,
    );
  return { coreUrl: coreUrl.href, coreUser, corePassword, coreCookieFile };
}
/** Parses one isolated file's values. Never consults or mutates process.env. */
export function loadNetworkConfig(network: Network, env: NodeJS.ProcessEnv): NetworkConfig {
  if (isLiquidNetwork(network)) return loadLiquidNetworkConfig(network, env);
  if (
    !NETWORKS.includes(network) ||
    (env.BITCOIN_NETWORK !== undefined && env.BITCOIN_NETWORK !== network)
  )
    throw new Error('Invalid configuration: BITCOIN_NETWORK does not match its configuration file');
  const source = productEnv(env, 'CHAIN_SOURCE') ?? 'core';
  if (source !== 'core' && source !== 'electrum')
    throw new Error('Invalid configuration: MAPYOURSATS_CHAIN_SOURCE');
  const core = source === 'core' ? coreSettings(env) : {};
  if (!['true', 'false'].includes(env.FULCRUM_TLS ?? 'false'))
    throw new Error('Invalid configuration: FULCRUM_TLS');
  const useTxoSpenderIndex = productEnv(env, 'USE_TXOSPENDERINDEX') ?? 'false';
  if (!['true', 'false'].includes(useTxoSpenderIndex))
    throw new Error(`Invalid configuration: ${productEnvName('USE_TXOSPENDERINDEX')}`);
  const electrumHost = required(env, 'FULCRUM_HOST');
  if (electrumHost.length > 253 || /[\s/@?#]/.test(electrumHost))
    throw new Error('Invalid configuration: FULCRUM_HOST');
  required(env, 'FULCRUM_PORT');
  const priceProvider = productEnv(env, 'PRICE_PROVIDER') ?? 'local';
  if (priceProvider !== 'local' && priceProvider !== 'mempool.space')
    throw new Error('Invalid configuration: MAPYOURSATS_PRICE_PROVIDER');
  const mempoolUrl = mempoolBaseUrl(productEnv(env, 'MEMPOOL_URL'));
  if (
    source === 'electrum' &&
    (network !== 'mainnet' ||
      env.FULCRUM_TLS !== 'true' ||
      !mempoolUrl?.startsWith('https://') ||
      useTxoSpenderIndex === 'true')
  )
    throw new Error(
      'Electrum chain source requires mainnet, TLS Electrum and HTTPS mempool without a Core spender index',
    );
  return Object.freeze({
    network,
    ...(source === 'electrum' && { chainSource: source }),
    ...core,
    electrumHost,
    electrumPort: integer(env, 'FULCRUM_PORT', 0, 1, 65535),
    electrumTls: env.FULCRUM_TLS === 'true',
    connectTimeoutMs: integer(env, 'UPSTREAM_CONNECT_TIMEOUT_MS', 10000),
    requestTimeoutMs: integer(env, 'UPSTREAM_REQUEST_TIMEOUT_MS', 30000),
    queueTimeoutMs: integer(env, 'UPSTREAM_QUEUE_TIMEOUT_MS', 30000),
    coreConcurrency: integer(env, 'CORE_RPC_MAX_CONCURRENCY', 16, 1, 256),
    corePending: integer(env, 'CORE_RPC_MAX_PENDING', 256, 0, 10000),
    useTxoSpenderIndex: useTxoSpenderIndex === 'true',
    electrumConcurrency: integer(env, 'FULCRUM_MAX_CONCURRENCY', 16, 1, 256),
    electrumPending: integer(env, 'FULCRUM_MAX_PENDING', 256, 0, 10000),
    maxResponseBytes: integer(env, 'MAX_RESPONSE_BYTES', 5242880, 1024, 67108864),
    maxHistory: integer(env, 'MAX_ADDRESS_HISTORY_TXS', 1000, 1, 1000000),
    ...(mempoolUrl ? { mempoolUrl } : {}),
    ...(priceProvider === 'mempool.space' && { priceProvider }),
  });
}
/** Settings of a Bitcoin file. A Liquid file naming one was probably copied and is refused. */
const BITCOIN_SETTING = /^(?:BITCOIN_|FULCRUM_|CORE_RPC_)/;
const BITCOIN_PRODUCT_SETTINGS = ['MEMPOOL_URL', 'PRICE_PROVIDER', 'USE_TXOSPENDERINDEX'];

/**
 * A Liquid pair: the user's own elementsd and Liquid indexer (electrs in Liquid mode, spoken to
 * over the Electrum protocol), or the indexer alone. There is no default endpoint: every address
 * comes from the file. No mempool, price or spender-index setting applies.
 */
function loadLiquidNetworkConfig(network: LiquidNetwork, env: NodeJS.ProcessEnv): NetworkConfig {
  for (const name of Object.keys(env))
    if (BITCOIN_SETTING.test(name) && env[name] !== undefined)
      throw new Error(`Invalid configuration: ${name} does not apply to ${network}`);
  for (const name of BITCOIN_PRODUCT_SETTINGS)
    if (productEnv(env, name) !== undefined)
      throw new Error(
        `Invalid configuration: ${productEnvName(name)} does not apply to ${network}`,
      );
  const source = productEnv(env, 'CHAIN_SOURCE') ?? 'core';
  if (source !== 'core' && source !== 'electrum')
    throw new Error(`Invalid configuration: ${productEnvName('CHAIN_SOURCE')}`);
  if (source === 'electrum') {
    const unused = Object.keys(env).find(
      (name) => name.startsWith('ELEMENTS_RPC_') && env[name] !== undefined,
    );
    // An Elements setting would suggest a node check that indexer-only mode does not make.
    if (unused) throw new Error(`Invalid configuration: ${unused} is unused without Elements RPC`);
  }
  const core = source === 'core' ? coreSettings(env, 'ELEMENTS') : {};
  if (!['true', 'false'].includes(env.ELECTRUM_TLS ?? 'false'))
    throw new Error('Invalid configuration: ELECTRUM_TLS');
  const electrumHost = required(env, 'ELECTRUM_HOST');
  if (electrumHost.length > 253 || /[\s/@?#]/.test(electrumHost))
    throw new Error('Invalid configuration: ELECTRUM_HOST');
  required(env, 'ELECTRUM_PORT');
  return Object.freeze({
    network,
    ...(source === 'electrum' && { chainSource: source }),
    ...core,
    electrumHost,
    electrumPort: integer(env, 'ELECTRUM_PORT', 0, 1, 65535),
    electrumTls: env.ELECTRUM_TLS === 'true',
    connectTimeoutMs: integer(env, 'UPSTREAM_CONNECT_TIMEOUT_MS', 10000),
    requestTimeoutMs: integer(env, 'UPSTREAM_REQUEST_TIMEOUT_MS', 30000),
    queueTimeoutMs: integer(env, 'UPSTREAM_QUEUE_TIMEOUT_MS', 30000),
    coreConcurrency: integer(env, 'ELEMENTS_RPC_MAX_CONCURRENCY', 16, 1, 256),
    corePending: integer(env, 'ELEMENTS_RPC_MAX_PENDING', 256, 0, 10000),
    useTxoSpenderIndex: false,
    electrumConcurrency: integer(env, 'ELECTRUM_MAX_CONCURRENCY', 16, 1, 256),
    electrumPending: integer(env, 'ELECTRUM_MAX_PENDING', 256, 0, 10000),
    maxResponseBytes: integer(env, 'MAX_RESPONSE_BYTES', 5242880, 1024, 67108864),
    maxHistory: integer(env, 'MAX_ADDRESS_HISTORY_TXS', 1000, 1, 1000000),
  });
}
/** Validates MAPYOURSATS_MEMPOOL_URL: http(s), no credentials, query or fragment. */
function mempoolBaseUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid configuration: ${productEnvName('MEMPOOL_URL')}`);
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(`Invalid configuration: ${productEnvName('MEMPOOL_URL')}`);
  // A base such as https://host/mempool keeps its path when the API path is resolved against it.
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}
/** Shared HTTP settings only. Upstream values in env cannot affect the supplied pairs. */
export function loadConfig(
  env: NodeJS.ProcessEnv,
  networks: Partial<Record<Network, NetworkConfig>>,
): ServerConfig {
  const keys = Object.keys(networks);
  if (
    !keys.length ||
    keys.some(
      (key) => !NETWORKS.includes(key as Network) || networks[key as Network]?.network !== key,
    )
  )
    throw new Error('Configure at least one valid network pair');
  for (const network of LIQUID_NETWORKS)
    if (networks[network] && !networks[LIQUID_BITCOIN_NETWORK[network]])
      throw new Error(
        `Configure ${LIQUID_BITCOIN_NETWORK[network]} as well: ${network} is served beside it`,
      );
  const allowedOrigins = (env.CORS_ALLOW_ORIGINS ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  for (const origin of allowedOrigins) {
    try {
      const url = new URL(origin);
      if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) throw new Error();
    } catch {
      throw new Error('Invalid configuration: CORS_ALLOW_ORIGINS');
    }
  }
  const host = env.SERVER_HOST ?? '127.0.0.1';
  if (!host || host.length > 253 || /[\s/@?#]/.test(host))
    throw new Error('Invalid configuration: SERVER_HOST');
  return Object.freeze({
    networks: Object.freeze(
      Object.fromEntries(
        NETWORKS.filter((network) => networks[network]).map((network) => [
          network,
          Object.freeze({ ...networks[network]! }),
        ]),
      ),
    ),
    host,
    port: integer(env, 'SERVER_PORT', 3000, 1, 65535),
    allowedOrigins: Object.freeze(allowedOrigins),
    handlerTimeoutMs: integer(env, 'SERVER_HANDLER_TIMEOUT_MS', 120000),
    maxResponseBytes: integer(env, 'MAX_RESPONSE_BYTES', 5242880, 1024, 67108864),
    rateLimitMax: integer(env, 'RATE_LIMIT_MAX', 0, 0),
    rateLimitWindowMs: integer(env, 'RATE_LIMIT_WINDOW_MS', 60000),
  });
}
/** Container mount points for network files, current name first. */
export const CONTAINER_NETWORK_CONFIG_DIRS = ['/run/map-your-sats', '/run/chaingraph'] as const;

function isDirectory(directory: string): boolean {
  try {
    return statSync(directory).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The network file directory: MAPYOURSATS_NETWORK_CONFIG_DIR, then CHAINGRAPH_NETWORK_CONFIG_DIR,
 * then the container mount point that exists (earlier images used /run/chaingraph), and finally
 * the working directory for native runs.
 */
export function networkConfigDirectory(
  env: NodeJS.ProcessEnv,
  directoryExists: (directory: string) => boolean = isDirectory,
): string {
  const configured = productEnv(env, 'NETWORK_CONFIG_DIR');
  if (configured) return path.resolve(configured);
  return CONTAINER_NETWORK_CONFIG_DIRS.find(directoryExists) ?? process.cwd();
}

/** Runtime-only credential loading. No env-file content enters process.env or diagnostics. */
export function loadEnvironment(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const directory = networkConfigDirectory(env);
  const networks: Partial<Record<Network, NetworkConfig>> = {};
  for (const network of NETWORKS) {
    const file = path.join(directory, `.env.${network}`);
    let content: string;
    try {
      const info = statSync(file);
      if (!info.isFile() || info.size > 65_536) throw new Error();
      content = readFileSync(file, 'utf8');
      if (Buffer.byteLength(content) > 65_536) throw new Error();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new Error(`Unable to load ${network} configuration file`);
    }
    try {
      networks[network] = loadNetworkConfig(network, parse(content));
    } catch {
      throw new Error(`Invalid ${network} configuration file`);
    }
  }
  if (!Object.keys(networks).length)
    throw new Error('No network configuration found. Add .env.mainnet or .env.testnet4.');
  return loadConfig(env, networks);
}
