import { z } from 'zod';
import type { Network } from '../../Bitcoin/network';
import type { LiquidNetwork } from '../../Liquid/network';
import { PUBLIC_CHAIN_PROVIDER_IDS, type PublicChainProviderId } from './consent';

/**
 * Contract for public Esplora servers on the hosted build: networks, providers with fixed
 * base URLs, the only routes the client may request, response schemas and the reader
 * interface a provider client implements. No URL is ever built from user input.
 */

/** Every network the hosted build reads: the workspace's Bitcoin network and its Liquid pair. */
export const PUBLIC_CHAIN_NETWORKS = ['mainnet', 'testnet4', 'liquid', 'liquidtestnet'] as const;
export type PublicChainNetwork = (typeof PUBLIC_CHAIN_NETWORKS)[number];
type CoversAllNetworks = [Network | LiquidNetwork] extends [PublicChainNetwork]
  ? [PublicChainNetwork] extends [Network | LiquidNetwork]
    ? true
    : never
  : never;
const _coversAllNetworks: CoversAllNetworks = true;
void _coversAllNetworks;

/**
 * Genesis block hash per network (RPC byte order). A provider answers for a network only after
 * `GET /block-height/0` returned exactly this hash. Bitcoin values from Bitcoin Core
 * chainparams (testnet4: BIP94); Liquid values as in `server/liquid.ts`.
 */
export const PUBLIC_CHAIN_GENESIS = Object.freeze({
  mainnet: '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f',
  testnet4: '00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043',
  liquid: '1466275836220db2944ca059a3a10ef6fd2ea684b0688d2c379296888a206003',
  liquidtestnet: 'a771da8e52ee6ad581ed1e9a99825e5b3b7992225534eaa2ae23244fe26ab1c1',
} as const satisfies Record<PublicChainNetwork, string>);

export interface PublicChainProvider {
  id: PublicChainProviderId;
  /** Operator name shown to the visitor. */
  name: string;
  /** The one origin requests go to; the hosted CSP `connect-src` lists exactly these. */
  origin: string;
  /** Esplora API root per network, no trailing slash, always under `origin`. */
  baseUrls: Readonly<Record<PublicChainNetwork, string>>;
}

export const PUBLIC_CHAIN_PROVIDERS: Readonly<Record<PublicChainProviderId, PublicChainProvider>> =
  Object.freeze({
    blockstream: Object.freeze({
      id: 'blockstream',
      name: 'Blockstream',
      origin: 'https://blockstream.info',
      baseUrls: Object.freeze({
        mainnet: 'https://blockstream.info/api',
        testnet4: 'https://blockstream.info/testnet4/api',
        liquid: 'https://blockstream.info/liquid/api',
        liquidtestnet: 'https://blockstream.info/liquidtestnet/api',
      }),
    }),
  });

/** Origins the hosted build may contact, sorted and deduplicated; the CSP allowlist. */
export const PUBLIC_CHAIN_ORIGINS: readonly string[] = Object.freeze(
  [...new Set(PUBLIC_CHAIN_PROVIDER_IDS.map((id) => PUBLIC_CHAIN_PROVIDERS[id].origin))].sort(),
);

/** Confirmed transactions per `/scripthash/:hash/txs[/chain/:last]` page. */
export const ESPLORA_CONFIRMED_PAGE_SIZE = 25;
/** Mempool transactions the first history page may add before the confirmed ones. */
export const ESPLORA_MEMPOOL_PAGE_MAX = 50;
/** History entries per script on the hosted build; more ends with `history-limit`. */
export const HOSTED_MAX_HISTORY_PER_SCRIPT = 1000;

const HEX32 = /^[0-9a-f]{64}$/;

/**
 * A script hash in Esplora byte order: plain SHA256 of the locking script, hex. Electrum (and
 * `scriptHash()` in `Core/Bitcoin/scripts.ts`) uses the reversed order.
 */
export type EsploraScriptHash = string & { readonly __esploraScriptHash: unique symbol };

export function esploraScriptHashFromElectrum(electrumScriptHash: string): EsploraScriptHash {
  if (!HEX32.test(electrumScriptHash)) throw new Error('Invalid script hash.');
  return electrumScriptHash.match(/../g)!.reverse().join('') as EsploraScriptHash;
}

/** The only requests the Esplora client may make. Every value is checked before use. */
export type EsploraRoute =
  | { kind: 'tip-height' }
  | { kind: 'block-hash-at-height'; height: number }
  | { kind: 'block'; blockHash: string }
  | { kind: 'block-status'; blockHash: string }
  | { kind: 'tx'; txid: string }
  | { kind: 'tx-hex'; txid: string }
  | { kind: 'tx-status'; txid: string }
  | { kind: 'tx-outspends'; txid: string }
  | { kind: 'scripthash'; scriptHash: EsploraScriptHash }
  | { kind: 'scripthash-txs'; scriptHash: EsploraScriptHash }
  | { kind: 'scripthash-txs-chain'; scriptHash: EsploraScriptHash; lastSeenTxid: string }
  | { kind: 'scripthash-utxo'; scriptHash: EsploraScriptHash };

function hex32(value: string, what: string): string {
  if (!HEX32.test(value)) throw new Error(`Invalid ${what}.`);
  return value;
}

export function esploraPath(route: EsploraRoute): string {
  switch (route.kind) {
    case 'tip-height':
      return '/blocks/tip/height';
    case 'block-hash-at-height':
      if (!Number.isInteger(route.height) || route.height < 0 || route.height > 0x7fffffff)
        throw new Error('Invalid block height.');
      return `/block-height/${route.height}`;
    case 'block':
      return `/block/${hex32(route.blockHash, 'block hash')}`;
    case 'block-status':
      return `/block/${hex32(route.blockHash, 'block hash')}/status`;
    case 'tx':
      return `/tx/${hex32(route.txid, 'transaction ID')}`;
    case 'tx-hex':
      return `/tx/${hex32(route.txid, 'transaction ID')}/hex`;
    case 'tx-status':
      return `/tx/${hex32(route.txid, 'transaction ID')}/status`;
    case 'tx-outspends':
      return `/tx/${hex32(route.txid, 'transaction ID')}/outspends`;
    case 'scripthash':
      return `/scripthash/${hex32(route.scriptHash, 'script hash')}`;
    case 'scripthash-txs':
      return `/scripthash/${hex32(route.scriptHash, 'script hash')}/txs`;
    case 'scripthash-txs-chain':
      return `/scripthash/${hex32(route.scriptHash, 'script hash')}/txs/chain/${hex32(route.lastSeenTxid, 'transaction ID')}`;
    case 'scripthash-utxo':
      return `/scripthash/${hex32(route.scriptHash, 'script hash')}/utxo`;
  }
}

/** Full request URL: a fixed provider base plus a checked route. Throws for anything else. */
export function esploraUrl(
  provider: PublicChainProviderId,
  network: PublicChainNetwork,
  route: EsploraRoute,
): string {
  const entry = PUBLIC_CHAIN_PROVIDERS[provider];
  const base = entry?.baseUrls[network];
  if (!base) throw new Error('Unknown public chain provider or network.');
  return base + esploraPath(route);
}

// Response schemas. Unknown fields are dropped; every kept field is bounded.

const txid = z.string().regex(HEX32);
const uint32 = z.number().int().min(0).max(0xffffffff);
const height = z.number().int().min(0).max(0x7fffffff);
/** Satoshis, never above the 21 million BTC supply. */
const satoshis = z.number().int().min(0).max(2_100_000_000_000_000);
const scriptHex = z
  .string()
  .max(20000)
  .regex(/^(?:[0-9a-f]{2})*$/);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** `GET /blocks/tip/height` (text body). */
export const esploraHeightTextSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}$/)
  .transform(Number)
  .pipe(height);
/** `GET /block-height/:height`, `GET /blocks/tip/hash` (text body). */
export const esploraHashTextSchema = z.string().trim().pipe(txid);
/** `GET /tx/:txid/hex` (text body). Bounded at 8 MB of hex. */
export const esploraTransactionHexSchema = z
  .string()
  .trim()
  .min(2)
  .max(8_000_000)
  .regex(/^(?:[0-9a-f]{2})+$/);

/** Placement of a transaction, as in `tx.status` and `GET /tx/:txid/status`. */
export const esploraTxStatusSchema = z.discriminatedUnion('confirmed', [
  z.object({ confirmed: z.literal(false) }),
  z.object({
    confirmed: z.literal(true),
    block_height: height,
    block_hash: txid,
    block_time: uint32,
  }),
]);
export type EsploraTxStatus = z.infer<typeof esploraTxStatusSchema>;

/** One entry of a `/scripthash/:hash/txs` page on either chain; only id and placement kept. */
export const esploraHistoryEntrySchema = z.object({ txid, status: esploraTxStatusSchema });
export type EsploraHistoryEntry = z.infer<typeof esploraHistoryEntrySchema>;
export const esploraHistoryPageSchema = z
  .array(esploraHistoryEntrySchema)
  .max(ESPLORA_CONFIRMED_PAGE_SIZE + ESPLORA_MEMPOOL_PAGE_MAX);

const esploraOutputSchema = z.object({
  scriptpubkey: scriptHex,
  scriptpubkey_type: z.string().max(40).optional(),
  scriptpubkey_address: z.string().min(1).max(150).optional(),
  value: satoshis,
});
export type EsploraOutput = z.infer<typeof esploraOutputSchema>;

const esploraInputSchema = z
  .object({
    txid,
    vout: uint32,
    is_coinbase: z.boolean(),
    prevout: esploraOutputSchema.nullable(),
    scriptsig: scriptHex,
    witness: z
      .array(
        z
          .string()
          .max(8_000_000)
          .regex(/^(?:[0-9a-f]{2})*$/),
      )
      .max(10000)
      .optional(),
    sequence: uint32,
  })
  .refine(
    (input) => (input.prevout === null) === input.is_coinbase,
    'Only a coinbase input may lack its previous output.',
  );

/**
 * Bitcoin `GET /tx/:txid` and the entries of a Bitcoin history page. Not authoritative alone:
 * the client also loads `/tx/:txid/hex`, checks the txid locally and takes only `prevout` and
 * `status` from this JSON. Liquid transactions are read from hex only.
 */
export const esploraBitcoinTransactionSchema = z.object({
  txid,
  version: z.number().int(),
  locktime: uint32,
  vin: z.array(esploraInputSchema).min(1).max(100_000),
  vout: z.array(esploraOutputSchema).min(1).max(100_000),
  size: z.number().int().min(1).max(4_000_000),
  weight: z.number().int().min(4).max(4_000_000),
  fee: satoshis.optional(),
  status: esploraTxStatusSchema,
});
export type EsploraBitcoinTransaction = z.infer<typeof esploraBitcoinTransactionSchema>;

/** `GET /tx/:txid/outspends`, one entry per output in order. */
export const esploraOutspendSchema = z.discriminatedUnion('spent', [
  z.object({ spent: z.literal(false) }),
  z.object({ spent: z.literal(true), txid, vin: uint32, status: esploraTxStatusSchema }),
]);
export type EsploraOutspend = z.infer<typeof esploraOutspendSchema>;
export const esploraOutspendsSchema = z.array(esploraOutspendSchema).max(100_000);

/** `GET /scripthash/:hash/utxo`. */
export const esploraUtxoSchema = z.object({
  txid,
  vout: uint32,
  status: esploraTxStatusSchema,
  value: satoshis,
});
export type EsploraUtxo = z.infer<typeof esploraUtxoSchema>;
export const esploraUtxosSchema = z.array(esploraUtxoSchema).max(HOSTED_MAX_HISTORY_PER_SCRIPT);

/** Balance counters; on Liquid the sums cover explicit outputs only. */
const esploraStatsSchema = z.object({
  funded_txo_count: count,
  funded_txo_sum: count,
  spent_txo_count: count,
  spent_txo_sum: count,
  tx_count: count,
});
/** `GET /scripthash/:hash`. */
export const esploraScriptHashStatsSchema = z.object({
  chain_stats: esploraStatsSchema,
  mempool_stats: esploraStatsSchema,
});
export type EsploraScriptHashStats = z.infer<typeof esploraScriptHashStatsSchema>;

/** `GET /block/:hash` on either chain. */
export const esploraBlockSchema = z.object({
  id: txid,
  height,
  timestamp: uint32,
  tx_count: z.number().int().min(1).max(1_000_000),
  merkle_root: txid,
  previousblockhash: txid.optional(),
});
export type EsploraBlock = z.infer<typeof esploraBlockSchema>;

/** `GET /block/:hash/status`. */
export const esploraBlockStatusSchema = z.discriminatedUnion('in_best_chain', [
  z.object({ in_best_chain: z.literal(false) }),
  z.object({ in_best_chain: z.literal(true), height, next_best: txid.optional() }),
]);
export type EsploraBlockStatus = z.infer<typeof esploraBlockStatusSchema>;

/**
 * What a public chain client offers for one provider and network. A second provider (for
 * example mempool.space) implements the same interface. Every method validates with the
 * schemas above, honours `signal`, and fails with the chain layer's `RpcError` failure kinds
 * (`rate-limited`, `timeout`, `history-limit`, `invalid-response`, `backend-unavailable`).
 */
export interface PublicChainReader {
  readonly provider: PublicChainProviderId;
  readonly network: PublicChainNetwork;
  /** Compares `/block-height/0` with `PUBLIC_CHAIN_GENESIS`; must pass before other calls. */
  verifyNetwork(signal?: AbortSignal): Promise<void>;
  tipHeight(signal?: AbortSignal): Promise<number>;
  /** All pages, mempool first, deduplicated by txid, at most `HOSTED_MAX_HISTORY_PER_SCRIPT`. */
  scriptHashHistory(
    scriptHash: EsploraScriptHash,
    signal?: AbortSignal,
  ): Promise<EsploraHistoryEntry[]>;
  scriptHashStats(
    scriptHash: EsploraScriptHash,
    signal?: AbortSignal,
  ): Promise<EsploraScriptHashStats>;
  scriptHashUtxos(scriptHash: EsploraScriptHash, signal?: AbortSignal): Promise<EsploraUtxo[]>;
  /** Raw serialization; the caller recomputes the txid before trusting it. */
  transactionHex(txid: string, signal?: AbortSignal): Promise<string>;
  transactionStatus(txid: string, signal?: AbortSignal): Promise<EsploraTxStatus>;
  /** Bitcoin networks only. */
  transaction(txid: string, signal?: AbortSignal): Promise<EsploraBitcoinTransaction>;
  outspends(txid: string, signal?: AbortSignal): Promise<EsploraOutspend[]>;
  block(blockHash: string, signal?: AbortSignal): Promise<EsploraBlock>;
  blockStatus(blockHash: string, signal?: AbortSignal): Promise<EsploraBlockStatus>;
}
