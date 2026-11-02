// Edits of saved import templates. Each returns the updated workspace for one undoable edit.

import type { Workspace } from '../../workspace';
import { withTradeRecords, type TradeRecords } from '../tradeRecords';
import {
  headerFingerprint,
  IMPORT_TEMPLATE_VERSION,
  MAX_IMPORT_TEMPLATES,
  normalizedHeaders,
  type TradeImportTemplate,
} from './templateRecords';

type WithTrades = Pick<Workspace, 'trades'>;
const recordsOf = (workspace: WithTrades): TradeRecords => workspace.trades ?? { entries: [] };

/** The saved template for a file with these headers, if any. */
export function findImportTemplate(
  templates: readonly TradeImportTemplate[] | undefined,
  headers: readonly string[],
): TradeImportTemplate | undefined {
  const fingerprint = headerFingerprint(headers);
  const cells = normalizedHeaders(headers).join('\u001f');
  return templates?.find(
    (template) => template.fingerprint === fingerprint && template.headers.join('\u001f') === cells,
  );
}

export interface ImportTemplateInput {
  /** Keeps the ID of the template being updated; a new one is generated otherwise. */
  id?: string;
  name: string;
  headers: readonly string[];
  format: TradeImportTemplate['format'];
  links?: TradeImportTemplate['links'];
  targetId?: string;
}

/**
 * Save a template for a header row. A template already saved for the same headers is replaced,
 * so each header row has one template.
 */
export function saveImportTemplate<T extends WithTrades>(
  workspace: T,
  input: ImportTemplateInput,
  options: { now?: Date; createId?: () => string } = {},
): T {
  const records = recordsOf(workspace);
  const list = records.importTemplates ?? [];
  const fingerprint = headerFingerprint(input.headers);
  const replaced = list.find(
    (template) => template.id === input.id || template.fingerprint === fingerprint,
  );
  if (!replaced && list.length >= MAX_IMPORT_TEMPLATES)
    throw new Error(`A workspace keeps at most ${MAX_IMPORT_TEMPLATES} import templates.`);
  const template: TradeImportTemplate = {
    version: IMPORT_TEMPLATE_VERSION,
    id: replaced?.id ?? input.id ?? options.createId?.() ?? crypto.randomUUID(),
    name: input.name.trim().slice(0, 100) || 'Import template',
    fingerprint,
    headers: normalizedHeaders(input.headers),
    format: input.format,
    ...(input.links && { links: compactLinks(input.links) }),
    ...(input.targetId && { targetId: input.targetId }),
    updatedAt: (options.now ?? new Date()).toISOString(),
  };
  return withTradeRecords(workspace, {
    ...records,
    importTemplates: replaced
      ? list
          .filter((entry) => entry === replaced || entry.fingerprint !== fingerprint)
          .map((entry) => (entry === replaced ? template : entry))
      : [...list, template],
  });
}

/** Drop empty link maps so a template without links saves without them. */
function compactLinks(links: NonNullable<TradeImportTemplate['links']>) {
  return Object.fromEntries(
    Object.entries(links).filter(([, values]) => values && Object.keys(values).length),
  ) as NonNullable<TradeImportTemplate['links']>;
}

export function renameImportTemplate<T extends WithTrades>(
  workspace: T,
  templateId: string,
  name: string,
): T {
  const records = recordsOf(workspace);
  const trimmed = name.trim().slice(0, 100);
  if (!trimmed) throw new Error('Name the template.');
  const list = records.importTemplates ?? [];
  if (!list.some((template) => template.id === templateId && template.name !== trimmed))
    return workspace;
  return withTradeRecords(workspace, {
    ...records,
    importTemplates: list.map((template) =>
      template.id === templateId ? { ...template, name: trimmed } : template,
    ),
  });
}

export function removeImportTemplate<T extends WithTrades>(workspace: T, templateId: string): T {
  const records = recordsOf(workspace);
  const list = records.importTemplates ?? [];
  if (!list.some((template) => template.id === templateId)) return workspace;
  return withTradeRecords(workspace, {
    ...records,
    importTemplates: list.filter((template) => template.id !== templateId),
  });
}
