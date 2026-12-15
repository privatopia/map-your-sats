import type {
  TradeDraft,
  TradeImportOptions,
  TradeImportResult,
} from '../../../../../Core/Workspace/Trades/tradeDraft';
import {
  createMappedImporter,
  type ColumnMapping,
} from '../../../../../Core/Workspace/Trades/import/mapped';
import {
  findDuplicates,
  importerById,
  type TradeDraftIdentity,
} from '../../../../../Core/Workspace/Trades/import/registry';
import {
  coveringPurchaseMatches,
  type EnteredCoveringPurchase,
} from '../../../../../Core/Workspace/Trades/addTradeDrafts';

/** Where confirmed drafts go: a venue account or a wallet, as the ledger names them. */
export interface TradeImportTarget {
  id: string;
  label: string;
  kind: 'venue' | 'wallet';
  kycClass?: 'kyc' | 'noKyc';
}

/** The venue importer chosen for a file, or the user's column mapping. */
export type TradeImportFormat = { id: string } | { mapping: ColumnMapping };

export type ImportRowStatus = 'ok' | 'warning' | 'error' | 'ignored';

/** One file row as the preview lists it. Error and ignored rows have no draft. */
export interface ImportPreviewRow {
  line: number;
  status: ImportRowStatus;
  reasons: string[];
  /** Index into `result.drafts`. */
  draftIndex?: number;
  duplicate: boolean;
  /** A buy that may be a purchase the user entered to cover a sale: that purchase's ID. */
  covers?: string;
}

export interface TradeImportPreview {
  result: TradeImportResult;
  /** Per draft: already in the ledger, or repeated within the file. */
  duplicates: boolean[];
  /** Every row in file order with its status, except rows left out of a bitcoin ledger. */
  rows: ImportPreviewRow[];
  counts: Record<ImportRowStatus, number> & { duplicates: number };
  /** Rows outside a bitcoin ledger: row counts per other asset, in file order, and account entries. */
  leftOut: { assets: [asset: string, rows: number][]; accountEntries: number };
}

/** The reason on an imported buy that matches a purchase entered to cover a sale. */
export const COVERING_PURCHASE_REASON =
  'Same amount as a purchase you entered for a sale. Counted twice unless you replace it.';

/**
 * Every file row with its status. `options.scopes` gives the venue account or wallet each draft
 * goes to (`tradeScope`), so only trades there count as already imported; `options.covering`
 * lists the purchases entered to cover a sale, which an imported buy of the same amount may
 * repeat (`coveringPurchaseMatches`). `options.importOptions` carries the time zone and second
 * file an importer asks for (`asksTimeZone`, `companion`).
 */
export function previewTradeImport(
  text: string,
  format: TradeImportFormat,
  existing: readonly TradeDraftIdentity[],
  options: {
    scopes?: (drafts: readonly TradeDraft[]) => readonly (string | undefined)[];
    covering?: readonly EnteredCoveringPurchase[];
    /** Time zone and second file for importers that ask for them. */
    importOptions?: TradeImportOptions;
  } = {},
): TradeImportPreview {
  const importer =
    'mapping' in format ? createMappedImporter(format.mapping) : importerById(format.id);
  const result = importer?.parse(text, options.importOptions) ?? {
    source: '',
    drafts: [],
    skipped: [],
  };
  const scopes = options.scopes?.(result.drafts) ?? [];
  const duplicates = findDuplicates(result.drafts, existing, scopes);
  const covers = coveringPurchaseMatches(
    result.drafts.map((draft, index) => (duplicates[index] ? { ...draft, sats: 0 } : draft)),
    options.covering ?? [],
  );
  const drafted: ImportPreviewRow[] = result.drafts.map((_, index) => {
    const warnings = result.warnings?.[index] ?? [];
    const reasons = duplicates[index]
      ? [
          existingRow(result.drafts[index], existing, scopes[index])
            ? 'Already imported'
            : 'Repeated in this file',
        ]
      : covers[index]
        ? [COVERING_PURCHASE_REASON]
        : [];
    return {
      line: result.lines?.[index] ?? 0,
      status: warnings.length || reasons.length ? 'warning' : 'ok',
      reasons: [...reasons, ...warnings],
      draftIndex: index,
      duplicate: duplicates[index],
      ...(covers[index] && { covers: covers[index] }),
    };
  });
  const assets = new Map<string, number>();
  let accountEntries = 0;
  for (const { leftOut } of result.skipped)
    if (leftOut && 'asset' in leftOut)
      assets.set(leftOut.asset, (assets.get(leftOut.asset) ?? 0) + 1);
    else if (leftOut) accountEntries++;
  const skipped: ImportPreviewRow[] = errorsAndIgnored(result).map((row) => ({
    line: row.line,
    status: row.ignored ? 'ignored' : 'error',
    reasons: [row.reason],
    duplicate: false,
  }));
  const rows = [...drafted, ...skipped].sort((left, right) => left.line - right.line);
  const counts = { ok: 0, warning: 0, error: 0, ignored: 0, duplicates: 0 };
  for (const row of rows) {
    counts[row.status]++;
    if (row.duplicate) counts.duplicates++;
  }
  return { result, duplicates, rows, counts, leftOut: { assets: [...assets], accountEntries } };
}

/** Skipped rows that the preview lists: everything except rows left out of a bitcoin ledger. */
export const errorsAndIgnored = (result: TradeImportResult) =>
  result.skipped.filter((row) => !row.leftOut);

const existingRow = (
  draft: TradeDraft,
  existing: readonly TradeDraftIdentity[],
  scope: string | undefined,
) => findDuplicates([draft], existing, [scope])[0];

/** The drafts to hand to the ledger: included rows only, in file order. */
export function selectedDrafts(
  preview: TradeImportPreview,
  included: (index: number) => boolean,
): TradeDraft[] {
  return preview.result.drafts.filter((_, index) => included(index));
}
