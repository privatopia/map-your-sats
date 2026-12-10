import type { Network } from '../src/Core/Bitcoin/network';
import {
  bitcoinNetworkForLiquid,
  isLiquidNetwork,
  LIQUID_NETWORKS,
  type LiquidNetwork,
} from '../src/Core/Liquid/network';

/**
 * Identity of the two Liquid networks the proxy can serve. Their names and their pairing with a
 * Bitcoin network are the shared contract in `src/Core/Liquid/network.ts`: a workspace on that
 * Bitcoin network may also hold Liquid wallets of its pair. Only server facts live here.
 */
export { isLiquidNetwork, LIQUID_NETWORKS, type LiquidNetwork };

export const LIQUID_BITCOIN_NETWORK: Readonly<Record<LiquidNetwork, Network>> = Object.freeze({
  liquid: bitcoinNetworkForLiquid('liquid'),
  liquidtestnet: bitcoinNetworkForLiquid('liquidtestnet'),
});

/**
 * Genesis block hashes (RPC byte order), the fixed identity of each Liquid chain.
 *
 * Liquid mainnet: Elements `src/kernel/chainparams.cpp`, `CLiquidV1Params`, asserts
 * `hashGenesisBlock == 1466275836220db2944ca059a3a10ef6fd2ea684b0688d2c379296888a206003`.
 * Blockstream's electrs (`src/chain.rs`, `liquid_genesis_hash`) and LWK
 * (`lwk_common/src/network.rs`, `GENESIS_LIQUID`) carry the same value.
 *
 * Liquid testnet: Elements computes it from `CLiquidTestNetParams` without an assertion. LWK
 * (`lwk_common/src/network.rs`, `GENESIS_LIQUID_TESTNET`, stored in internal byte order) and
 * Blockstream's Liquid testnet explorer (`/liquidtestnet/api/block-height/0`) both give
 * `a771da8e52ee6ad581ed1e9a99825e5b3b7992225534eaa2ae23244fe26ab1c1`.
 */
export const LIQUID_GENESIS = Object.freeze({
  liquid: '1466275836220db2944ca059a3a10ef6fd2ea684b0688d2c379296888a206003',
  liquidtestnet: 'a771da8e52ee6ad581ed1e9a99825e5b3b7992225534eaa2ae23244fe26ab1c1',
} as const satisfies Record<LiquidNetwork, string>);

/** The `chain` that `elementsd getblockchaininfo` reports (Elements `chainparamsbase.cpp`). */
export const LIQUID_CHAIN_NAME = Object.freeze({
  liquid: 'liquidv1',
  liquidtestnet: 'liquidtestnet',
} as const satisfies Record<LiquidNetwork, string>);
