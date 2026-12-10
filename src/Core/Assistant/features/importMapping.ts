import {
  AMOUNT_UNITS,
  KIND_CHOICES,
  MAPPED_COLUMN_FIELDS,
  assignColumn,
  valueKey,
  type ColumnMapping,
  type KindChoice,
  type MappedColumnField,
} from '../../Workspace/Trades/import/mapped';
import type { AssistantContextPacket } from '../contextPacket';
import type { ImportMappingSuggestion } from '../suggestions';
import { isSafeModelText } from './answer';
import type { AssistantFeaturePrompt } from './prompt';

/**
 * Import help for the generic CSV importer. `suggestMapping` runs first and its result is in
 * the packet (`mapped`); the model only fills the fields and columns that are still open, and
 * proposes meanings for the values of the type column.
 */

const FIELD_NOTES: Partial<Record<MappedColumnField, string>> = {
  btc: 'bitcoin amount of the row',
  fiat: 'fiat amount paid or received',
  fee: 'fee amount',
  kind: 'what the row is (buy, sell, deposit ...)',
  reference: "the venue's own row or order ID",
  txid: 'on-chain transaction ID',
  account: 'own wallet or venue account of the row',
  premium: 'premium over the market price in percent',
};

const KIND_NOTES =
  '"buy", "sell", "withdrawal" (bitcoin leaving the venue), "deposit" (bitcoin arriving at the venue), "fee", "affiliate-credit", "rebate-credit", "fiat-deposit", "fiat-withdrawal", "fiat-affiliate", "fiat-rebate", "buy-sell" (buy or sell by the sign of the bitcoin amount), "deposit-withdrawal" (by the sign), "ignore" (skip such rows)';

const EXAMPLE: ImportMappingSuggestion = {
  columns: [{ field: 'fee', header: 'Gebühr' }],
  kindValues: [{ value: 'Kauf', kind: 'buy' }],
  decimal: ',',
  unit: 'btc',
  reasoning: 'Gebühr is German for fee; Kauf means buy; the samples use a decimal comma.',
};

/** Fields `suggestMapping` left open, in the order the mapping screen lists them. */
export function openImportFields(
  packet: AssistantContextPacket<'import-mapping'>,
): MappedColumnField[] {
  const mapped = new Set(packet.context.mapped.map((entry) => entry.field));
  return MAPPED_COLUMN_FIELDS.map(({ field }) => field).filter((field) => !mapped.has(field));
}

export function importMappingPrompt(
  packet: AssistantContextPacket<'import-mapping'>,
): AssistantFeaturePrompt {
  const open = openImportFields(packet);
  const fields = MAPPED_COLUMN_FIELDS.filter(({ field }) => open.includes(field)).map(
    ({ field, label }) => `"${field}" (${FIELD_NOTES[field] ?? label.toLowerCase()})`,
  );
  return {
    task: 'You help import an unknown CSV export of bitcoin trades. The app already mapped some columns; you propose which of the remaining columns hold the open fields, and what the values of the type column mean.',
    rules: [
      'context.columns are the CSV columns with up to three sample values; context.kindValues are the distinct values of the type column; context.mapped is what the app already mapped. Leave those fields and columns alone.',
      `Open fields: ${fields.length ? fields.join(', ') : 'none'}. Map each to at most one column, and each column to at most one field.`,
      '"header" is copied exactly from context.columns. "value" in kindValues is copied exactly from context.kindValues.',
      `"kind" is one of: ${KIND_NOTES}. Valid kind values: ${KIND_CHOICES.join(', ')}.`,
      `"decimal" is "." or "," for the decimal separator of amounts. "unit" is one of ${AMOUNT_UNITS.join(', ')} for the bitcoin amount. Leave out what you cannot tell.`,
      'If a column fits no open field, leave it unmapped.',
    ],
    example: EXAMPLE,
    request: 'Propose the missing column mapping for this CSV file.',
  };
}

/**
 * Keeps a mapping suggestion that fits the packet and only fills gaps. Every header must be a
 * sent column and every type value a sent value, each at most once, and the reasoning must be
 * safe text (`isSafeModelText`); otherwise the suggestion is discarded. Entries for fields or columns the app already mapped are dropped. A suggestion
 * left with nothing to add is discarded.
 */
export function checkImportMappingSuggestions(
  suggestions: readonly ImportMappingSuggestion[],
  packet: AssistantContextPacket<'import-mapping'>,
): ImportMappingSuggestion[] {
  const { context } = packet;
  const headers = new Set(context.columns.map((column) => column.header));
  const mappedFields = new Set(context.mapped.map((entry) => entry.field));
  const mappedHeaders = new Set(context.mapped.map((entry) => entry.header));
  const values = new Set((context.kindValues ?? []).map(valueKey));
  const kept: ImportMappingSuggestion[] = [];
  for (const suggestion of suggestions) {
    if (!isSafeModelText(suggestion.reasoning)) continue;
    const suggestedHeaders = suggestion.columns.map((column) => column.header);
    if (
      suggestedHeaders.some((header) => !headers.has(header)) ||
      new Set(suggestedHeaders).size !== suggestedHeaders.length
    )
      continue;
    const kindKeys = (suggestion.kindValues ?? []).map((entry) => valueKey(entry.value));
    if (kindKeys.some((key) => !values.has(key)) || new Set(kindKeys).size !== kindKeys.length)
      continue;
    const columns = suggestion.columns.filter(
      (column) => !mappedFields.has(column.field) && !mappedHeaders.has(column.header),
    );
    const { kindValues, decimal, unit, reasoning } = suggestion;
    if (!columns.length && !kindValues?.length && !decimal && !unit) continue;
    kept.push({
      columns,
      ...(kindValues?.length && { kindValues }),
      ...(decimal && { decimal }),
      ...(unit && { unit }),
      reasoning,
    });
  }
  return kept;
}

/**
 * The mapping with a checked suggestion's gaps filled, for the mapping screen to show and the
 * user to correct. Only open fields and unassigned columns are filled; type values keep the
 * meaning the app already guessed; the decimal style replaces only `auto`. Pure: the caller
 * decides whether to use it.
 */
export function fillImportMapping(
  mapping: ColumnMapping,
  suggestion: ImportMappingSuggestion,
): ColumnMapping {
  let next: ColumnMapping = mapping;
  const assigned = new Set(MAPPED_COLUMN_FIELDS.map(({ field }) => mapping[field]));
  for (const { field, header } of suggestion.columns) {
    if (mapping[field] || assigned.has(header)) continue;
    next = assignColumn(next, header, field);
    assigned.add(header);
  }
  if (suggestion.kindValues?.length && next.kind) {
    const kindValues: Record<string, KindChoice> = { ...next.kindValues };
    for (const { value, kind } of suggestion.kindValues) {
      const key = valueKey(value);
      // A cell may read `__proto__`; define the entry instead of assigning it.
      if (!Object.hasOwn(kindValues, key))
        Object.defineProperty(kindValues, key, {
          value: kind,
          enumerable: true,
          writable: true,
          configurable: true,
        });
    }
    next = { ...next, kindValues };
  }
  if (suggestion.decimal && next.decimal === 'auto')
    next = { ...next, decimal: suggestion.decimal };
  if (suggestion.unit && (next.unit ?? 'btc') === 'btc') next = { ...next, unit: suggestion.unit };
  return next;
}
