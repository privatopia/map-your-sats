import type {
  TradeDraft,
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

/** Where confirmed drafts go: a venue account or a wallet, as the ledger names them. */
export interface TradeImportTarget {
  id: string;
  label: string;
  kind: 'venue' | 'wallet';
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
}

export interface TradeImportPreview {
  result: TradeImportResult;
  /** Per draft: already in the ledger, or repeated within the file. */
  duplicates: boolean[];
  /** Every row in file order with its status. */
  rows: ImportPreviewRow[];
  counts: Record<ImportRowStatus, number> & { duplicates: number };
}

export function previewTradeImport(
  text: string,
  format: TradeImportFormat,
  existing: readonly TradeDraftIdentity[],
): TradeImportPreview {
  const importer =
    'mapping' in format ? createMappedImporter(format.mapping) : importerById(format.id);
  const result = importer?.parse(text) ?? { source: '', drafts: [], skipped: [] };
  const duplicates = findDuplicates(result.drafts, existing);
  const drafted: ImportPreviewRow[] = result.drafts.map((_, index) => {
    const warnings = result.warnings?.[index] ?? [];
    const reasons = duplicates[index]
      ? [existingRow(result.drafts[index], existing) ? 'Already imported' : 'Repeated in this file']
      : [];
    return {
      line: result.lines?.[index] ?? 0,
      status: warnings.length || duplicates[index] ? 'warning' : 'ok',
      reasons: [...reasons, ...warnings],
      draftIndex: index,
      duplicate: duplicates[index],
    };
  });
  const skipped: ImportPreviewRow[] = result.skipped.map((row) => ({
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
  return { result, duplicates, rows, counts };
}

const existingRow = (draft: TradeDraft, existing: readonly TradeDraftIdentity[]) =>
  findDuplicates([draft], existing)[0];

/** The drafts to hand to the ledger: included rows only, in file order. */
export function selectedDrafts(
  preview: TradeImportPreview,
  included: (index: number) => boolean,
): TradeDraft[] {
  return preview.result.drafts.filter((_, index) => included(index));
}
