import { isFiatMovement } from './tradeKinds';
import type { ProvenanceClass } from '../Provenance/provenanceTags';
import type { Workspace } from '../workspace';
import type { TradeDraft } from './tradeDraft';
import { applyImportLinks, type ImportLinks, type TradeDraftTarget } from './import/entityLinks';
import { findDuplicates, tradeScope, type TradeDraftIdentity } from './import/registry';
import { isFiatFee } from './import/drafts';
import { saveImportTemplate, type ImportTemplateInput } from './import/templates';
import { MAX_PREMIUM_PERCENT, MIN_PREMIUM_PERCENT } from '../Annotations/fiat';
import { germanDate } from './lots';
import { BISQ_SOURCE, parseTradeRecords, withTradeRecords, type Trade } from './tradeRecords';

/**
 * The entry point for importers: persist drafts the user reviewed as trades, in one undoable
 * update. Duplicates follow `findDuplicates`: the same source and venue reference, or for rows
 * without one the same source, kind, time and amount (and for a fee its amount and currency),
 * on the same venue account or wallet, as an imported trade or an earlier draft of the batch. They are skipped unless `keepDuplicates` says the user chose them anyway. A draft the trade rules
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
  return (workspace.trades?.entries ?? []).flatMap<TradeDraftIdentity>((trade) => {
    // Bisq duplicate keys use only the original reference, even if the editor cleared fields.
    const original = trade.taxEvidence;
    if (original?.source === BISQ_SOURCE && original.link)
      return [
        {
          source: BISQ_SOURCE,
          kind: original.kind,
          externalRef: original.link,
          occurredAt: trade.occurredAt ?? '',
          sats: original.sats ?? 0,
          scope: tradeScope(trade),
        },
      ];
    return trade.source &&
      trade.kind &&
      trade.occurredAt &&
      (trade.sats !== undefined || isFiatFee(trade))
      ? [
          {
            source: trade.source,
            kind: trade.kind,
            occurredAt: trade.occurredAt,
            // A fiat fee booking has no BTC amount; its draft had 0.
            sats: trade.sats ?? 0,
            fiatAmount: trade.fiatAmount,
            fiatCurrency: trade.fiatCurrency,
            ...(trade.feeAmount !== undefined && {
              feeAmount: trade.feeAmount,
              feeCurrency: trade.feeCurrency,
            }),
            ...(trade.externalRef && { externalRef: trade.externalRef }),
            scope: tradeScope(trade),
          },
        ]
      : [];
  });
}

/** A purchase the user entered to answer a "sold more than bought" question, as an import
 * compares its buys with it. */
export interface EnteredCoveringPurchase {
  id: string;
  sats: number;
  /** The covered booking's recorded date or time, when it has one. */
  coveredAt?: string;
}

/** The purchases entered to cover a sale (`enterCoveringPurchase`, `coversSaleId`). */
export function enteredCoveringPurchases(
  workspace: Pick<Workspace, 'trades'>,
): EnteredCoveringPurchase[] {
  const entries = workspace.trades?.entries ?? [];
  const byId = new Map(entries.map((trade) => [trade.id, trade]));
  return entries.flatMap((trade) => {
    if (trade.source !== 'manual' || trade.kind !== 'buy' || !trade.coversSaleId || !trade.sats)
      return [];
    const coveredAt = byId.get(trade.coversSaleId)?.occurredAt;
    return [{ id: trade.id, sats: trade.sats, ...(coveredAt && { coveredAt }) }];
  });
}

/**
 * For each draft, the entered covering purchase an imported buy may be: the same BTC amount,
 * dated on or before the covered booking's German day. Each purchase matches the first such buy
 * of the file only. Both counted would count the same purchase twice.
 */
export function coveringPurchaseMatches(
  drafts: readonly TradeDraft[],
  purchases: readonly EnteredCoveringPurchase[],
): (string | undefined)[] {
  const open = [...purchases];
  return drafts.map((draft) => {
    if (draft.kind !== 'buy' || !draft.sats) return undefined;
    const index = open.findIndex(
      (purchase) =>
        purchase.sats === draft.sats &&
        (!purchase.coveredAt ||
          !draft.occurredAt ||
          germanDate(draft.occurredAt) <= germanDate(purchase.coveredAt)),
    );
    if (index < 0) return undefined;
    return open.splice(index, 1)[0].id;
  });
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
    ...(!(draft.sats === 0 && isFiatFee(draft)) && { sats: draft.sats }),
    ...(draft.fiatAmount !== undefined && {
      fiatAmount: Math.round(draft.fiatAmount * 100) / 100,
      fiatCurrency: draft.fiatCurrency ?? (isFiatMovement(draft.kind) ? undefined : 'EUR'),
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
    ...(draft.paymentHash &&
      /^[0-9a-f]{64}$/i.test(draft.paymentHash) && {
        paymentHash: draft.paymentHash.toLowerCase(),
      }),
    ...(draft.reportedBankLast4 && { reportedBankLast4: draft.reportedBankLast4 }),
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
    : findDuplicates(
        drafts,
        ledgerTradeIdentities(workspace),
        drafts.map((_, index) => tradeScope(options.targets?.[index] ?? target)),
      );
  const duplicates = new Set(drafts.filter((_, index) => flagged[index]));
  const added: Trade[] = [];
  const rejected: TradeDraftResult<T>['rejected'] = [];
  for (const [index, draft] of drafts.entries()) {
    if (duplicates.has(draft)) continue;
    const trade = tradeFromDraft(draft, options.targets?.[index] ?? target, createId());
    try {
      // Each row alone against the record rules; the whole set is checked once when saved.
      // Existing matches refer to other rows, which are absent from this single-row check.
      parseTradeRecords({ ...records, fiatPayments: undefined, entries: [trade] });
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
  /** Entered covering purchases (`enteredCoveringPurchases`) the imported buys replace: they are
   * removed in the same update. */
  replace?: readonly string[];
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
  const replaced = new Set(plan.replace ?? []);
  const records = result.workspace.trades ?? { entries: [] };
  const kept = replaced.size
    ? withTradeRecords(result.workspace, {
        ...records,
        entries: records.entries.filter(
          (trade) => !(replaced.has(trade.id) && trade.source === 'manual'),
        ),
      })
    : result.workspace;
  return {
    ...result,
    workspace: plan.template
      ? saveImportTemplate(
          kept,
          { ...plan.template, links: linked.links },
          { now: options.now, createId },
        )
      : kept,
  };
}
