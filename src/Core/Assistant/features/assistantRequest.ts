import {
  assistantContextPacketSchema,
  assistantPacketCategories,
  type AssistantContextPacket,
  type AssistantPlaceholderMap,
} from '../contextPacket';
import type { AssistantRedactor } from '../redaction';
import type { AssistantMessage, AssistantPreparedRequest } from '../request';
import {
  MAX_SUGGESTIONS,
  readAssistantSuggestions,
  type AssistantSuggestion,
} from '../suggestions';
import { ASSISTANT_NOTICES, type AssistantFeature, type AssistantNotice } from '../vocabulary';
import { parseAnswerJson } from './answer';
import { checkExportHelpSuggestions, exportHelpPrompt } from './exportHelp';
import { checkImportMappingSuggestions, importMappingPrompt } from './importMapping';
import { checkLabelSuggestions, labelSuggestionPrompt } from './labelSuggestion';
import { assistantMessages, type AssistantFeaturePrompt } from './prompt';
import { checkUnknownSourceExplanations, unknownSourcePrompt } from './unknownSource';

/**
 * The two ends of one assistant request for a feature: the messages built from a context
 * packet, and the suggestions read back from the answer. Both are pure; nothing here sends a
 * request or writes to the workspace.
 */

interface FeatureDefinition<F extends AssistantFeature> {
  prompt: (packet: AssistantContextPacket<F>) => AssistantFeaturePrompt;
  check: (
    suggestions: readonly AssistantSuggestion<F>[],
    packet: AssistantContextPacket<F>,
  ) => AssistantSuggestion<F>[];
}

const FEATURES: { [F in AssistantFeature]: FeatureDefinition<F> } = {
  'label-suggestion': { prompt: labelSuggestionPrompt, check: checkLabelSuggestions },
  'unknown-source': { prompt: unknownSourcePrompt, check: checkUnknownSourceExplanations },
  'import-mapping': { prompt: importMappingPrompt, check: checkImportMappingSuggestions },
  'export-help': { prompt: exportHelpPrompt, check: checkExportHelpSuggestions },
};

/** The packet for `feature` after the last validation gate, or `undefined` when it fails. */
function validPacket<F extends AssistantFeature>(
  feature: F,
  packet: AssistantContextPacket<F>,
): AssistantContextPacket<F> | undefined {
  const parsed = assistantContextPacketSchema.safeParse(packet);
  return parsed.success && parsed.data.context.feature === feature
    ? (parsed.data as unknown as AssistantContextPacket<F>)
    : undefined;
}

export interface AssistantRequestInput<F extends AssistantFeature> {
  providerId: string;
  model: string;
  feature: F;
  /** The packet from the context builder, for the provider's tier. */
  packet: AssistantContextPacket<F>;
  placeholders: AssistantPlaceholderMap;
  /** Notices of the context builder's tier policy (rounding, headers only, labels). */
  notices: readonly AssistantNotice[];
  /** The secret floor, run once more over the assembled messages. */
  redactor: AssistantRedactor;
}

/**
 * Builds the request the preview shows and the provider client sends: one system and one user
 * message, the categories derived from the packet and the notices. The packet is validated
 * again first; a packet that fails (wrong feature, out of bounds, real txids, addresses or rows
 * on a remote tier) gives `undefined` and nothing to send. When the redactor removes anything
 * from the messages, `content-redacted` is added.
 */
export function prepareAssistantRequest<F extends AssistantFeature>(
  input: AssistantRequestInput<F>,
): AssistantPreparedRequest<F> | undefined {
  const { feature, redactor } = input;
  const packet = validPacket(feature, input.packet);
  if (!packet) return undefined;
  const definition = FEATURES[feature] as FeatureDefinition<F>;
  // The packet's context is one feature's; widen it for the feature-independent helpers.
  const anyPacket = packet as unknown as AssistantContextPacket;
  const built = assistantMessages(
    feature,
    definition.prompt(packet),
    MAX_SUGGESTIONS[feature],
    anyPacket,
  );
  const redacted = redactor.redact<AssistantMessage[]>(built, packet.tier);
  const notices = new Set<AssistantNotice>(input.notices);
  if (redacted.findings.length) notices.add('content-redacted');
  return {
    providerId: input.providerId,
    feature,
    tier: packet.tier,
    model: input.model,
    messages: redacted.value,
    categories: assistantPacketCategories(anyPacket),
    notices: ASSISTANT_NOTICES.filter((notice) => notices.has(notice)),
    placeholders: input.placeholders,
  };
}

/** What was read from one answer. */
export interface AssistantAnswer<F extends AssistantFeature> {
  /** Suggestions that passed the schema and the checks against the packet. */
  suggestions: AssistantSuggestion<F>[];
  /** Whether the answer held a JSON object at all. */
  readable: boolean;
  /** Items in the answer that were discarded. */
  discarded: number;
}

/**
 * Reads the suggestions of one answer against the packet its request was built from. The
 * answer text is untrusted: each item must pass the feature's schema
 * (`readAssistantSuggestions`) and the feature's checks against the packet, or it is dropped.
 * Nothing is applied; the user applies a suggestion through the existing editors.
 */
export function readAssistantAnswer<F extends AssistantFeature>(
  feature: F,
  text: string,
  packet: AssistantContextPacket<F>,
): AssistantAnswer<F> {
  const json = parseAnswerJson(text);
  const items = (json as { suggestions?: unknown } | undefined)?.suggestions;
  const offered = Array.isArray(items) ? items.length : 0;
  const valid = validPacket(feature, packet);
  if (!json || !valid) return { suggestions: [], readable: json !== undefined, discarded: offered };
  const definition = FEATURES[feature] as FeatureDefinition<F>;
  const suggestions = definition.check(readAssistantSuggestions(feature, json), valid);
  return { suggestions, readable: true, discarded: offered - suggestions.length };
}
