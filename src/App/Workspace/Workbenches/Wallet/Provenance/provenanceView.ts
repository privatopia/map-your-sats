import type {
  ProvenanceCoin,
  ProvenanceResult,
} from '../../../../../Core/Workspace/Provenance/provenance';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import type { FiatRecords } from '../../../../../Core/Workspace/Annotations/fiat';
import type {
  PossibleOwnWallet,
  PossibleOwnWalletResult,
} from '../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import {
  unknownWalletId,
  unknownWalletName,
} from '../../../../../Core/Workspace/Annotations/ownWallets';
import {
  PROVENANCE_STATUS_GROUPS,
  provenanceStatusGroup,
  type ProvenanceStatusGroup,
} from '../../../../Controls/Display/provenanceStatus';
import { transactionBlockTime } from '../../../../Controls/Display/transactionTime';
import { transactionStatus } from '../../../../Controls/Display/transactionStatus';
import { bitcoinWalletViews } from '../../../../../Core/Workspace/Wallets/walletViews';

/** The sections of the Provenance workbench. */
export type ProvenanceSection =
  | 'overview'
  | 'inflows'
  | 'outflows'
  | 'payments'
  | 'coins'
  | 'combined'
  | 'sources'
  | 'accounts'
  | 'possible';

/** What Provenance rows read and how they hand edits to the workspace owner. */
export interface ProvenanceEditing {
  workspace: Workspace;
  result: ProvenanceResult;
  active: boolean;
  busy: boolean;
  onChange: (update: (workspace: Workspace) => Workspace, group?: string) => void;
  onNotice: (message: string) => void;
  onOpenRecord: (ids: string[], presentation: 'show' | 'inspect') => void;
  /** Suggested possible own wallets, for worklist hints. */
  possible?: PossibleOwnWalletResult;
  /** Confirms a deep search suggestion and loads its path transactions in one Undo step. */
  confirmWithPath?: (cluster: PossibleOwnWallet, name?: string) => boolean;
}

export function transactionDate(workspace: Pick<Workspace, 'chainData'>, txid: string): string {
  const transaction = workspace.chainData.transactions[txid];
  const liquid = transaction ? undefined : workspace.chainData.liquid?.transactions[txid];
  if (liquid) {
    const status = liquid.status;
    if (status?.kind === 'confirmed' && status.blocktime !== undefined)
      return new Date(status.blocktime * 1000).toISOString().slice(0, 10);
    return status?.kind === 'mempool' ? 'Unconfirmed' : 'Unknown date';
  }
  const time = transactionBlockTime(transaction);
  if (time) return time.compact.slice(0, 10);
  return transactionStatus(transaction).kind === 'mempool' ? 'Unconfirmed' : 'Unknown date';
}

export function walletNames(
  workspace: Pick<Workspace, 'wallets'> & {
    annotations: Pick<Workspace['annotations'], 'ownWallets'>;
  },
  ids: readonly string[],
) {
  return ids
    .map(
      (id) =>
        bitcoinWalletViews(workspace.wallets).find((wallet) => wallet.id === id)?.name ??
        workspace.wallets.liquid?.find((wallet) => wallet.id === id)?.name ??
        unknownWalletName(workspace.annotations.ownWallets, id) ??
        id,
    )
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

export interface WalletCoinTotals {
  walletId: string;
  totals: Record<ProvenanceStatusGroup, ProvenanceTotals>;
  valueSats: number;
  count: number;
}

/** Coin totals per wallet: every workspace wallet, then confirmed unknown wallets that hold
 * coins. A coin several wallets share counts in each of them. */
export function walletCoinTotals(
  workspace: Pick<Workspace, 'wallets'> & {
    annotations: Pick<Workspace['annotations'], 'ownWallets'>;
  },
  coins: readonly ProvenanceCoin[],
): WalletCoinTotals[] {
  const byWallet = new Map<string, ProvenanceCoin[]>();
  for (const coin of coins)
    for (const walletId of coin.walletIds) {
      const list = byWallet.get(walletId) ?? [];
      list.push(coin);
      byWallet.set(walletId, list);
    }
  const unknownIds = (workspace.annotations.ownWallets ?? [])
    .filter((decision) => decision.status === 'confirmed')
    .map(unknownWalletId)
    .filter((id) => byWallet.has(id));
  return [...bitcoinWalletViews(workspace.wallets).map((wallet) => wallet.id), ...unknownIds].map(
    (walletId) => {
      const walletCoins = byWallet.get(walletId) ?? [];
      return {
        walletId,
        totals: coinTotals(walletCoins),
        valueSats: walletCoins.reduce((sum, coin) => sum + coin.valueSats, 0),
        count: walletCoins.length,
      };
    },
  );
}

/** Whole-number share for display; a small non-zero share reads "<1%". */
export function sharePercent(part: number, total: number): string {
  if (!total || !part) return '0%';
  const percent = (part / total) * 100;
  if (percent < 1) return '<1%';
  if (percent > 99 && part < total) return '>99%';
  return `${Math.round(percent)}%`;
}

interface SourceHolding {
  count: number;
  /** Absent when a Bisq payout's split is unknown. */
  valueSats?: number;
}

/** Only an unspent Bisq payout has exact shares. Later spends carry the union as usual. */
export function heldBySource(
  result: Pick<ProvenanceResult, 'coins' | 'bridges'>,
): ReadonlyMap<string, SourceHolding> {
  const held = new Map<string, SourceHolding>();
  for (const coin of result.coins) {
    const split = result.bridges.get(coin.transactionId)?.bisqPurchase;
    const depositSources =
      split && split !== 'unknown' ? new Set(split.depositSourceIds) : undefined;
    for (const id of coin.sourceIds) {
      const total = held.get(id) ?? { count: 0, valueSats: 0 };
      total.count++;
      if (split === 'unknown') total.valueSats = undefined;
      else if (total.valueSats !== undefined) {
        if (!split) total.valueSats += coin.valueSats;
        else {
          if (split.purchaseSourceId === id) total.valueSats += split.purchaseSats;
          if (depositSources?.has(id)) total.valueSats += split.depositSats;
        }
      }
      held.set(id, total);
    }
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

/** EUR recorded as paid on inflows each source sent, as a plain sum where recorded. */
export function fiatPaidBySource(
  result: Pick<ProvenanceResult, 'transactions'> & Partial<Pick<ProvenanceResult, 'bridges'>>,
  records: FiatRecords,
): ReadonlyMap<string, { amount: number; count: number }> {
  const sums = new Map<string, { amount: number; count: number }>();
  for (const transaction of result.transactions.values()) {
    if (transaction.kind !== 'inflow') continue;
    const record = records[`tx:${transaction.transactionId}`];
    if (record?.amount === undefined || record.currency !== 'EUR') continue;
    // A purchase withdrawn from an own account was paid to that account, not to the sources
    // pooled in it.
    const ids = result.bridges?.has(transaction.transactionId)
      ? transaction.assignedSenderIds.map((id) => `party:${id}`)
      : transaction.senderSourceIds;
    for (const id of ids) {
      const sum = sums.get(id) ?? { amount: 0, count: 0 };
      sum.amount = Math.round((sum.amount + record.amount) * 100) / 100;
      sum.count++;
      sums.set(id, sum);
    }
  }
  return sums;
}

/** EUR recorded as received on sales (payments to outside addresses) each source funded. */
export function fiatReceivedBySource(
  result: Pick<ProvenanceResult, 'transactions'>,
  records: FiatRecords,
): ReadonlyMap<string, { amount: number; count: number }> {
  const sums = new Map<string, { amount: number; count: number }>();
  for (const transaction of result.transactions.values()) {
    if (!transaction.ownInputIds.length || !transaction.externalOutputs.some((out) => out.payable))
      continue;
    const record = records[`tx:${transaction.transactionId}`];
    if (record?.amount === undefined || record.currency !== 'EUR') continue;
    for (const id of transaction.senderSourceIds) {
      const sum = sums.get(id) ?? { amount: 0, count: 0 };
      sum.amount = Math.round((sum.amount + record.amount) * 100) / 100;
      sum.count++;
      sums.set(id, sum);
    }
  }
  return sums;
}

/**
 * Satoshis paid to these outputs, or undefined when a confidential Liquid output among them
 * hides its amount: such an output carries a value of 0 that must not be shown as a real zero.
 */
export function paidSats(
  outputs: readonly { valueSats: number; payable?: boolean; valueUnknown?: true }[],
): number | undefined {
  let sum = 0;
  for (const output of outputs) {
    if (output.payable === false) continue;
    if (output.valueUnknown) return undefined;
    sum += output.valueSats;
  }
  return sum;
}
