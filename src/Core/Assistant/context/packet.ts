import {
  ASSISTANT_PACKET_VERSION,
  assistantContextPacketSchema,
  assistantPacketCategories,
  type AssistantContextFor,
  type AssistantContextPacket,
  type AssistantPlaceholderMap,
  type AssistantPrecision,
} from '../contextPacket';
import type { AssistantRedactionFinding } from '../redaction';
import {
  ASSISTANT_NOTICES,
  isRemoteTier,
  type AssistantDataCategory,
  type AssistantFeature,
  type AssistantNotice,
} from '../vocabulary';
import { placeholdersIn, type AssistantPlaceholders } from './placeholders';
import { createAssistantRedactor, type AssistantKnownSecret } from './redactor';
import type { AssistantResolvedChoices, AssistantTierPolicy } from './tierPolicy';

export type AssistantContextErrorCode =
  'transaction-not-found' | 'no-open-question' | 'empty-csv' | 'invalid-packet';

/** Thrown by the context builders. The message names the problem, never workspace data. */
export class AssistantContextError extends Error {
  readonly code: AssistantContextErrorCode;

  constructor(code: AssistantContextErrorCode, message: string) {
    super(message);
    this.name = 'AssistantContextError';
    this.code = code;
  }
}

/** A finished packet with everything the preview, the prompt and the map back need. */
export interface AssistantBuiltContext<F extends AssistantFeature = AssistantFeature> {
  /** Validated, after the secret floor. Exactly what the prompt is built from. */
  packet: AssistantContextPacket<F>;
  /** Placeholder to real value for every placeholder in the packet. Never sent. */
  placeholders: AssistantPlaceholderMap;
  /** Derived from the packet. */
  categories: AssistantDataCategory[];
  /** What the preview states before the user confirms. */
  notices: AssistantNotice[];
  /** What the secret floor removed; never the removed values. */
  redactions: readonly AssistantRedactionFinding[];
}

/**
 * Free text in a packet and the length it is clipped to once the secret floor has run over
 * the whole text. Builders pass free text in full; clipping first could cut a secret so that
 * the floor no longer recognises the part that remains. Clipping last also keeps a text
 * within its schema bound when a removed value is longer than what it replaced.
 */
const FREE_TEXT_LIMITS: Readonly<Record<string, number>> = {
  label: 480,
  note: 1_900,
  tags: 100,
  name: 190,
  platform: 100,
  header: 200,
  samples: 200,
  kindValues: 200,
  rows: 200,
};
const MAX_QUESTION = 1_900;

/**
 * The clip length of a string in a packet when it is free text, by its path. Enum values,
 * placeholders, ids and the app's own export catalogue are not free text.
 */
export function assistantPacketFreeText(path: readonly string[]): number | undefined {
  if (path.length === 1 && path[0] === 'question') return MAX_QUESTION;
  if (path[0] !== 'context' || path[1] === 'formats') return undefined;
  const field = [...path].reverse().find((segment) => !/^\d+$/.test(segment));
  return field !== undefined && Object.hasOwn(FREE_TEXT_LIMITS, field)
    ? FREE_TEXT_LIMITS[field]
    : undefined;
}

/** Every placeholder string a packet holds, in its fields or inside its text. */
function usedPlaceholders(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === 'string') for (const ref of placeholdersIn(value)) found.add(ref);
  else if (Array.isArray(value)) for (const entry of value) usedPlaceholders(entry, found);
  else if (value && typeof value === 'object')
    for (const entry of Object.values(value)) usedPlaceholders(entry, found);
  return found;
}

/** Output placeholders bring their transaction along, so `T1:0` always resolves `T1` too. */
function withTransactions(refs: ReadonlySet<string>): Set<string> {
  const result = new Set(refs);
  for (const ref of refs) {
    const colon = ref.indexOf(':');
    if (colon > 0) result.add(ref.slice(0, colon));
  }
  return result;
}

/** The notices for a finished packet. `privacy-mode-display-only` belongs to the screen. */
export function assistantContextNotices(
  packet: AssistantContextPacket,
  categories: readonly AssistantDataCategory[],
  policy: Pick<AssistantTierPolicy, 'providerSeesContent'>,
  extra: { headersOnly?: boolean; redacted?: boolean } = {},
): AssistantNotice[] {
  const has = (category: AssistantDataCategory) => categories.includes(category);
  const found = new Set<AssistantNotice>();
  const onchain = ['amounts-exact', 'amounts-rounded', 'times-exact', 'times-rounded'] as const;
  if (isRemoteTier(packet.tier) && onchain.some(has)) found.add('onchain-identifiable');
  if (has('labels')) found.add('labels-included');
  if (has('amounts-rounded')) found.add('amounts-rounded');
  if (has('times-rounded')) found.add('times-rounded');
  if (extra.headersOnly) found.add('headers-only');
  if (extra.redacted) found.add('content-redacted');
  if (policy.providerSeesContent) found.add('provider-sees-content');
  return ASSISTANT_NOTICES.filter((notice) => found.has(notice));
}

export interface FinishPacketInput<F extends AssistantFeature> {
  policy: AssistantTierPolicy;
  choices: AssistantResolvedChoices;
  context: AssistantContextFor<F>;
  placeholders: AssistantPlaceholders;
  question?: string;
  secrets: readonly AssistantKnownSecret[];
  /** Whether the context holds transactions, which makes the precision part of the packet. */
  precision: boolean;
  headersOnly?: boolean;
}

/** Runs the secret floor over the draft, validates it and derives categories and notices. */
export function finishAssistantPacket<F extends AssistantFeature>(
  input: FinishPacketInput<F>,
): AssistantBuiltContext<F> {
  const precision: AssistantPrecision | undefined = input.precision
    ? input.choices.precision
    : undefined;
  const draft: AssistantContextPacket<F> = {
    version: ASSISTANT_PACKET_VERSION,
    tier: input.policy.tier,
    ...(precision && { precision }),
    ...(input.question && { question: input.question }),
    context: input.context,
  };
  const redactor = createAssistantRedactor(input.secrets, { freeText: assistantPacketFreeText });
  const { value, findings } = redactor.redact(draft, input.policy.tier);
  const parsed = assistantContextPacketSchema.safeParse(value);
  if (!parsed.success)
    throw new AssistantContextError(
      'invalid-packet',
      'The request could not be prepared from this data.',
    );
  const validated: AssistantContextPacket = parsed.data;
  const packet = validated as unknown as AssistantContextPacket<F>;
  const categories = assistantPacketCategories(validated);
  return {
    packet,
    placeholders: input.placeholders.map(withTransactions(usedPlaceholders(packet))),
    categories,
    notices: assistantContextNotices(validated, categories, input.policy, {
      headersOnly: input.headersOnly,
      redacted: findings.length > 0,
    }),
    redactions: findings,
  };
}
