import { classifyLiquidAsset, type LiquidKnownAsset } from '../../Liquid/assets';
import type { LiquidTransaction } from '../../ChainData/liquidTransaction';
import type { LiquidChainData } from '../chainData';
import type { LiquidWallet } from './wallets';

/**
 * Balances of a Liquid wallet per asset, from its own outputs that are explicit or unblinded.
 *
 * Only transactions listed in the current histories of the wallet's scripts count, so a
 * replaced or reorganized-away transaction drops out without being deleted. An own output is
 * unspent unless one of those transactions spends it. Unknown is never zero: an own output
 * that stayed blinded, an unblinded amount too large to hold exactly, a listed transaction
 * that is not loaded, or a script whose history was not read all make the balance incomplete.
 */

const KNOWN_ORDER: readonly LiquidKnownAsset['ticker'][] = ['L-BTC', 'EURx', 'USDt'];

export interface LiquidAssetBalance {
  /** Asset ID, lowercase hex. */
  asset: string;
  /** The known asset (L-BTC, EURx, USDt) or undefined for any other asset. */
  known?: LiquidKnownAsset;
  /** Base units in confirmed unspent own outputs. */
  confirmed: bigint;
  /** Base units in unspent own outputs of mempool transactions. */
  unconfirmed: bigint;
  /** Unspent own outputs of this asset. */
  outputs: number;
}

export interface LiquidWalletBalance {
  walletId: string;
  /** Known assets first in their list order, then other assets by ID. */
  assets: LiquidAssetBalance[];
  /** Unspent own outputs whose asset or amount is unknown. */
  unknownOutputs: number;
  /** Listed transactions that are not loaded. */
  missingTransactions: number;
  /** Every own output is known and every listed transaction is loaded and readable. */
  complete: boolean;
}

/** Transactions of a wallet as its scripts' current histories list them. */
export function liquidWalletTransactions(
  wallet: Pick<LiquidWallet, 'addresses'>,
  chain: LiquidChainData | undefined,
): { transactions: LiquidTransaction[]; missing: string[] } {
  const ids = new Set<string>();
  for (const address of wallet.addresses)
    for (const entry of chain?.histories?.[address.scripthash]?.history ?? [])
      ids.add(entry.tx_hash);
  const transactions: LiquidTransaction[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const transaction = chain?.transactions[id];
    if (transaction && transaction.status?.kind !== 'inactive') transactions.push(transaction);
    else if (!transaction) missing.push(id);
  }
  return { transactions, missing };
}

export function liquidWalletBalance(
  wallet: LiquidWallet,
  chain: LiquidChainData | undefined,
): LiquidWalletBalance {
  const own = new Set(wallet.addresses.map((address) => address.scriptPubKey));
  const { transactions, missing } = liquidWalletTransactions(wallet, chain);
  const spent = new Set(
    transactions.flatMap((transaction) =>
      transaction.vin.map((input) => `${input.txid}:${input.vout}`),
    ),
  );
  const byAsset = new Map<string, LiquidAssetBalance>();
  let unknownOutputs = 0;
  for (const transaction of transactions) {
    const confirmed = transaction.status?.kind === 'confirmed';
    for (const output of transaction.vout) {
      if (output.kind === 'fee' || !output.scriptPubKey || !own.has(output.scriptPubKey)) continue;
      if (spent.has(`${transaction.txid}:${output.n}`)) continue;
      if (output.kind === 'blinded' || output.asset === undefined || output.amount === undefined) {
        unknownOutputs++;
        continue;
      }
      let entry = byAsset.get(output.asset);
      if (!entry) {
        const match = classifyLiquidAsset(chain!.network, output.asset);
        entry = {
          asset: output.asset,
          ...(match.kind === 'known' && { known: match.asset }),
          confirmed: 0n,
          unconfirmed: 0n,
          outputs: 0,
        };
        byAsset.set(output.asset, entry);
      }
      if (confirmed) entry.confirmed += BigInt(output.amount);
      else entry.unconfirmed += BigInt(output.amount);
      entry.outputs++;
    }
  }
  const order = (balance: LiquidAssetBalance) =>
    balance.known ? KNOWN_ORDER.indexOf(balance.known.ticker) : KNOWN_ORDER.length;
  const assets = [...byAsset.values()].sort(
    (a, b) => order(a) - order(b) || a.asset.localeCompare(b.asset),
  );
  return {
    walletId: wallet.id,
    assets,
    unknownOutputs,
    missingTransactions: missing.length,
    complete:
      unknownOutputs === 0 &&
      missing.length === 0 &&
      !wallet.historyLimitScripts?.length &&
      wallet.scanComplete === true,
  };
}

/** Balances of every Liquid wallet of a workspace. */
export function liquidWalletBalances(
  wallets: readonly LiquidWallet[] | undefined,
  chain: LiquidChainData | undefined,
): LiquidWalletBalance[] {
  return (wallets ?? []).map((wallet) => liquidWalletBalance(wallet, chain));
}
