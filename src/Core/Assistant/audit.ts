import { z } from 'zod';
import {
  ASSISTANT_ATTESTATION_STEPS,
  ASSISTANT_DATA_CATEGORIES,
  ASSISTANT_FEATURES,
  ASSISTANT_NOTICES,
  ASSISTANT_TIERS,
  type AssistantAttestationStep,
  type AssistantDataCategory,
  type AssistantFeature,
  type AssistantNotice,
  type AssistantTier,
} from './vocabulary';

/**
 * The audit log of requests that left the app, newest last. Until the workspace document gains
 * an `assistant` group it lives in session memory. Every entry says what was sent where; only
 * the newest `MAX_AUDIT_PAYLOADS` entries keep the exact payload. An API key never appears in
 * an entry. The user can clear the log.
 */
export const ASSISTANT_AUDIT_OUTCOMES = ['answered', 'failed', 'cancelled'] as const;
export type AssistantAuditOutcome = (typeof ASSISTANT_AUDIT_OUTCOMES)[number];

export interface AssistantAuditEntry {
  id: string;
  /** When the request was sent: ISO 8601 with offset. */
  time: string;
  providerName: string;
  /** Host and port only, from `assistantProviderHost`; never a path or query. */
  providerHost: string;
  tier: AssistantTier;
  model: string;
  feature: AssistantFeature;
  categories: AssistantDataCategory[];
  notices: AssistantNotice[];
  attestation: AssistantAttestationStep;
  /** UTF-8 size of the request body. */
  bytesSent: number;
  outcome: AssistantAuditOutcome;
  /** Suggestions that passed validation. */
  suggestions?: number;
  /** The exact text sent: the request body without its credential header. */
  payload?: string;
}

/** The receipt under an answer: who saw what. */
export type AssistantReceipt = Pick<
  AssistantAuditEntry,
  'providerName' | 'tier' | 'model' | 'attestation' | 'categories' | 'notices' | 'bytesSent'
>;

export const MAX_AUDIT_ENTRIES = 1_000;
export const MAX_AUDIT_PAYLOADS = 50;
export const MAX_AUDIT_PAYLOAD_LENGTH = 200_000;

export const assistantAuditEntrySchema: z.ZodType<AssistantAuditEntry> = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  time: z.iso.datetime({ offset: true }),
  providerName: z.string().trim().min(1).max(80),
  providerHost: z
    .string()
    .max(260)
    .regex(/^(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i),
  tier: z.enum(ASSISTANT_TIERS),
  model: z.string().trim().min(1).max(200),
  feature: z.enum(ASSISTANT_FEATURES),
  categories: z.array(z.enum(ASSISTANT_DATA_CATEGORIES)).max(ASSISTANT_DATA_CATEGORIES.length),
  notices: z.array(z.enum(ASSISTANT_NOTICES)).max(ASSISTANT_NOTICES.length),
  attestation: z.enum(ASSISTANT_ATTESTATION_STEPS),
  bytesSent: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  outcome: z.enum(ASSISTANT_AUDIT_OUTCOMES),
  suggestions: z.number().int().min(0).max(1_000).optional(),
  payload: z.string().max(MAX_AUDIT_PAYLOAD_LENGTH).optional(),
});

export const assistantAuditLogSchema: z.ZodType<AssistantAuditEntry[]> = z
  .array(assistantAuditEntrySchema)
  .max(MAX_AUDIT_ENTRIES)
  .refine(
    (entries) =>
      entries.filter((entry) => entry.payload !== undefined).length <= MAX_AUDIT_PAYLOADS,
    `At most ${MAX_AUDIT_PAYLOADS} entries keep their payload.`,
  );

/**
 * Appends an entry and applies the bounds: the oldest entries beyond `MAX_AUDIT_ENTRIES` are
 * dropped, and only the newest `MAX_AUDIT_PAYLOADS` keep their payload. A payload over
 * `MAX_AUDIT_PAYLOAD_LENGTH` is not kept. Returns a new array.
 */
export function appendAssistantAuditEntry(
  log: readonly AssistantAuditEntry[],
  entry: AssistantAuditEntry,
): AssistantAuditEntry[] {
  const added =
    entry.payload !== undefined && entry.payload.length > MAX_AUDIT_PAYLOAD_LENGTH
      ? withoutPayload(entry)
      : entry;
  const entries = [...log, added].slice(-MAX_AUDIT_ENTRIES);
  let payloads = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index].payload === undefined) continue;
    payloads += 1;
    if (payloads > MAX_AUDIT_PAYLOADS) entries[index] = withoutPayload(entries[index]);
  }
  return entries;
}

function withoutPayload(entry: AssistantAuditEntry): AssistantAuditEntry {
  const { payload: _payload, ...rest } = entry;
  return rest;
}

/** The receipt of an audit entry. */
export function assistantReceipt(entry: AssistantAuditEntry): AssistantReceipt {
  return {
    providerName: entry.providerName,
    tier: entry.tier,
    model: entry.model,
    attestation: entry.attestation,
    categories: entry.categories,
    notices: entry.notices,
    bytesSent: entry.bytesSent,
  };
}
