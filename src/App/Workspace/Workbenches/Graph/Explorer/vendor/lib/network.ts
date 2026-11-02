// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Replaces upstream's NetworkContext and descriptor-based address validation. The host passes the
// network as a prop; addresses get a prefix and character-set check only, with no checksum.

export type ExplorerNetwork = 'mainnet' | 'testnet4';

const BECH32 = '[02-9ac-hj-np-z]';
const BASE58 = '[1-9A-HJ-NP-Za-km-z]';

const PATTERNS: Record<ExplorerNetwork, RegExp> = {
  mainnet: new RegExp(`^(?:bc1${BECH32}{8,87}|[13]${BASE58}{25,34})$`),
  testnet4: new RegExp(`^(?:tb1${BECH32}{8,87}|[mn2]${BASE58}{25,34})$`),
};

/** True when `address` looks like an address for `network`. Bech32 is checked in lower case. */
export function looksLikeAddress(address: string, network: ExplorerNetwork): boolean {
  const lower = address.toLowerCase();
  const candidate = lower.startsWith('bc1') || lower.startsWith('tb1') ? lower : address;
  if (candidate !== address && address !== address.toUpperCase()) return false;
  return PATTERNS[network].test(candidate);
}
