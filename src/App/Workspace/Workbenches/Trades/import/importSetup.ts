import type { TradeDraft } from '../../../../../Core/Workspace/Trades/tradeDraft';
import {
  liveLink,
  linkValues,
  suggestLinks,
  type ImportLinks,
  type KnownEntities,
  type LinkField,
} from '../../../../../Core/Workspace/Trades/import/entityLinks';
import {
  columnSamples,
  csvHeaders,
  suggestMapping,
  valueKey,
  type ColumnMapping,
} from '../../../../../Core/Workspace/Trades/import/mapped';
import { detectImporter, importerById } from '../../../../../Core/Workspace/Trades/import/registry';
import type { TradeImportTemplate } from '../../../../../Core/Workspace/Trades/import/templateRecords';
import { findImportTemplate } from '../../../../../Core/Workspace/Trades/import/templates';
import type { TradeImportTarget } from './tradeImportPreview';

export const MAPPED = 'mapped';
export const NEW_VENUE = 'new-venue';

export interface LoadedFile {
  name: string;
  text: string;
  headers: string[];
  columns: { header: string; samples: string[] }[];
  detected?: string;
}

/** What the user chose for a file: format, mapping, links, target and the template in use. */
export interface ImportSetup {
  formatId: string;
  mapping: ColumnMapping;
  /** Links the user or a template chose; values without one use the suggestion. */
  links: ImportLinks;
  targetId: string;
  newVenueName: string;
  template?: TradeImportTemplate;
  /** Mapping and links are shown for editing. */
  editing: boolean;
}

export function loadFile(name: string, text: string): LoadedFile {
  return {
    name,
    text,
    headers: csvHeaders(text),
    columns: columnSamples(text),
    detected: detectImporter(text)?.id,
  };
}

/** The setup a file starts with: its saved template, else the detected venue or suggestions. */
export function initialSetup(
  file: LoadedFile,
  templates: readonly TradeImportTemplate[],
  targets: readonly TradeImportTarget[],
  ignoreTemplates = false,
): ImportSetup {
  const suggested = suggestMapping(file.headers, file.text);
  const importer = file.detected && importerById(file.detected);
  const exchange = importer ? (importer.venueName ?? importer.label) : '';
  const matches = targets.filter(
    (target) =>
      target.kind === 'venue' && target.label.trim().toLowerCase() === exchange.toLowerCase(),
  );
  // A P2P platform's trades settle in the user's own wallet, not in an account at the venue.
  const wallets = targets.filter((target) => target.kind === 'wallet');
  const fallbackTarget =
    importer && importer.counterpartyName
      ? wallets.length === 1
        ? wallets[0].id
        : ''
      : exchange
        ? matches.length > 1
          ? ''
          : (matches[0]?.id ?? NEW_VENUE)
        : (targets[0]?.id ?? NEW_VENUE);
  const template = ignoreTemplates ? undefined : findImportTemplate(templates, file.headers);
  const format = template?.format;
  if (template && format && ('mapping' in format || importerById(format.importer)))
    return {
      formatId: 'mapping' in format ? MAPPED : format.importer,
      mapping: 'mapping' in format ? format.mapping : suggested,
      links: template.links ?? {},
      newVenueName: exchange,
      targetId: targets.some((target) => target.id === template.targetId)
        ? template.targetId!
        : fallbackTarget,
      template,
      editing: false,
    };
  return {
    formatId: file.detected ?? MAPPED,
    mapping: suggested,
    links: {},
    targetId: fallbackTarget,
    newVenueName: exchange,
    editing: !file.detected,
  };
}

/** The column a link field reads in this setup; venue exports have none. */
export function linkColumn(setup: ImportSetup, field: LinkField): string | undefined {
  return setup.formatId === MAPPED ? setup.mapping[field] : undefined;
}

/** The link fields the setup offers: counterparty and payment account always (one link for
 * every row without a column), wallet or venue account when a column holds it. */
export function linkFields(setup: ImportSetup): LinkField[] {
  return ['account', 'counterparty', 'paymentAccount'].filter(
    (field) => field !== 'account' || !!linkColumn(setup, 'account'),
  ) as LinkField[];
}

export interface EffectiveLinks {
  links: ImportLinks;
  values: Record<LinkField, { value: string; rows: number }[]>;
}

/** The values each link field shows and the link each value uses: the user's or template's
 * choice while it still resolves, else the suggestion. */
export function effectiveLinks(
  setup: ImportSetup,
  drafts: readonly TradeDraft[],
  known: KnownEntities,
): EffectiveLinks {
  const links: ImportLinks = {};
  const values = { counterparty: [], paymentAccount: [], account: [] } as EffectiveLinks['values'];
  for (const field of linkFields(setup)) {
    const list = linkColumn(setup, field)
      ? linkValues(drafts, field)
      : [{ value: '', rows: drafts.length }];
    values[field] = list;
    const suggested = suggestLinks(
      known,
      field,
      list.map((entry) => entry.value),
    ) as Record<string, never>;
    // A venue whose rows all have one counterparty (a P2P platform) suggests it for all rows.
    const platform = field === 'counterparty' && importerCounterparty(setup);
    if (platform && list.length === 1 && !list[0].value)
      suggested[valueKey('')] = suggestLinks(known, field, [platform])[valueKey(platform)] as never;
    const chosen = (setup.links[field] ?? {}) as Record<string, never>;
    links[field] = Object.fromEntries(
      Object.keys(suggested).map((key) => [
        key,
        liveLink(known, field, chosen[key], suggested[key]),
      ]),
    );
  }
  return { links, values };
}

/** The counterparty every row of the chosen venue format is with, such as Bisq. */
function importerCounterparty(setup: ImportSetup): string | undefined {
  return setup.formatId === MAPPED ? undefined : importerById(setup.formatId)?.counterpartyName;
}

/** New entities without a name, which the import cannot create. */
export function unnamedLinks(links: ImportLinks): boolean {
  return Object.values(links).some((map) =>
    Object.values(map ?? {}).some(
      (link) => (link as { to: string }).to === 'new' && !(link as { name: string }).name.trim(),
    ),
  );
}

/** A template name from a file name: "kraken-2024.csv" becomes "kraken-2024". */
export const templateNameFor = (fileName: string) =>
  fileName.replace(/\.[a-z0-9]{1,5}$/i, '').slice(0, 100) || 'Import template';
