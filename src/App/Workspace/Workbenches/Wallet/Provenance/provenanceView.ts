import type {
  ProvenanceCoin,
  ProvenanceResult,
} from '../../../../../Core/Workspace/Provenance/provenance';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import {
  PROVENANCE_STATUS_GROUPS,
  provenanceStatusGroup,
  type ProvenanceStatusGroup,
} from '../../../../Controls/Display/provenanceStatus';
import { transactionBlockTime } from '../../../../Controls/Display/transactionTime';
import { transactionStatus } from '../../../../Controls/Display/transactionStatus';

export function transactionDate(workspace: Pick<Workspace, 'chainData'>, txid: string): string {
  const transaction = workspace.chainData.transactions[txid];
  const time = transactionBlockTime(transaction);
  if (time) return time.compact.slice(0, 10);
  return transactionStatus(transaction).kind === 'mempool' ? 'Unconfirmed' : 'Unknown date';
}

export function walletNames(workspace: Pick<Workspace, 'wallets'>, ids: readonly string[]) {
  return ids
    .map((id) => workspace.wallets.definitions.find((wallet) => wallet.id === id)?.name ?? id)
    .join(', ');
}

export function sourceNames(result: Pick<ProvenanceResult, 'sources'>, ids: readonly string[]) {
  return ids.map((id) => result.sources.get(id)?.name ?? id);
}

export function counterpartyName(workspace: Pick<Workspace, 'annotations'>, id: string) {
  return workspace.annotations.entities[`party:${id}`]?.label.trim() || 'Unnamed counterparty';
}

export interface ProvenanceTotals {
  count: number;
  valueSats: number;
}

export function coinTotals(
  coins: readonly ProvenanceCoin[],
): Record<ProvenanceStatusGroup, ProvenanceTotals> {
  const totals = Object.fromEntries(
    PROVENANCE_STATUS_GROUPS.map((group) => [group, { count: 0, valueSats: 0 }]),
  ) as Record<ProvenanceStatusGroup, ProvenanceTotals>;
  for (const coin of coins) {
    const total = totals[provenanceStatusGroup(coin.status)];
    total.count++;
    total.valueSats += coin.valueSats;
  }
  return totals;
}

/** Value and number of current coins carrying each source. */
export function heldBySource(
  coins: readonly ProvenanceCoin[],
): ReadonlyMap<string, ProvenanceTotals> {
  const held = new Map<string, ProvenanceTotals>();
  for (const coin of coins)
    for (const id of coin.sourceIds) {
      const total = held.get(id) ?? { count: 0, valueSats: 0 };
      total.count++;
      total.valueSats += coin.valueSats;
      held.set(id, total);
    }
  return held;
}

/** Labelled / total counts for the two worklists. Coinbase receipts need no sender. */
export function worklistProgress(result: ProvenanceResult) {
  let inflows = 0;
  let outflows = 0;
  for (const transaction of result.transactions.values()) {
    if (transaction.kind === 'inflow' && !transaction.coinbase) inflows++;
    if (transaction.ownInputIds.length && transaction.externalOutputs.some((out) => out.payable))
      outflows++;
  }
  return {
    inflows: { total: inflows, done: inflows - result.worklists.inflows.length },
    outflows: { total: outflows, done: outflows - result.worklists.outflows.length },
  };
}
