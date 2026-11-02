import type { Network } from '../../Bitcoin';
import { confirmedOwnWalletScripts, type OwnWalletDecision } from '../Annotations/ownWallets';

/**
 * Provenance's single hook for confirmed possible own wallets: their scripts join the own-script
 * set as pseudo-wallets, so transfers through them are internal and labels propagate. A script
 * that a workspace wallet already derives stays with that wallet. Unconfirmed suggestions never
 * reach this point.
 */
export function addConfirmedOwnWallets(
  walletsByScript: Map<string, string[]>,
  walletAddressByScript: Map<string, string>,
  decisions: readonly OwnWalletDecision[] | undefined,
  network: Network,
): void {
  if (!decisions?.length) return;
  for (const [scripthash, { walletId, address }] of confirmedOwnWalletScripts(decisions, network)) {
    if (walletsByScript.has(scripthash)) continue;
    walletsByScript.set(scripthash, [walletId]);
    walletAddressByScript.set(scripthash, address);
  }
}
