import { detectDelimiter, readCsvTable } from '../../Workspace/Trades/import/csv';
import {
  columnSamples,
  distinctValues,
  MAPPED_COLUMN_FIELDS,
  suggestMapping,
  type ColumnMapping,
} from '../../Workspace/Trades/import/mapped';
import type { Workspace } from '../../Workspace/workspace';
import {
  MAX_PACKET_COLUMNS,
  MAX_PACKET_KIND_VALUES,
  MAX_PACKET_ROWS,
  type AssistantCsvColumn,
  type ImportMappingContext,
} from '../contextPacket';
import { findAddresses, TXID_TEXT } from './identifiers';
import { AssistantContextError, finishAssistantPacket, type AssistantBuiltContext } from './packet';
import { AssistantPlaceholders, substituteIdentifiers } from './placeholders';
import { assistantWorkspaceSecrets, type AssistantKnownSecret } from './redactor';
import {
  assistantTierPolicy,
  resolveAssistantChoices,
  type AssistantContextChoices,
  type AssistantProviderPrivacy,
} from './tierPolicy';

const MAX_CELL = 200;
const MAX_QUESTION = 1_900;

const clip = (text: string) => (text.length > MAX_CELL ? `${text.slice(0, MAX_CELL - 1)}…` : text);

/**
 * A sample cell for a remote tier: a transaction ID or address in it becomes a marker that
 * still tells the model what the column holds.
 */
function maskCell(cell: string): string {
  let text = cell.replace(TXID_TEXT, '[txid]');
  const addresses = findAddresses(text);
  for (const { start, end } of addresses.reverse())
    text = `${text.slice(0, start)}[address]${text.slice(end)}`;
  return text;
}

export interface ImportMappingInput {
  /** Content of the CSV file. Its name is never part of the request. */
  text: string;
  provider: AssistantProviderPrivacy;
  choices?: AssistantContextChoices;
  question?: string;
  /** The mapping on screen; what `suggestMapping` proposes when absent. */
  mapping?: ColumnMapping;
  /** The open workspace, for its known secrets. */
  workspace?: Pick<Workspace, 'name' | 'wallets'>;
  secrets?: readonly AssistantKnownSecret[];
}

/**
 * Context for proposing a column mapping for an unknown CSV export: the headers, up to three
 * sample values per column and the values of the type column when samples are chosen, full
 * rows on the local tier, and what the existing mapping already assigned.
 */
export function buildImportMappingContext(
  input: ImportMappingInput,
): AssistantBuiltContext<'import-mapping'> {
  const policy = assistantTierPolicy(input.provider);
  const choices = resolveAssistantChoices(policy, input.choices);
  const placeholders = new AssistantPlaceholders();
  const cell = (value: string) => clip(choices.localData ? value : maskCell(value));
  const samples = columnSamples(input.text).slice(0, MAX_PACKET_COLUMNS);
  if (!samples.length)
    throw new AssistantContextError('empty-csv', 'The file has no header line to map.');
  const headers = samples.map(({ header }) => header);
  const mapping = input.mapping ?? suggestMapping(headers, input.text);
  // On remote tiers a column mapped to transaction IDs or addresses shows only what it holds.
  const marker = (header: string) =>
    choices.localData
      ? undefined
      : header === mapping.txid
        ? '[txid]'
        : header === mapping.address
          ? '[address]'
          : undefined;
  const columns: AssistantCsvColumn[] = samples.map(({ header, samples: values }) => ({
    header: clip(header),
    ...(choices.csvSamples &&
      values.length > 0 && {
        samples: values.slice(0, 3).map((value) => marker(header) ?? cell(value)),
      }),
  }));
  const kindValues =
    choices.csvSamples && mapping.kind
      ? distinctValues(input.text, mapping.kind)
          .map(({ value }) => value.trim())
          .filter(Boolean)
          .slice(0, MAX_PACKET_KIND_VALUES)
          .map(cell)
      : [];
  const table = choices.csvRows
    ? readCsvTable(input.text, headers.slice(0, 1), detectDelimiter(input.text))
    : undefined;
  const rows = (table?.rows ?? [])
    .slice(0, MAX_PACKET_ROWS)
    .map((row) => row.cells.slice(0, MAX_PACKET_COLUMNS).map((value) => clip(value)));
  const mapped = MAPPED_COLUMN_FIELDS.flatMap(({ field }) => {
    const header = mapping[field];
    return typeof header === 'string' && headers.includes(header)
      ? [{ field, header: clip(header) }]
      : [];
  });
  const context: ImportMappingContext = {
    feature: 'import-mapping',
    columns,
    ...(kindValues.length > 0 && { kindValues }),
    ...(rows.length > 0 && { rows }),
    mapped,
  };
  const question = input.question?.trim();
  return finishAssistantPacket({
    policy,
    choices,
    placeholders,
    secrets: [
      ...(input.workspace ? assistantWorkspaceSecrets(input.workspace) : []),
      ...(input.secrets ?? []),
    ],
    precision: false,
    question: question
      ? (choices.localData
          ? question
          : substituteIdentifiers(question, placeholders, () => false)
        ).slice(0, MAX_QUESTION)
      : undefined,
    headersOnly: !choices.csvSamples && samples.some(({ samples: values }) => values.length > 0),
    context,
  });
}
