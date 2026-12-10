import type { LiquidChainData } from '../chainData';
import { unlinkRemovedLiquidTrades } from '../Trades/liquidSwapTrades';
import type { Workspace } from '../workspace';

/**
 * Stop watching a Liquid wallet, in one undoable edit. Its scripts' histories go, and with them
 * the Liquid transactions no remaining Liquid wallet lists. A trade linked to such a
 * transaction loses the link (`unlinkRemovedLiquidTrades`), so a confirmed swap sale does not
 * stay in the tax pool without its evidence. Links between inflows and outflows and labels are
 * human records and stay; adding the wallet again brings their subjects back. Without any
 * Liquid wallet left, the workspace holds no Liquid data at all, as before the first one.
 */
export function removeLiquidWallet<T extends Workspace>(workspace: T, walletId: string): T {
  const wallets = workspace.wallets.liquid ?? [];
  if (!wallets.some((wallet) => wallet.id === walletId)) return workspace;
  const remaining = wallets.filter((wallet) => wallet.id !== walletId);
  const chain = workspace.chainData.liquid;
  const scripthashes = new Set(
    remaining.flatMap((wallet) => wallet.addresses.map((address) => address.scripthash)),
  );
  const histories = Object.fromEntries(
    Object.entries(chain?.histories ?? {}).filter(([scripthash]) => scripthashes.has(scripthash)),
  );
  const listed = new Set(
    Object.values(histories).flatMap((observation) =>
      observation.history.map((entry) => entry.tx_hash),
    ),
  );
  const removed = new Set(
    Object.keys(chain?.transactions ?? {}).filter((txid) => !listed.has(txid)),
  );
  // Trades read the transactions' dates before they go.
  const unlinked = unlinkRemovedLiquidTrades(workspace, (txid) => removed.has(txid));
  const { liquid: _wallets, ...otherWallets } = unlinked.wallets;
  const { liquid: _chain, ...otherChainData } = unlinked.chainData;
  if (!remaining.length)
    return { ...unlinked, wallets: otherWallets, chainData: otherChainData } as T;
  const liquid: LiquidChainData | undefined = chain && {
    network: chain.network,
    transactions: Object.fromEntries(
      Object.entries(chain.transactions).filter(([txid]) => !removed.has(txid)),
    ),
    ...(chain.histories && { histories }),
  };
  return {
    ...unlinked,
    wallets: { ...otherWallets, liquid: remaining },
    chainData: liquid ? { ...otherChainData, liquid } : otherChainData,
  };
}
