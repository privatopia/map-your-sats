import type { LiquidTransaction, LiquidTxOutput } from '../../ChainData/liquidTransaction';
import { detectLiquidSwap, type LiquidSwap } from '../../Liquid/swaps';
import type { Workspace } from '../workspace';
import { withTradeRecords, type Trade } from './tradeRecords';

/**
 * Liquid swaps in Buys & sells. A swap of L-BTC into EURx or USDt is a sale of bitcoin at
 * market value (owner decision, 10 Dec 2026): it is offered as a suggested sale, and only the
 * user's confirmation records it as a trade linked by `liquidTxid`. The reverse swap, a
 * stablecoin into L-BTC, has no tax rule yet: it is listed as a hint and never proposed as a
 * trade. Swaps are derived from the observed Liquid transactions, never stored.
 */

type SwapWorkspace = Pick<Workspace, 'chainData' | 'wallets' | 'trades'>;

/** The `source` of a sale confirmed from a swap. Like an importer's source it lets the sale
 * enter German FIFO (`countsForTax`); its EUR value is a question with the market price as the
 * default answer, as for any sale without one. */
export const LIQUID_SWAP_SOURCE = 'liquid-swap';

/** A swap seen in the user's Liquid wallets, with the facts Buys & sells shows for it. */
export interface LiquidSwapRecord {
  txid: string;
  swap: LiquidSwap;
  /** The swap's block time; absent while unconfirmed. */
  occurredAt?: string;
  /** Own Liquid wallets whose coins the swap spent. */
  walletIds: string[];
  /** The trade that records the swap, if the user confirmed one. */
  tradeId?: string;
}

export interface LiquidSwapSuggestions {
  /** Swaps of L-BTC into a stablecoin not recorded yet: each one suggested sale. */
  sales: LiquidSwapRecord[];
  /** Swaps of a stablecoin into L-BTC. Recorded for information only; no trade is proposed
   * while their tax treatment is open. */
  reverse: LiquidSwapRecord[];
}

function liquidScripts(workspace: Pick<Workspace, 'wallets'>): Map<string, string> {
  const owners = new Map<string, string>();
  for (const wallet of workspace.wallets.liquid ?? [])
    for (const address of wallet.addresses) owners.set(address.scriptPubKey, wallet.id);
  return owners;
}

function previousOutputOf(transactions: Record<string, LiquidTransaction>) {
  return (txid: string, vout: number): LiquidTxOutput | undefined =>
    transactions[txid]?.vout.find((output) => output.n === vout);
}

const blockTimeOf = (transaction: LiquidTransaction | undefined) =>
  transaction?.status?.kind === 'confirmed' && transaction.status.blocktime !== undefined
    ? new Date(transaction.status.blocktime * 1000).toISOString()
    : undefined;

function spendingWallets(
  transaction: LiquidTransaction,
  owners: Map<string, string>,
  previous: ReturnType<typeof previousOutputOf>,
): string[] {
  const ids = new Set<string>();
  for (const input of transaction.vin) {
    const script = previous(input.txid, input.vout)?.scriptPubKey;
    const owner = script === undefined ? undefined : owners.get(script);
    if (owner) ids.add(owner);
  }
  return [...ids];
}

/** The own Liquid wallets whose outputs a loaded Liquid transaction spends. */
export function liquidSpendingWalletIds(
  workspace: Pick<Workspace, 'chainData' | 'wallets'>,
  txid: string,
): string[] {
  const liquid = workspace.chainData.liquid;
  const transaction = liquid?.transactions[txid];
  if (!liquid || !transaction) return [];
  return spendingWallets(
    transaction,
    liquidScripts(workspace),
    previousOutputOf(liquid.transactions),
  );
}

/** The block time of a loaded Liquid transaction, as a trade date; absent while unconfirmed. */
export function liquidTransactionTime(
  workspace: Pick<Workspace, 'chainData'>,
  txid: string,
): string | undefined {
  return blockTimeOf(workspace.chainData.liquid?.transactions[txid]);
}

/**
 * Every swap in the loaded Liquid transactions, over all own Liquid wallets together, in time
 * order (unconfirmed last). A transaction that left the chain (`inactive`) is no swap. A swap
 * the rule cannot decide (an own amount still blinded, a previous transaction not loaded) is
 * not listed: unknown is never guessed into a sale.
 */
export function liquidSwaps(workspace: SwapWorkspace): LiquidSwapRecord[] {
  const liquid = workspace.chainData.liquid;
  if (!liquid || !workspace.wallets.liquid?.length) return [];
  const owners = liquidScripts(workspace);
  const isOwn = (script: string) => owners.has(script);
  const previous = previousOutputOf(liquid.transactions);
  const trades = new Map(
    (workspace.trades?.entries ?? []).flatMap((trade) =>
      trade.liquidTxid ? [[trade.liquidTxid, trade.id] as const] : [],
    ),
  );
  const records: LiquidSwapRecord[] = [];
  for (const transaction of Object.values(liquid.transactions)) {
    if (transaction.status?.kind === 'inactive') continue;
    const swap = detectLiquidSwap(liquid.network, transaction, isOwn, previous);
    if (!swap) continue;
    const occurredAt = blockTimeOf(transaction);
    const tradeId = trades.get(transaction.txid);
    records.push({
      txid: transaction.txid,
      swap,
      ...(occurredAt && { occurredAt }),
      walletIds: spendingWallets(transaction, owners, previous),
      ...(tradeId && { tradeId }),
    });
  }
  const time = (record: LiquidSwapRecord) =>
    record.occurredAt ? Date.parse(record.occurredAt) : Number.POSITIVE_INFINITY;
  return records.sort((a, b) => time(a) - time(b) || a.txid.localeCompare(b.txid));
}

/** Suggested sales (swaps out of L-BTC no trade records yet) and reverse swaps for a hint. */
export function liquidSwapSuggestions(workspace: SwapWorkspace): LiquidSwapSuggestions {
  const swaps = liquidSwaps(workspace);
  return {
    sales: swaps.filter((record) => record.swap.direction === 'from-bitcoin' && !record.tradeId),
    reverse: swaps.filter((record) => record.swap.direction === 'to-bitcoin'),
  };
}

/**
 * Record the suggested sale of a swap out of L-BTC, as the user confirmed it: kind `sell`, the
 * L-BTC the wallets gave (the network fee they paid included, so the fee is part of the sale),
 * the swap's block time, linked by `liquidTxid`. It carries no EUR value, so the
 * ledger asks for one and German FIFO values it at the market price until the user answers.
 * One undoable edit; throws when the transaction is no such swap or already has a trade.
 */
export function confirmLiquidSwapSale<T extends SwapWorkspace>(
  workspace: T,
  txid: string,
  id: string = crypto.randomUUID(),
): T {
  const record = liquidSwaps(workspace).find((entry) => entry.txid === txid);
  if (!record || record.swap.direction !== 'from-bitcoin')
    throw new Error('This Liquid transaction is not a swap of L-BTC into a stablecoin.');
  if (record.tradeId) throw new Error('This swap is already recorded as a sale.');
  const records = workspace.trades ?? { entries: [] };
  const trade: Trade = {
    id,
    kind: 'sell',
    sats: record.swap.sent.amount,
    ...(record.occurredAt && { occurredAt: record.occurredAt }),
    liquidTxid: txid,
    source: LIQUID_SWAP_SOURCE,
  };
  return withTradeRecords(workspace, { ...records, entries: [...records.entries, trade] });
}

/**
 * Trades after the Liquid transactions `removed` reports leave the workspace (a reorg, a
 * replaced transaction or a removed wallet). A trade loses its link and keeps its kind, amount
 * and date, so the ledger asks for it again. A sale confirmed from a swap also loses its swap
 * source: without the swap it is a sale entered by hand, which stays in the ledger but no
 * longer enters German FIFO until the user records it again. Pass the workspace before the
 * transactions are removed, so an unconfirmed date can still be read.
 */
export function unlinkRemovedLiquidTrades<T extends SwapWorkspace>(
  workspace: T,
  removed: (txid: string) => boolean,
): T {
  const records = workspace.trades;
  if (!records?.entries.some((trade) => trade.liquidTxid && removed(trade.liquidTxid)))
    return workspace;
  const entries = records.entries.map((trade) => {
    if (!trade.liquidTxid || !removed(trade.liquidTxid)) return trade;
    const { liquidTxid, source, ...rest } = trade;
    const occurredAt = trade.occurredAt ?? liquidTransactionTime(workspace, liquidTxid);
    return {
      ...rest,
      ...(source !== undefined && source !== LIQUID_SWAP_SOURCE && { source }),
      ...(occurredAt && { occurredAt }),
    } satisfies Trade;
  });
  return withTradeRecords(workspace, { ...records, entries });
}
