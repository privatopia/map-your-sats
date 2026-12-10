import type { Network } from '../Bitcoin/network';

/**
 * Liquid networks, named as the backend proxy names them in `/api/networks` and `/api/rpc`.
 * Each is paired with one Bitcoin network: a workspace on `mainnet` watches Liquid mainnet
 * (`liquid`), one on `testnet4` watches Liquid testnet (`liquidtestnet`).
 */
export const LIQUID_NETWORKS = ['liquid', 'liquidtestnet'] as const;
export type LiquidNetwork = (typeof LIQUID_NETWORKS)[number];

export function isLiquidNetwork(value: unknown): value is LiquidNetwork {
  return value === 'liquid' || value === 'liquidtestnet';
}

/** The Liquid network a workspace on this Bitcoin network watches. */
export function liquidNetworkFor(network: Network): LiquidNetwork {
  if (network === 'mainnet') return 'liquid';
  if (network === 'testnet4') return 'liquidtestnet';
  throw new Error('Unsupported Bitcoin network.');
}

/** The Bitcoin network a Liquid network is paired with. */
export function bitcoinNetworkForLiquid(network: LiquidNetwork): Network {
  if (network === 'liquid') return 'mainnet';
  if (network === 'liquidtestnet') return 'testnet4';
  throw new Error('Unsupported Liquid network.');
}
