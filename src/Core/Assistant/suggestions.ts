import { z } from 'zod';
import { RAMP_KINDS, type RampKind } from '../Workspace/Counterparties/counterpartyRecords';
import type { ProvenanceClass } from '../Workspace/Provenance/provenanceTags';
import {
  AMOUNT_UNITS,
  KIND_CHOICES,
  type AmountUnit,
  type DecimalStyle,
  type KindChoice,
  type MappedColumnField,
} from '../Workspace/Trades/import/mapped';
import {
  ASSISTANT_FINDING_KINDS,
  ASSISTANT_MAPPED_FIELDS,
  ASSISTANT_PROVENANCE_CLASSES,
  COUNTERPARTY_PLACEHOLDER_PATTERN,
  OUTPUT_PLACEHOLDER_PATTERN,
  TRANSACTION_PLACEHOLDER_PATTERN,
  type AssistantFindingKind,
} from './contextPacket';
import type { AssistantFeature } from './vocabulary';

/**
 * Structured suggestions a model may return, one schema per feature. Model output is untrusted
 * text: whatever does not match is discarded, and nothing here writes to the workspace. The
 * user applies a suggestion through the existing editors. Free text is plain text only:
 * bounded, without control or bidirectional formatting characters; the UI renders it without
 * links, images or markup.
 *
 * These schemas check shape. The feature code also checks every reference against the packet
 * the request was built from (the placeholder, header or export ID was actually sent) and
 * drops suggestions that fail.
 */

export const ASSISTANT_CONFIDENCE = ['low', 'medium', 'high'] as const;
export type AssistantConfidence = (typeof ASSISTANT_CONFIDENCE)[number];

/** Proposes a counterparty, ramp kind or KYC class for a worklist question. */
export interface LabelSuggestion {
  /** `T1` or `T1:0`. */
  subject: string;
  /** An existing counterparty by placeholder, or a new name. */
  counterparty?: { ref: string } | { name: string };
  rampKind?: RampKind;
  provenanceClass?: ProvenanceClass;
  reasoning: string;
  /** What evidence would confirm the suggestion. */
  confirmWith: string;
  confidence: AssistantConfidence;
}

/** Explains in plain words what the app derived for one transaction. */
export interface UnknownSourceExplanation {
  subject: string;
  summary: string;
  points: { finding: AssistantFindingKind | 'other'; text: string }[];
  /** The question to answer next. */
  nextQuestion: string;
}

/** Fills the gaps of the generic CSV importer's mapping. Headers are exact header texts. */
export interface ImportMappingSuggestion {
  columns: { field: MappedColumnField; header: string }[];
  kindValues?: { value: string; kind: KindChoice }[];
  decimal?: DecimalStyle;
  unit?: AmountUnit;
  reasoning: string;
}

/** Recommends one export format for the user's purpose. */
export interface ExportHelpSuggestion {
  format: string;
  reasoning: string;
  /** What the file will contain. */
  contents: string[];
  caveats?: string[];
}

export interface AssistantSuggestionMap {
  'label-suggestion': LabelSuggestion;
  'unknown-source': UnknownSourceExplanation;
  'import-mapping': ImportMappingSuggestion;
  'export-help': ExportHelpSuggestion;
}

export type AssistantSuggestion<F extends AssistantFeature = AssistantFeature> =
  AssistantSuggestionMap[F];

/** Suggestions kept from one response; any beyond these are discarded. */
export const MAX_SUGGESTIONS: Record<AssistantFeature, number> = {
  'label-suggestion': 3,
  'unknown-source': 1,
  'import-mapping': 1,
  'export-help': 3,
};

/** Whether a character is a control (other than tab and newline) or a bidirectional
 * formatting character, which could disguise what the user reads. */
function isUnsafeCharacter(code: number): boolean {
  return (
    (code < 0x20 && code !== 0x09 && code !== 0x0a) ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0x200e ||
    code === 0x200f ||
    code === 0x061c
  );
}

/** Whether a model-written string is safe to show as plain text. */
export function isPlainAssistantText(value: string): boolean {
  for (let index = 0; index < value.length; index += 1)
    if (isUnsafeCharacter(value.charCodeAt(index))) return false;
  return true;
}

const plain = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine(isPlainAssistantText, 'Contains characters that cannot be shown as plain text.');

const subjectRef = z
  .string()
  .refine(
    (value) =>
      TRANSACTION_PLACEHOLDER_PATTERN.test(value) || OUTPUT_PLACEHOLDER_PATTERN.test(value),
  );

export const labelSuggestionSchema: z.ZodType<LabelSuggestion> = z
  .object({
    subject: subjectRef,
    counterparty: z
      .union([
        z.object({ ref: z.string().regex(COUNTERPARTY_PLACEHOLDER_PATTERN) }),
        z.object({ name: plain(80) }),
      ])
      .optional(),
    rampKind: z.enum(RAMP_KINDS).optional(),
    provenanceClass: z.enum(ASSISTANT_PROVENANCE_CLASSES).optional(),
    reasoning: plain(1000),
    confirmWith: plain(500),
    confidence: z.enum(ASSISTANT_CONFIDENCE),
  })
  .refine(
    (suggestion) => suggestion.counterparty || suggestion.rampKind || suggestion.provenanceClass,
    'A suggestion proposes a counterparty, a ramp kind or a class.',
  );

export const unknownSourceExplanationSchema: z.ZodType<UnknownSourceExplanation> = z.object({
  subject: z.string().regex(TRANSACTION_PLACEHOLDER_PATTERN),
  summary: plain(1500),
  points: z
    .array(
      z.object({
        finding: z.enum([...ASSISTANT_FINDING_KINDS, 'other'] as const),
        text: plain(500),
      }),
    )
    .max(8),
  nextQuestion: plain(300),
});

const header = z.string().min(1).max(200);

export const importMappingSuggestionSchema: z.ZodType<ImportMappingSuggestion> = z
  .object({
    columns: z
      .array(z.object({ field: z.enum(ASSISTANT_MAPPED_FIELDS), header }))
      .max(ASSISTANT_MAPPED_FIELDS.length),
    kindValues: z
      .array(z.object({ value: z.string().max(200), kind: z.enum(KIND_CHOICES) }))
      .max(200)
      .optional(),
    decimal: z.enum(['.', ',', 'auto']).optional(),
    unit: z.enum(AMOUNT_UNITS).optional(),
    reasoning: plain(1000),
  })
  .refine(
    (suggestion) =>
      new Set(suggestion.columns.map((column) => column.field)).size === suggestion.columns.length,
    'Each field maps to one column.',
  );

export const exportHelpSuggestionSchema: z.ZodType<ExportHelpSuggestion> = z.object({
  format: z.string().regex(/^[a-z0-9-]{1,40}$/),
  reasoning: plain(1000),
  contents: z.array(plain(300)).max(10),
  caveats: z.array(plain(300)).max(5).optional(),
});

export const ASSISTANT_SUGGESTION_SCHEMAS: {
  [F in AssistantFeature]: z.ZodType<AssistantSuggestionMap[F]>;
} = {
  'label-suggestion': labelSuggestionSchema,
  'unknown-source': unknownSourceExplanationSchema,
  'import-mapping': importMappingSuggestionSchema,
  'export-help': exportHelpSuggestionSchema,
};

/**
 * Reads the suggestions of one model response: a JSON object `{ "suggestions": [...] }`, already
 * parsed. Each item is validated on its own; items that fail are discarded, and at most
 * `MAX_SUGGESTIONS[feature]` are kept. Anything that is not such an object yields none.
 */
export function readAssistantSuggestions<F extends AssistantFeature>(
  feature: F,
  response: unknown,
): AssistantSuggestion<F>[] {
  if (typeof response !== 'object' || response === null) return [];
  const items = (response as { suggestions?: unknown }).suggestions;
  if (!Array.isArray(items)) return [];
  const schema = ASSISTANT_SUGGESTION_SCHEMAS[feature] as z.ZodType<AssistantSuggestion<F>>;
  const kept: AssistantSuggestion<F>[] = [];
  for (const item of items.slice(0, 50)) {
    const parsed = schema.safeParse(item);
    if (parsed.success) kept.push(parsed.data);
    if (kept.length >= MAX_SUGGESTIONS[feature]) break;
  }
  return kept;
}
