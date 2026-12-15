import { isFiatMovement, isBtcCredit } from './tradeKinds';
import { outputAddress } from '../../Bitcoin';
import type { ProvenanceResult, TransactionProvenance } from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { paidSats, receivedSats, type LedgerRow } from './ledger';
import { BISQ_SOURCE, isTransactionTrade } from './tradeRecords';
import { unlinkedLiquidSwapTxid } from './liquidSwapTrades';

/**
 * Suggestions for the transaction a trade belongs to: a withdrawal's inflow, a deposit's
 * payment, or the inflow or payment of a buy or sell made outside a venue. The user confirms
 * every link (`linkTradeToTransaction`); nothing here links by itself.
 */

/** Relative tolerance of an amount match, and the time window after the trade. */
export const MATCH_AMOUNT_TOLERANCE = 0.005;
export const MATCH_WINDOW = { beforeMs: 60 * 60 * 1000, afterMs: 72 * 60 * 60 * 1000 };

export type MatchReason = 'txid' | 'address' | 'amount' | 'time';

export interface TradeMatch {
  txid: string;
  /** BTC the transaction moved in the trade's direction. */
  sats: number;
  time?: number;
  reasons: MatchReason[];
  /** Higher is better: a reported txid, then the address, then amount within the window. */
  score: number;
}

const SCORES: Record<MatchReason, number> = { txid: 100, address: 40, amount: 20, time: 10 };

/** Own inputs less own outputs of a transaction; undefined when an own input is not known. */
function ownContribution(
  provenance: ProvenanceResult,
  transaction: TransactionProvenance,
): number | undefined {
  let sats = 0;
  for (const id of transaction.ownInputIds) {
    const input = provenance.outputs.get(id);
    if (!input) return undefined;
    sats += input.valueSats;
  }
  for (const id of transaction.ownOutputIds) sats -= provenance.outputs.get(id)?.valueSats ?? 0;
  return sats > 0 ? sats : undefined;
}

export function suggestTradeMatches(
  workspace: Pick<Workspace, 'network' | 'chainData' | 'trades'>,
  provenance: ProvenanceResult,
  row: LedgerRow,
  limit = 8,
): TradeMatch[] {
  // A trade recording a Liquid transaction is linked already, on the other chain; one that
  // lost its Liquid link waits for its swap to come back.
  if (
    !row.kind ||
    isFiatMovement(row.kind) ||
    isBtcCredit(row.kind) ||
    row.kind === 'fee' ||
    row.trade.liquidTxid ||
    unlinkedLiquidSwapTxid(row.trade)
  )
    return [];
  const incoming = row.kind === 'buy' || row.kind === 'withdrawal';
  // Transactions another trade already uses the same way are left out.
  const taken = new Set(
    (workspace.trades?.entries ?? []).flatMap((trade) =>
      trade.txid &&
      trade.id !== row.id &&
      (isTransactionTrade(trade)
        ? row.kind === 'buy' || row.kind === 'sell'
        : trade.kind === row.kind)
        ? [trade.txid]
        : [],
    ),
  );
  const expected = row.sats;
  const fee = row.feeSats ?? 0;
  const matches: TradeMatch[] = [];
  for (const transaction of provenance.transactions.values()) {
    // A trade's `txid` is a Bitcoin transaction: Liquid ones are never its link.
    if (transaction.chain === 'liquid') continue;
    if (taken.has(transaction.transactionId) || transaction.transactionId === row.trade.txid)
      continue;
    // A sale an import reported on a transaction with inputs of both traders (a Bisq 1 deposit
    // transaction) is that transaction: the seller paid in their own inputs less their change.
    const reportedDeposit =
      row.kind === 'sell' &&
      row.trade.source === BISQ_SOURCE &&
      transaction.kind === 'mixed' &&
      row.trade.reportedTxid === transaction.transactionId;
    if (
      !reportedDeposit &&
      (incoming ? transaction.kind !== 'inflow' : transaction.kind !== 'outflow')
    )
      continue;
    const sats = reportedDeposit
      ? ownContribution(provenance, transaction)
      : incoming
        ? receivedSats(provenance, transaction)
        : paidSats(transaction);
    if (!sats) continue;
    const blockTime =
      workspace.chainData.transactions[transaction.transactionId]?.status?.blocktime;
    const time = blockTime === undefined ? undefined : blockTime * 1000;
    const reasons: MatchReason[] = [];
    if (row.trade.reportedTxid === transaction.transactionId) reasons.push('txid');
    if (row.trade.address) {
      const chain = workspace.chainData.transactions[transaction.transactionId];
      const outputs = incoming
        ? transaction.ownOutputIds.map((id) => Number(id.split(':')[2]))
        : transaction.externalOutputs.map((output) => output.vout);
      if (
        chain?.vout.some(
          (output) =>
            outputs.includes(output.n) &&
            outputAddress(output)?.toLowerCase() === row.trade.address!.toLowerCase(),
        )
      )
        reasons.push('address');
    }
    const close = (target: number) =>
      target > 0 && Math.abs(sats - target) <= target * MATCH_AMOUNT_TOLERANCE;
    // A venue may pay a withdrawal fee on top or take it from the amount.
    if (expected !== undefined && (close(expected) || (fee > 0 && close(expected - fee))))
      reasons.push('amount');
    if (
      row.time !== undefined &&
      time !== undefined &&
      time >= row.time - MATCH_WINDOW.beforeMs &&
      time <= row.time + MATCH_WINDOW.afterMs
    )
      reasons.push('time');
    // A match needs a reported txid, the address, or the amount inside the time window.
    const strong =
      reasons.includes('txid') ||
      reasons.includes('address') ||
      (reasons.includes('amount') && (reasons.includes('time') || row.time === undefined));
    if (!strong) continue;
    matches.push({
      txid: transaction.transactionId,
      sats,
      time,
      reasons,
      score: reasons.reduce((sum, reason) => sum + SCORES[reason], 0),
    });
  }
  return matches
    .sort(
      (a, b) =>
        b.score - a.score ||
        Math.abs((a.time ?? 0) - (row.time ?? 0)) - Math.abs((b.time ?? 0) - (row.time ?? 0)) ||
        a.txid.localeCompare(b.txid),
    )
    .slice(0, limit);
}
