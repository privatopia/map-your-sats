import { z } from 'zod';
import type { LiquidNetwork } from './network';

/**
 * The Liquid assets Map Your Sats knows. Assets are matched by asset ID, never by ticker:
 * anyone can issue an asset with any name. IDs are hex in the byte order block explorers and
 * the asset registry display. Every other asset is `other` and takes part in nothing.
 *
 * Mainnet IDs: Blockstream asset registry and Liquid explorer, read on 10 Dec 2026.
 * Testnet IDs, read on 10 Dec 2026: the policy asset of Liquid testnet (LWK's network
 * parameters, Blockstream's Liquid testnet explorer) and PEGx's two test stablecoins, issued
 * under the domain `pegx.io` (Blockstream's Liquid testnet registry and Jade's testnet asset
 * list). Testnet has no Tether issuance; another testnet asset named "Tether USD" with ticker
 * USDt exists and stays `other`.
 */
export const LIQUID_ASSET_ROLES = ['bitcoin', 'fiat-stable'] as const;
export type LiquidAssetRole = (typeof LIQUID_ASSET_ROLES)[number];

export type LiquidAssetTicker = 'L-BTC' | 'EURx' | 'USDt';

export interface LiquidKnownAsset {
  id: string;
  ticker: LiquidAssetTicker;
  name: string;
  /** Decimal places: an amount of 100000000 base units is 1 unit of the asset. */
  precision: number;
  /** L-BTC is bitcoin and carries provenance; the stablecoins carry none. */
  role: LiquidAssetRole;
  /** Fiat currency a stablecoin tracks. */
  currency?: 'EUR' | 'USD';
}

export const liquidAssetIdSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const LBTC_ASSET_ID: Readonly<Record<LiquidNetwork, string>> = {
  liquid: '6f0279e9ed041c3d710a9f57d0c02928416460c4b722ae3457a11eec381c526d',
  liquidtestnet: '144c654344aa716d6f3abcc1ca90e5641e4e2a7f633bc09fe3baf64585819a49',
};

export const EURX_ASSET_ID = '18729918ab4bca843656f08d4dd877bed6641fbd596a0a963abbf199cfeb3cec';
export const USDT_ASSET_ID = 'ce091c998b83c78bb71a632313ba3760f1763d9cfcffae02258ffa9865a37bd2';
export const TESTNET_EURX_ASSET_ID =
  '58af36e1b529b42f3e4ccce812924380058cae18b2ad26c89805813a9db25980';
export const TESTNET_USDT_ASSET_ID =
  'b612eb46313a2cd6ebabd8b7a8eed5696e29898b87a43bff41c94f51acef9d73';

export const LIQUID_ASSETS: Readonly<Record<LiquidNetwork, readonly LiquidKnownAsset[]>> = {
  liquid: [
    {
      id: LBTC_ASSET_ID.liquid,
      ticker: 'L-BTC',
      name: 'Liquid Bitcoin',
      precision: 8,
      role: 'bitcoin',
    },
    {
      id: EURX_ASSET_ID,
      ticker: 'EURx',
      name: 'PEGx EUR',
      precision: 8,
      role: 'fiat-stable',
      currency: 'EUR',
    },
    {
      id: USDT_ASSET_ID,
      ticker: 'USDt',
      name: 'Tether USD',
      precision: 8,
      role: 'fiat-stable',
      currency: 'USD',
    },
  ],
  liquidtestnet: [
    {
      id: LBTC_ASSET_ID.liquidtestnet,
      ticker: 'L-BTC',
      name: 'Liquid Bitcoin',
      precision: 8,
      role: 'bitcoin',
    },
    {
      id: TESTNET_EURX_ASSET_ID,
      ticker: 'EURx',
      name: 'PEGx EUR Testnet',
      precision: 8,
      role: 'fiat-stable',
      currency: 'EUR',
    },
    {
      id: TESTNET_USDT_ASSET_ID,
      ticker: 'USDt',
      name: 'PEGx USDt Testnet',
      precision: 8,
      role: 'fiat-stable',
      currency: 'USD',
    },
  ],
};

export type LiquidAssetClass =
  { kind: 'known'; asset: LiquidKnownAsset } | { kind: 'other'; id: string };

/** The known asset with this ID on this network, or `other`. */
export function classifyLiquidAsset(network: LiquidNetwork, assetId: string): LiquidAssetClass {
  const id = assetId.toLowerCase();
  const asset = LIQUID_ASSETS[network].find((entry) => entry.id === id);
  return asset ? { kind: 'known', asset } : { kind: 'other', id };
}

export function knownLiquidAsset(
  network: LiquidNetwork,
  assetId: string,
): LiquidKnownAsset | undefined {
  const match = classifyLiquidAsset(network, assetId);
  return match.kind === 'known' ? match.asset : undefined;
}

export function isLbtc(network: LiquidNetwork, assetId: string): boolean {
  return assetId.toLowerCase() === LBTC_ASSET_ID[network];
}
