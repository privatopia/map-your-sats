import type { ProvenanceClass } from '../Provenance/provenanceTags';
import type { Workspace } from '../workspace';
import type { TradeDraft } from './tradeDraft';
import { applyImportLinks, type ImportLinks, type TradeDraftTarget } from './import/entityLinks';
import { findDuplicates, type TradeDraftIdentity } from './import/registry';
import { saveImportTemplate, type ImportTemplateInput } from './import/templates';
import { MAX_PREMIUM_PERCENT, MIN_PREMIUM_PERCENT } from '../Annotations/fiat';
import { parseTradeRecords, withTradeRecords, type Trade } from './tradeRecords';

/**
 * The entry point for importers: persist drafts the user reviewed as trades, in one undoable
 * update. Duplicates follow `findDuplicates`: the same source and venue reference, or for rows
 * without one the same source, kind, time and amount, as an imported trade or an earlier draft
 * of the batch. They are skipped unless `keepDuplicates` says the user chose them anyway. A draft the trade rules
 * reject is reported with the reason instead of failing the whole batch.
 */

export type { TradeDraftTarget };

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
    ...(draft.premiumPercent !== undefined &&
      draft.fiatAmount !== undefined &&
      draft.premiumPercent >= MIN_PREMIUM_PERCENT &&
      draft.premiumPercent <= MAX_PREMIUM_PERCENT && { premiumPercent: draft.premiumPercent }),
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
    /** Per-draft targets, parallel to `drafts`, used instead of `target`. */
    targets?: readonly TradeDraftTarget[];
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
  for (const [index, draft] of drafts.entries()) {
    if (duplicates.has(draft)) continue;
    const trade = tradeFromDraft(draft, options.targets?.[index] ?? target, createId());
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

/** Everything a reviewed CSV import applies, as one intention. */
export interface TradeImportPlan {
  drafts: readonly TradeDraft[];
  /** Venue account or wallet for rows the links leave without one. */
  target: TradeDraftTarget;
  links?: ImportLinks;
  /** Save (or update) the mapping as a template; created entities are stored as links. */
  template?: Omit<ImportTemplateInput, 'links'>;
}

/**
 * Apply a reviewed import in one update: create the counterparties, payment accounts and venue
 * accounts its links ask for, add the drafts as trades and save the template. Nothing is created
 * when no draft is added, so a failed import leaves the workspace as it was.
 */
export function importTradeDrafts(
  workspace: Workspace,
  plan: TradeImportPlan,
  options: {
    colors: Record<ProvenanceClass, string>;
    createId?: () => string;
    keepDuplicates?: boolean;
    now?: Date;
  },
): TradeDraftResult<Workspace> {
  const createId = options.createId ?? (() => crypto.randomUUID());
  const linked = applyImportLinks(workspace, plan.drafts, plan.links ?? {}, plan.target, {
    createId,
    colors: options.colors,
  });
  const result = addTradeDrafts(linked.workspace, plan.drafts, plan.target, {
    keepDuplicates: options.keepDuplicates,
    createId,
    targets: linked.targets,
  });
  if (!result.added.length) return { ...result, workspace };
  return {
    ...result,
    workspace: plan.template
      ? saveImportTemplate(
          result.workspace,
          { ...plan.template, links: linked.links },
          { now: options.now, createId },
        )
      : result.workspace,
  };
}
