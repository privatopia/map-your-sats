import type { Workspace } from '../workspace';
import type { TradeDraft } from './tradeDraft';
import { parseTradeRecords, withTradeRecords, type Trade } from './tradeRecords';

/**
 * The entry point for importers: persist drafts the user reviewed as trades, in one undoable
 * update. A draft whose source and external reference (and kind) match an existing trade, or
 * an earlier draft of the same batch, is a duplicate and is skipped. A draft the trade rules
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

const duplicateKey = (
  source: string | undefined,
  ref: string | undefined,
  kind: string | undefined,
) => (source && ref ? `${source}\u0000${ref}\u0000${kind ?? ''}` : undefined);

/** Drafts that would be skipped as duplicates, for the import review before persisting. */
export function findDuplicateDrafts(
  workspace: Pick<Workspace, 'trades'>,
  drafts: readonly TradeDraft[],
): Set<TradeDraft> {
  const seen = new Set(
    (workspace.trades?.entries ?? []).flatMap((trade) => {
      const key = duplicateKey(trade.source, trade.externalRef, trade.kind);
      return key ? [key] : [];
    }),
  );
  const duplicates = new Set<TradeDraft>();
  for (const draft of drafts) {
    const key = duplicateKey(draft.source, draft.externalRef?.trim(), draft.kind);
    if (!key) continue;
    if (seen.has(key)) duplicates.add(draft);
    else seen.add(key);
  }
  return duplicates;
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
  createId: () => string = () => crypto.randomUUID(),
): TradeDraftResult<T> {
  const records = workspace.trades ?? { entries: [] };
  const duplicates = findDuplicateDrafts(workspace, drafts);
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
