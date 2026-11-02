import type { ExplorerNetwork } from './vendor';

/**
 * The explorer's network for a workspace network, or undefined when the explorer does not
 * support it. Checked at runtime, so a network added to the workspace later is refused here
 * instead of reaching the explorer's address checks.
 */
export function explorerNetwork(network: string | undefined): ExplorerNetwork | undefined {
  return network === 'mainnet' || network === 'testnet4' ? network : undefined;
}
