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

export interface TradeImportPreview {
  result: TradeImportResult;
  /** Per draft: already in the ledger, or repeated within the file. */
  duplicates: boolean[];
}

export function previewTradeImport(
  text: string,
  format: TradeImportFormat,
  existing: readonly TradeDraftIdentity[],
): TradeImportPreview {
  const importer =
    'mapping' in format ? createMappedImporter(format.mapping) : importerById(format.id);
  if (!importer) return { result: { source: '', drafts: [], skipped: [] }, duplicates: [] };
  const result = importer.parse(text);
  return { result, duplicates: findDuplicates(result.drafts, existing) };
}

/** The drafts to hand to the ledger: included rows only, in file order. */
export function selectedDrafts(
  preview: TradeImportPreview,
  included: (index: number) => boolean,
): TradeDraft[] {
  return preview.result.drafts.filter((_, index) => included(index));
}
