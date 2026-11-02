import type { Workspace } from '../workspace';
import type { TradeDraft } from './tradeDraft';
import { findDuplicates, type TradeDraftIdentity } from './import/registry';
import { parseTradeRecords, withTradeRecords, type Trade } from './tradeRecords';

/**
 * The entry point for importers: persist drafts the user reviewed as trades, in one undoable
 * update. Duplicates follow `findDuplicates`: the same source and venue reference, or for rows
 * without one the same source, kind, time and amount, as an imported trade or an earlier draft
 * of the batch. They are skipped unless `keepDuplicates` says the user chose them anyway. A draft the trade rules
 * reject is reported with the reason instead of failing the whole batch.
 */

/** Where the drafts belong; every field is optional and applies to every draft. */
export interface TradeDraftTarget {
  /** Venue account the export comes from (Kraken, Bitpanda, ...). */
  accountId?: string;
  /** Own wallet, for drafts that describe on-chain trades without an account. */
  walletId?: string;
  counterpartyId?: string;
  paymentAccountId?: string;
}

export interface TradeDraftResult<T> {
  workspace: T;
  added: Trade[];
  duplicates: TradeDraft[];
  rejected: { draft: TradeDraft; reason: string }[];
}

/**
 * Imported trades as the importers identify them, for `findDuplicates`
 * (`import/registry.ts`), the one duplicate rule shared by the import preview and this entry
 * point. Trades entered by hand have no source and never count as duplicates.
 */
export function ledgerTradeIdentities(workspace: Pick<Workspace, 'trades'>): TradeDraftIdentity[] {
  return (workspace.trades?.entries ?? []).flatMap((trade) =>
    trade.source && trade.kind && trade.occurredAt && trade.sats !== undefined
      ? [
          {
            source: trade.source,
            kind: trade.kind,
            occurredAt: trade.occurredAt,
            sats: trade.sats,
            ...(trade.externalRef && { externalRef: trade.externalRef }),
          },
        ]
      : [],
  );
}

/** A draft as a trade; `id` is generated unless given (tests pass fixed IDs). */
export function tradeFromDraft(
  draft: TradeDraft,
  target: TradeDraftTarget,
  id: string = crypto.randomUUID(),
): Trade {
  const fee =
    draft.feeAmount !== undefined && draft.feeCurrency
      ? {
          feeAmount:
            draft.feeCurrency === 'BTC'
              ? Math.round(draft.feeAmount)
              : Math.round(draft.feeAmount * 100) / 100,
          feeCurrency: draft.feeCurrency,
        }
      : {};
  const trade: Trade = {
    id,
    kind: draft.kind,
    occurredAt: draft.occurredAt,
    sats: draft.sats,
    ...(draft.fiatAmount !== undefined && {
      fiatAmount: Math.round(draft.fiatAmount * 100) / 100,
      fiatCurrency: draft.fiatCurrency ?? 'EUR',
    }),
    ...fee,
    ...(draft.externalRef?.trim() && { externalRef: draft.externalRef.trim().slice(0, 200) }),
    ...(draft.note?.trim() && { note: draft.note.trim().slice(0, 1000) }),
    ...(draft.address?.trim() && { address: draft.address.trim() }),
    ...(draft.txid &&
      /^[0-9a-f]{64}$/i.test(draft.txid) && { reportedTxid: draft.txid.toLowerCase() }),
    source: draft.source,
    ...(target.accountId && { accountId: target.accountId }),
    ...(target.walletId && { walletId: target.walletId }),
    ...(target.counterpartyId && { counterpartyId: target.counterpartyId }),
    ...(target.paymentAccountId && { paymentAccountId: target.paymentAccountId }),
  };
  return trade;
}

export function addTradeDrafts<T extends Pick<Workspace, 'trades'>>(
  workspace: T,
  drafts: readonly TradeDraft[],
  target: TradeDraftTarget = {},
  options: {
    /** The user reviewed the drafts and chose flagged duplicates on purpose. */
    keepDuplicates?: boolean;
    createId?: () => string;
  } = {},
): TradeDraftResult<T> {
  const records = workspace.trades ?? { entries: [] };
  const createId = options.createId ?? (() => crypto.randomUUID());
  const flagged = options.keepDuplicates
    ? drafts.map(() => false)
    : findDuplicates(drafts, ledgerTradeIdentities(workspace));
  const duplicates = new Set(drafts.filter((_, index) => flagged[index]));
  const added: Trade[] = [];
  const rejected: TradeDraftResult<T>['rejected'] = [];
  for (const draft of drafts) {
    if (duplicates.has(draft)) continue;
    const trade = tradeFromDraft(draft, target, createId());
    try {
      // Each row alone against the record rules; the whole set is checked once when saved.
      parseTradeRecords({ ...records, entries: [trade] });
      added.push(trade);
    } catch (cause) {
      rejected.push({
        draft,
        reason:
          cause instanceof Error && !cause.message.startsWith('[')
            ? cause.message
            : 'The row has a value the ledger does not accept.',
      });
    }
  }
  return {
    workspace: added.length
      ? withTradeRecords(workspace, { ...records, entries: [...records.entries, ...added] })
      : workspace,
    added,
    duplicates: drafts.filter((draft) => duplicates.has(draft)),
    rejected,
  };
}
