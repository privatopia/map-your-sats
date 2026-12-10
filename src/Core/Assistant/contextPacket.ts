import { z } from 'zod';
import type { BridgeChain } from '../Workspace/Annotations/bridges';
import { RAMP_KINDS, type RampKind } from '../Workspace/Counterparties/counterpartyRecords';
import type { AttentionReason } from '../Workspace/Provenance/attention';
import type { ProvenanceTransactionKind } from '../Workspace/Provenance/provenance';
import type { ProvenanceClass } from '../Workspace/Provenance/provenanceTags';
import type { MappedColumnField } from '../Workspace/Trades/import/mapped';
import {
  ASSISTANT_DATA_CATEGORIES,
  ASSISTANT_LOCAL_ONLY_CATEGORIES,
  ASSISTANT_TIERS,
  type AssistantDataCategory,
  type AssistantFeature,
  type AssistantTier,
} from './vocabulary';

/**
 * The data one assistant request is built from: what the context builders select for a
 * feature and a tier, before it is turned into prompt text. A packet holds only data the tier
 * may receive; placeholders stand in for transactions, outputs, addresses and counterparties
 * on every tier, and the map back to real values (`AssistantPlaceholderMap`) stays on this
 * device. The categories a packet carries are derived from it, never declared.
 */

export const ASSISTANT_PACKET_VERSION = 1;

/**
 * Placeholder references: `T1` a transaction, `T1:0` its output, `A1` an address, `C1` a
 * counterparty. Numbering starts at 1 in each packet and means nothing outside it.
 */
export const ASSISTANT_PLACEHOLDER_PATTERN = /^(?:[TAC][1-9]\d{0,5}|T[1-9]\d{0,5}:\d{1,5})$/;
export const TRANSACTION_PLACEHOLDER_PATTERN = /^T[1-9]\d{0,5}$/;
export const OUTPUT_PLACEHOLDER_PATTERN = /^T[1-9]\d{0,5}:\d{1,5}$/;
export const ADDRESS_PLACEHOLDER_PATTERN = /^A[1-9]\d{0,5}$/;
export const COUNTERPARTY_PLACEHOLDER_PATTERN = /^C[1-9]\d{0,5}$/;

export type AssistantPlaceholderKind = 'transaction' | 'output' | 'address' | 'counterparty';

/** What a placeholder stands for: a txid, `txid:vout`, an address or a counterparty ID. */
export interface AssistantPlaceholderTarget {
  kind: AssistantPlaceholderKind;
  value: string;
}

/** Placeholder to real value, for one packet. Never sent; used to map answers back. */
export type AssistantPlaceholderMap = ReadonlyMap<string, AssistantPlaceholderTarget>;

/** One input or output of a transaction as the assistant sees it. */
export interface AssistantIoFacts {
  /** `T2:1`: the output itself, or for an input the output it spends when that is known. */
  ref?: string;
  /** Placeholder of the address. */
  addressRef?: string;
  /** Real address. Local tier only. */
  address?: string;
  /** Base units (sats, or the asset's units on Liquid). Absent means unknown, never zero. */
  amount?: number;
  /** Liquid only: ticker of a known asset such as `L-BTC`, or `other`. */
  asset?: string;
  /** Such as `p2wpkh` or `p2tr`. */
  scriptType?: string;
  /** Verified wallet membership; `unknown` when the app cannot tell. */
  owner: 'wallet' | 'outside' | 'unknown';
  label?: string;
  /** Placeholder of the linked counterparty. */
  counterpartyRef?: string;
}

export interface AssistantTransactionFacts {
  ref: string;
  /** Real transaction ID. Local tier only. */
  txid?: string;
  /** Absent means bitcoin. */
  chain?: BridgeChain;
  kind?: ProvenanceTransactionKind;
  /** Exact: ISO 8601 with offset. Rounded: `YYYY-MM-DD` or `YYYY-MM`, per the packet. */
  time?: string;
  confirmed?: boolean;
  /** sat/vB. */
  feeRate?: number;
  label?: string;
  note?: string;
  tags?: string[];
  inputs: AssistantIoFacts[];
  outputs: AssistantIoFacts[];
  /** Inputs or outputs left out to keep the packet small. */
  omittedInputs?: number;
  omittedOutputs?: number;
}

export interface AssistantCounterpartyFacts {
  ref: string;
  name?: string;
  rampKind?: RampKind;
  provenanceClass?: ProvenanceClass;
  platform?: string;
}

/** Things the app already derived for a transaction (`unknown-source`). */
export const ASSISTANT_FINDING_KINDS = [
  'co-spent-outside-inputs',
  'possible-own-wallet',
  'coinjoin-shape',
  'missing-history',
  'linked-payment-missing',
  'no-sender',
] as const;
export type AssistantFindingKind = (typeof ASSISTANT_FINDING_KINDS)[number];

export interface AssistantFinding {
  kind: AssistantFindingKind;
  /** Placeholders the finding is about. */
  refs: string[];
  /** Such as the number of co-spent outside inputs. */
  count?: number;
}

/** Worklist questions `label-suggestion` answers. */
export const ASSISTANT_LABEL_QUESTIONS = [
  'inflow-sender',
  'inflow-class',
  'empty-pool',
  'unresolved-link',
  'outflow-recipient',
] as const satisfies readonly AttentionReason[];
export type AssistantLabelQuestion = (typeof ASSISTANT_LABEL_QUESTIONS)[number];

export const ASSISTANT_PROVENANCE_CLASSES = [
  'kyc',
  'noKyc',
] as const satisfies readonly ProvenanceClass[];

export interface LabelSuggestionContext {
  feature: 'label-suggestion';
  question: AssistantLabelQuestion;
  transaction: AssistantTransactionFacts;
  /** Neighbouring transactions that help answer, such as the funding transaction. */
  related: AssistantTransactionFacts[];
  /** Counterparties the user already has, so a suggestion can reuse one. */
  counterparties: AssistantCounterpartyFacts[];
}

export interface UnknownSourceContext {
  feature: 'unknown-source';
  transaction: AssistantTransactionFacts;
  related: AssistantTransactionFacts[];
  findings: AssistantFinding[];
  counterparties: AssistantCounterpartyFacts[];
}

export interface AssistantCsvColumn {
  /** Header text exactly as in the file. */
  header: string;
  /** Up to three sample values. */
  samples?: string[];
}

export interface ImportMappingContext {
  feature: 'import-mapping';
  columns: AssistantCsvColumn[];
  /** Distinct values of the type column, when one is known. */
  kindValues?: string[];
  /** Full rows. Local tier only. */
  rows?: string[][];
  /** What `suggestMapping` already mapped; the model fills the gaps. */
  mapped: { field: MappedColumnField; header: string }[];
}

export interface AssistantExportFormat {
  /** Such as `kassiber` or `bip329`. */
  id: string;
  name: string;
  description: string;
  /** What the file will contain, one item per entry. */
  contents: string[];
}

export interface ExportHelpContext {
  feature: 'export-help';
  formats: AssistantExportFormat[];
}

export type AssistantFeatureContext =
  LabelSuggestionContext | UnknownSourceContext | ImportMappingContext | ExportHelpContext;

export type AssistantContextFor<F extends AssistantFeature> = Extract<
  AssistantFeatureContext,
  { feature: F }
>;

/**
 * Rounded amounts keep this many significant digits; amounts below 100 base units stay as
 * they are. 123,456 sats are sent as 120,000 and 1,049 as 1,000.
 */
export const ASSISTANT_ROUNDED_AMOUNT_DIGITS = 2;

/** Rounds an amount in base units to `ASSISTANT_ROUNDED_AMOUNT_DIGITS` significant digits. */
export function roundAssistantPacketAmount(amount: number): number {
  const digits = String(Math.trunc(amount)).length;
  if (digits <= ASSISTANT_ROUNDED_AMOUNT_DIGITS) return amount;
  const step = 10 ** (digits - ASSISTANT_ROUNDED_AMOUNT_DIGITS);
  return Math.round(amount / step) * step;
}

/** Whether an amount in base units already has the precision of a rounded packet. */
export function isRoundedAssistantAmount(amount: number): boolean {
  if (!Number.isSafeInteger(amount) || amount < 0) return false;
  const digits = String(amount).length;
  return (
    digits <= ASSISTANT_ROUNDED_AMOUNT_DIGITS ||
    amount % 10 ** (digits - ASSISTANT_ROUNDED_AMOUNT_DIGITS) === 0
  );
}

export interface AssistantPrecision {
  /** `rounded`: every amount satisfies `isRoundedAssistantAmount`. */
  amounts: 'exact' | 'rounded';
  times: 'exact' | 'day' | 'month';
}

export interface AssistantContextPacket<F extends AssistantFeature = AssistantFeature> {
  version: typeof ASSISTANT_PACKET_VERSION;
  tier: AssistantTier;
  /** Required whenever the context holds transactions. */
  precision?: AssistantPrecision;
  /** Text the user typed for this request. */
  question?: string;
  context: AssistantContextFor<F>;
}

// Bounds keep a packet small enough to preview and send.
export const MAX_PACKET_IOS = 200;
export const MAX_PACKET_RELATED = 10;
export const MAX_PACKET_COUNTERPARTIES = 100;
export const MAX_PACKET_FINDINGS = 20;
export const MAX_PACKET_COLUMNS = 100;
export const MAX_PACKET_KIND_VALUES = 200;
export const MAX_PACKET_ROWS = 50;
export const MAX_PACKET_EXPORT_FORMATS = 20;

const text = (max: number) => z.string().trim().min(1).max(max);
const transactionRef = z.string().regex(TRANSACTION_PLACEHOLDER_PATTERN);
const outputRef = z.string().regex(OUTPUT_PLACEHOLDER_PATTERN);
const addressRef = z.string().regex(ADDRESS_PLACEHOLDER_PATTERN);
const counterpartyRef = z.string().regex(COUNTERPARTY_PLACEHOLDER_PATTERN);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

const ioSchema = z.object({
  ref: outputRef.optional(),
  addressRef: addressRef.optional(),
  address: text(120).optional(),
  amount: count.optional(),
  asset: text(20).optional(),
  scriptType: z
    .string()
    .regex(/^[a-z0-9-]{1,20}$/)
    .optional(),
  owner: z.enum(['wallet', 'outside', 'unknown']),
  label: text(500).optional(),
  counterpartyRef: counterpartyRef.optional(),
});

const transactionSchema = z.object({
  ref: transactionRef,
  txid: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  chain: z.enum(['bitcoin', 'liquid']).optional(),
  kind: z.enum(['inflow', 'outflow', 'internal', 'mixed']).optional(),
  time: z.string().max(40).optional(),
  confirmed: z.boolean().optional(),
  feeRate: z.number().min(0).max(1_000_000).optional(),
  label: text(500).optional(),
  note: text(2000).optional(),
  tags: z.array(text(100)).max(50).optional(),
  inputs: z.array(ioSchema).max(MAX_PACKET_IOS),
  outputs: z.array(ioSchema).max(MAX_PACKET_IOS),
  omittedInputs: count.optional(),
  omittedOutputs: count.optional(),
});

const counterpartySchema = z.object({
  ref: counterpartyRef,
  name: text(200).optional(),
  rampKind: z.enum(RAMP_KINDS).optional(),
  provenanceClass: z.enum(ASSISTANT_PROVENANCE_CLASSES).optional(),
  platform: text(100).optional(),
});

const mappedFieldNames = [
  'date',
  'kind',
  'btc',
  'fiat',
  'currency',
  'fee',
  'feeCurrency',
  'txid',
  'address',
  'reference',
  'note',
  'counterparty',
  'paymentAccount',
  'account',
  'premium',
] as const satisfies readonly MappedColumnField[];
/** Every column field of the generic CSV importer, as an enum for schemas. */
export const ASSISTANT_MAPPED_FIELDS = mappedFieldNames;

const csvCell = z.string().max(200);

const contextSchema = z.discriminatedUnion('feature', [
  z.object({
    feature: z.literal('label-suggestion'),
    question: z.enum(ASSISTANT_LABEL_QUESTIONS),
    transaction: transactionSchema,
    related: z.array(transactionSchema).max(MAX_PACKET_RELATED),
    counterparties: z.array(counterpartySchema).max(MAX_PACKET_COUNTERPARTIES),
  }),
  z.object({
    feature: z.literal('unknown-source'),
    transaction: transactionSchema,
    related: z.array(transactionSchema).max(MAX_PACKET_RELATED),
    findings: z
      .array(
        z.object({
          kind: z.enum(ASSISTANT_FINDING_KINDS),
          refs: z.array(z.string().regex(ASSISTANT_PLACEHOLDER_PATTERN)).max(MAX_PACKET_IOS),
          count: count.optional(),
        }),
      )
      .max(MAX_PACKET_FINDINGS),
    counterparties: z.array(counterpartySchema).max(MAX_PACKET_COUNTERPARTIES),
  }),
  z.object({
    feature: z.literal('import-mapping'),
    columns: z
      .array(z.object({ header: csvCell, samples: z.array(csvCell).max(3).optional() }))
      .min(1)
      .max(MAX_PACKET_COLUMNS),
    kindValues: z.array(csvCell).max(MAX_PACKET_KIND_VALUES).optional(),
    rows: z.array(z.array(csvCell).max(MAX_PACKET_COLUMNS)).max(MAX_PACKET_ROWS).optional(),
    mapped: z
      .array(z.object({ field: z.enum(ASSISTANT_MAPPED_FIELDS), header: csvCell }))
      .max(ASSISTANT_MAPPED_FIELDS.length),
  }),
  z.object({
    feature: z.literal('export-help'),
    formats: z
      .array(
        z.object({
          id: z.string().regex(/^[a-z0-9-]{1,40}$/),
          name: text(100),
          description: text(1000),
          contents: z.array(text(300)).max(20),
        }),
      )
      .min(1)
      .max(MAX_PACKET_EXPORT_FORMATS),
  }),
]);

const transactionsOf = (context: AssistantFeatureContext): AssistantTransactionFacts[] =>
  context.feature === 'label-suggestion' || context.feature === 'unknown-source'
    ? [context.transaction, ...context.related]
    : [];

/**
 * Columns whose values are transaction IDs, addresses or references to them. On remote tiers
 * the packet names such a column but carries none of its values.
 */
export const ASSISTANT_IDENTIFIER_COLUMN_FIELDS = [
  'txid',
  'address',
  'reference',
] as const satisfies readonly MappedColumnField[];

/** A transaction ID inside text: exactly 64 hex digits, not part of a longer hex run. */
export const ASSISTANT_TXID_TEXT_PATTERN = /(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/;

function* stringsOf(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const item of value) yield* stringsOf(item);
  else if (value && typeof value === 'object')
    for (const item of Object.values(value)) yield* stringsOf(item);
}

const countersOf = (context: AssistantFeatureContext): AssistantCounterpartyFacts[] =>
  context.feature === 'label-suggestion' || context.feature === 'unknown-source'
    ? context.counterparties
    : [];

/** The categories of data a packet carries, in `ASSISTANT_DATA_CATEGORIES` order. */
export function assistantPacketCategories(
  packet: Pick<AssistantContextPacket, 'context' | 'precision' | 'question'>,
): AssistantDataCategory[] {
  const found = new Set<AssistantDataCategory>();
  const { context } = packet;
  const transactions = transactionsOf(context);
  if (transactions.length) found.add('transaction-structure').add('placeholders');
  for (const transaction of transactions) {
    if (transaction.txid) found.add('txids');
    if (transaction.time)
      found.add(packet.precision?.times === 'exact' ? 'times-exact' : 'times-rounded');
    if (transaction.label || transaction.note || transaction.tags?.length) found.add('labels');
    for (const io of [...transaction.inputs, ...transaction.outputs]) {
      if (io.address) found.add('addresses');
      if (io.amount !== undefined)
        found.add(packet.precision?.amounts === 'exact' ? 'amounts-exact' : 'amounts-rounded');
      if (io.label) found.add('labels');
    }
  }
  for (const counterparty of countersOf(context)) {
    found.add('placeholders');
    if (counterparty.name || counterparty.platform) found.add('labels');
  }
  if (context.feature === 'unknown-source' && context.findings.length)
    found.add('derived-provenance');
  if (context.feature === 'import-mapping') {
    found.add('csv-headers');
    if (context.columns.some((column) => column.samples?.length) || context.kindValues?.length)
      found.add('csv-samples');
    if (context.rows?.length) found.add('csv-rows');
  }
  if (context.feature === 'export-help') found.add('export-formats');
  if (packet.question) found.add('user-question');
  // A txid typed into a label, note, CSV cell or question is still a txid.
  for (const value of stringsOf([context, packet.question]))
    if (ASSISTANT_TXID_TEXT_PATTERN.test(value)) found.add('txids');
  return ASSISTANT_DATA_CATEGORIES.filter((category) => found.has(category));
}

const exactTime = z.iso.datetime({ offset: true });
const DAY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;

const timeMatches = (time: string, precision: AssistantPrecision['times']) =>
  precision === 'exact'
    ? exactTime.safeParse(time).success
    : (precision === 'day' ? DAY : MONTH).test(time);

/**
 * Validates a packet as the last gate before its prompt is built and previewed. Beyond shape
 * and bounds it enforces the floor that holds on every remote tier: no `txid` or `address`
 * fields, no 64-hex-digit run in any text, no full CSV rows and no sample values of a column
 * mapped to an identifier (`ASSISTANT_IDENTIFIER_COLUMN_FIELDS`). Addresses inside free text
 * (labels, notes, names, CSV cells, the question) are not recognised here: finding them needs
 * checksums, and removing them is the job of the `AssistantRedactor` that runs before this
 * gate. Times and amounts must match the declared precision. Unknown fields are dropped.
 */
export const assistantContextPacketSchema: z.ZodType<AssistantContextPacket> = z
  .object({
    version: z.literal(ASSISTANT_PACKET_VERSION),
    tier: z.enum(ASSISTANT_TIERS),
    precision: z
      .object({
        amounts: z.enum(['exact', 'rounded']),
        times: z.enum(['exact', 'day', 'month']),
      })
      .optional(),
    question: text(2000).optional(),
    context: contextSchema,
  })
  .superRefine((packet, issues) => {
    const transactions = transactionsOf(packet.context);
    if (transactions.length && !packet.precision)
      issues.addIssue({
        code: 'custom',
        path: ['precision'],
        message: 'A packet with transactions states the precision of amounts and times.',
      });
    for (const transaction of transactions)
      if (
        transaction.time &&
        packet.precision &&
        !timeMatches(transaction.time, packet.precision.times)
      )
        issues.addIssue({
          code: 'custom',
          path: ['context'],
          message: 'A transaction time does not match the declared precision.',
        });
    if (packet.precision?.amounts === 'rounded')
      for (const transaction of transactions)
        if (
          [...transaction.inputs, ...transaction.outputs].some(
            (io) => io.amount !== undefined && !isRoundedAssistantAmount(io.amount),
          )
        )
          issues.addIssue({
            code: 'custom',
            path: ['context'],
            message: 'An amount is more precise than the declared rounding.',
          });
    if (packet.tier !== 'local') {
      const categories = assistantPacketCategories(packet);
      for (const category of ASSISTANT_LOCAL_ONLY_CATEGORIES)
        if (categories.includes(category))
          issues.addIssue({
            code: 'custom',
            path: ['context'],
            message: `A ${packet.tier} packet cannot carry ${category}.`,
          });
      const { context } = packet;
      if (context.feature === 'import-mapping') {
        const identifierHeaders = new Set(
          context.mapped
            .filter(({ field }) =>
              (ASSISTANT_IDENTIFIER_COLUMN_FIELDS as readonly string[]).includes(field),
            )
            .map(({ header }) => header),
        );
        context.columns.forEach((column, index) => {
          if (column.samples?.length && identifierHeaders.has(column.header))
            issues.addIssue({
              code: 'custom',
              path: ['context', 'columns', index, 'samples'],
              message: `A ${packet.tier} packet cannot carry samples of an identifier column.`,
            });
        });
      }
    }
  });
