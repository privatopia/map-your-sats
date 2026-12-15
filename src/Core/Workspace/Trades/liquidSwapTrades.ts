import type { LiquidTransaction, LiquidTxOutput } from '../../ChainData/liquidTransaction';
import { detectLiquidSwap, type LiquidSwap } from '../../Liquid/swaps';
import { activeLiquidTransactions } from '../Provenance/activeTransactions';
import type { Workspace } from '../workspace';
import { withTradeRecords, type Trade } from './tradeRecords';
import { isLinkedTaxSource } from './taxSources';

/**
 * Liquid swaps in Buys & sells (owner decisions, 10 Dec 2026). A swap of L-BTC into EURx or
 * USDt is a sale of bitcoin at market value; a swap of EURx or USDt into L-BTC is a purchase of
 * bitcoin at market value, whose holding period starts on the swap day. Each is offered once as
 * a suggestion, and only the user's confirmation records it as a trade linked by `liquidTxid`.
 * Swaps are derived from the observed Liquid transactions, never stored.
 *
 * A trade confirmed from a swap stays tied to it when its Liquid transaction leaves the
 * workspace: the unlinked trade keeps the Liquid txid as `reportedTxid` (and no source), so a
 * swap that comes back is offered for relinking that trade, never as a second trade.
 */

type SwapWorkspace = Pick<Workspace, 'chainData' | 'wallets' | 'trades'>;

/** The `source` of a trade confirmed from a swap. Like an importer's source it lets the trade
 * enter German FIFO (`countsForTax`); its EUR value is a question with the market price as the
 * default answer, as for any buy or sale without one. */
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
  /** A trade the user confirmed for this swap earlier, unlinked when its Liquid transaction
   * left the workspace. Confirming the swap links that trade again. */
  unlinkedTradeId?: string;
}

export interface LiquidSwapSuggestions {
  /** Swaps of L-BTC into a stablecoin not recorded yet: each one suggested sale. */
  sales: LiquidSwapRecord[];
  /** Swaps of a stablecoin into L-BTC not recorded yet: each one suggested purchase. */
  purchases: LiquidSwapRecord[];
  /** Swaps whose earlier trade lost its link: confirming one links that trade again. */
  relinks: LiquidSwapRecord[];
  /** Liquid wallets whose scan is not complete. Their swaps are not listed until it is. */
  incompleteWalletIds: string[];
}

/** The trade kind a swap direction records; a swap between stablecoins records none. */
const kindFor = (direction: LiquidSwap['direction']) =>
  direction === 'from-bitcoin' ? 'sell' : direction === 'to-bitcoin' ? 'buy' : undefined;

/** The Liquid txid of a trade confirmed from a swap that lost its link
 * (`unlinkRemovedLiquidTrades`), or undefined. Only that unlink leaves a buy or sale with a
 * reported txid and no source: an import always sets its source. */
export function unlinkedLiquidSwapTxid(trade: Trade): string | undefined {
  return !trade.txid &&
    !trade.liquidTxid &&
    !trade.source &&
    trade.reportedTxid &&
    (trade.kind === 'buy' || trade.kind === 'sell')
    ? trade.reportedTxid
    : undefined;
}

/** A Liquid wallet whose history was read in full: scanned to its gap and no script's history
 * over the server's limit. Only then does a parent transaction missing from the loaded ones
 * prove an input foreign, which the swap rule relies on. */
const scanComplete = (wallet: NonNullable<Workspace['wallets']['liquid']>[number]) =>
  wallet.scanComplete === true && !wallet.historyLimitScripts?.length;

/** The Liquid wallets whose scan is not complete, whose swaps are not listed yet. */
export function incompleteLiquidWalletIds(workspace: Pick<Workspace, 'wallets'>): string[] {
  return (workspace.wallets.liquid ?? [])
    .filter((wallet) => !scanComplete(wallet))
    .map((wallet) => wallet.id);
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

/** The IDs of the loaded Liquid transactions that are active (`activeLiquidTransactions`): only
 * these are evidence for a swap trade. */
export function activeLiquidTxids(workspace: Pick<Workspace, 'chainData'>): ReadonlySet<string> {
  const liquid = workspace.chainData.liquid;
  if (!liquid) return new Set();
  return new Set(
    activeLiquidTransactions(liquid.transactions, workspace.chainData.transactions).keys(),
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
 * order (unconfirmed last). Only active Liquid transactions count, by the resolution provenance
 * uses (`activeLiquidTransactions`): one that left the chain (`inactive`), one replaced by a
 * conflicting spend that wins, and their descendants are no swaps, even while a stale wallet
 * history still lists them. A swap
 * the rule cannot decide (an own amount still blinded) is not listed: unknown is never guessed
 * into a trade. The rule takes an input whose parent is not loaded as foreign, which holds only
 * for wallets scanned in full: a transaction that touches a wallet whose scan is not complete
 * (`incompleteLiquidWalletIds`), or spends a parent not loaded while such a wallet exists, is
 * not listed until that scan completes.
 */
export function liquidSwaps(workspace: SwapWorkspace): LiquidSwapRecord[] {
  const liquid = workspace.chainData.liquid;
  if (!liquid || !workspace.wallets.liquid?.length) return [];
  const owners = liquidScripts(workspace);
  const isOwn = (script: string) => owners.has(script);
  const previous = previousOutputOf(liquid.transactions);
  const incomplete = new Set(incompleteLiquidWalletIds(workspace));
  const ownedBy = (script: string | undefined) =>
    script === undefined ? undefined : owners.get(script);
  const touchesIncomplete = (transaction: LiquidTransaction) =>
    incomplete.size > 0 &&
    (transaction.vout.some((output) => incomplete.has(ownedBy(output.scriptPubKey) ?? '')) ||
      transaction.vin.some((input) => {
        if (input.pegin) return false;
        const parent = previous(input.txid, input.vout);
        // A missing parent may be an own coin the unfinished scan has not loaded yet.
        return parent === undefined || incomplete.has(ownedBy(parent.scriptPubKey) ?? '');
      }));
  const entries = workspace.trades?.entries ?? [];
  const trades = new Map(
    entries.flatMap((trade) => (trade.liquidTxid ? [[trade.liquidTxid, trade.id] as const] : [])),
  );
  const unlinked = new Map<string, Trade>();
  for (const trade of entries) {
    const txid = unlinkedLiquidSwapTxid(trade);
    if (txid && !unlinked.has(txid)) unlinked.set(txid, trade);
  }
  const records: LiquidSwapRecord[] = [];
  for (const transaction of activeLiquidTransactions(
    liquid.transactions,
    workspace.chainData.transactions,
  ).values()) {
    if (touchesIncomplete(transaction)) continue;
    const swap = detectLiquidSwap(liquid.network, transaction, isOwn, previous);
    if (!swap) continue;
    const occurredAt = blockTimeOf(transaction);
    const tradeId = trades.get(transaction.txid);
    const earlier = tradeId ? undefined : unlinked.get(transaction.txid);
    const unlinkedTradeId =
      earlier && earlier.kind === kindFor(swap.direction) ? earlier.id : undefined;
    records.push({
      txid: transaction.txid,
      swap,
      ...(occurredAt && { occurredAt }),
      walletIds: spendingWallets(transaction, owners, previous),
      ...(tradeId && { tradeId }),
      ...(unlinkedTradeId && { unlinkedTradeId }),
    });
  }
  const time = (record: LiquidSwapRecord) =>
    record.occurredAt ? Date.parse(record.occurredAt) : Number.POSITIVE_INFINITY;
  return records.sort((a, b) => time(a) - time(b) || a.txid.localeCompare(b.txid));
}

/** Suggested sales (swaps out of L-BTC) and purchases (swaps into L-BTC) no trade records
 * yet, and swaps whose earlier trade waits to be linked again. A swap is in at most one list. */
export function liquidSwapSuggestions(workspace: SwapWorkspace): LiquidSwapSuggestions {
  const open = liquidSwaps(workspace).filter((record) => !record.tradeId);
  const fresh = open.filter((record) => !record.unlinkedTradeId);
  return {
    sales: fresh.filter((record) => record.swap.direction === 'from-bitcoin'),
    purchases: fresh.filter((record) => record.swap.direction === 'to-bitcoin'),
    relinks: open.filter((record) => record.unlinkedTradeId),
    incompleteWalletIds: incompleteLiquidWalletIds(workspace),
  };
}

function confirmLiquidSwapTrade<T extends SwapWorkspace>(
  workspace: T,
  txid: string,
  kind: 'buy' | 'sell',
  id: string,
): T {
  const record = liquidSwaps(workspace).find((entry) => entry.txid === txid);
  if (!record || kindFor(record.swap.direction) !== kind)
    throw new Error(
      kind === 'sell'
        ? 'This Liquid transaction is not a swap of L-BTC into a stablecoin.'
        : 'This Liquid transaction is not a swap of a stablecoin into L-BTC.',
    );
  if (record.tradeId)
    throw new Error(
      kind === 'sell'
        ? 'This swap is already recorded as a sale.'
        : 'This swap is already recorded as a purchase.',
    );
  const records = workspace.trades ?? { entries: [] };
  if (record.unlinkedTradeId) {
    // The earlier trade, with every answer the user gave it, links to the swap again.
    const entries = records.entries.map((trade) => {
      if (trade.id !== record.unlinkedTradeId) return trade;
      const { reportedTxid: _reported, ...rest } = trade;
      return {
        ...rest,
        ...(rest.occurredAt === undefined &&
          record.occurredAt && { occurredAt: record.occurredAt }),
        liquidTxid: txid,
        source: LIQUID_SWAP_SOURCE,
      } satisfies Trade;
    });
    return withTradeRecords(workspace, { ...records, entries });
  }
  const amount = kind === 'sell' ? record.swap.sent.amount : record.swap.received.amount;
  const trade: Trade = {
    id,
    kind,
    sats: amount,
    ...(record.occurredAt && { occurredAt: record.occurredAt }),
    liquidTxid: txid,
    source: LIQUID_SWAP_SOURCE,
  };
  return withTradeRecords(workspace, { ...records, entries: [...records.entries, trade] });
}

/**
 * Record the suggested sale of a swap out of L-BTC, as the user confirmed it: kind `sell`, the
 * L-BTC the wallets gave (the network fee they paid included, so the fee is part of the sale),
 * the swap's block time, linked by `liquidTxid`. It carries no EUR value, so the
 * ledger asks for one and German FIFO values it at the market price until the user answers.
 * When an earlier sale of this swap lost its link, that sale is linked again instead (`id` is
 * then unused), so the swap never carries two trades. One undoable edit; throws when the
 * transaction is no such swap or already has a trade.
 */
export function confirmLiquidSwapSale<T extends SwapWorkspace>(
  workspace: T,
  txid: string,
  id: string = crypto.randomUUID(),
): T {
  return confirmLiquidSwapTrade(workspace, txid, 'sell', id);
}

/**
 * Record the suggested purchase of a swap into L-BTC, as the user confirmed it: kind `buy`, the
 * L-BTC the wallets received net of what they put in (so an L-BTC network fee they paid is
 * already deducted), the swap's block time as the acquisition date that starts the holding
 * period, linked by `liquidTxid`. It carries no EUR value, so the ledger asks for one and
 * German FIFO values it at the market price until the user answers. Relinks an earlier
 * purchase of this swap like `confirmLiquidSwapSale`. One undoable edit; throws when the
 * transaction is no such swap or already has a trade.
 */
export function confirmLiquidSwapPurchase<T extends SwapWorkspace>(
  workspace: T,
  txid: string,
  id: string = crypto.randomUUID(),
): T {
  return confirmLiquidSwapTrade(workspace, txid, 'buy', id);
}

/**
 * Trades after the Liquid transactions `removed` reports leave the workspace (a reorg, a
 * replaced transaction or a removed wallet). A trade loses its link and keeps its kind, amount
 * and date, so the ledger asks for it again. A buy or sale confirmed from a swap also loses its
 * swap source: without the swap it counts as entered by hand, which stays in the ledger but no
 * longer enters German FIFO. It keeps the Liquid txid as `reportedTxid`, so a swap that comes
 * back is offered for relinking it (`relinks`) and never suggested as a second trade. Pass the
 * workspace before the transactions are removed, so an unconfirmed date can still be read.
 * A trade whose source counts only with its link (`isLinkedTaxSource`) loses that source too.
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
    const fromSwap = source === LIQUID_SWAP_SOURCE;
    return {
      ...rest,
      // A source that counts only with its link (a matched outside payment) goes too.
      ...(source !== undefined && !fromSwap && !isLinkedTaxSource(source) && { source }),
      ...(fromSwap && { reportedTxid: liquidTxid }),
      ...(occurredAt && { occurredAt }),
    } satisfies Trade;
  });
  return withTradeRecords(workspace, { ...records, entries });
}
