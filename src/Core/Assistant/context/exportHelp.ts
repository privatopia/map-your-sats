import { MAX_PACKET_EXPORT_FORMATS, type AssistantExportFormat } from '../contextPacket';
import { finishAssistantPacket, type AssistantBuiltContext } from './packet';
import { AssistantPlaceholders, substituteIdentifiers } from './placeholders';
import type { AssistantKnownSecret } from './redactor';
import {
  assistantTierPolicy,
  resolveAssistantChoices,
  type AssistantProviderPrivacy,
} from './tierPolicy';

const MAX_QUESTION = 1_900;

export interface ExportHelpInput {
  provider: AssistantProviderPrivacy;
  /** The app's own description of its exports, the same for every user. The feature that
   * asks owns the catalogue; this builder only packs it. */
  formats: readonly AssistantExportFormat[];
  question?: string;
  secrets?: readonly AssistantKnownSecret[];
}

/** Context for explaining which export fits a purpose. It holds no workspace data. */
export function buildExportHelpContext(
  input: ExportHelpInput,
): AssistantBuiltContext<'export-help'> {
  const policy = assistantTierPolicy(input.provider);
  const choices = resolveAssistantChoices(policy);
  const placeholders = new AssistantPlaceholders();
  const question = input.question?.trim();
  return finishAssistantPacket({
    policy,
    choices,
    placeholders,
    secrets: input.secrets ?? [],
    precision: false,
    question: question
      ? (choices.localData
          ? question
          : substituteIdentifiers(question, placeholders, () => false)
        ).slice(0, MAX_QUESTION)
      : undefined,
    context: {
      feature: 'export-help',
      formats: input.formats
        .slice(0, MAX_PACKET_EXPORT_FORMATS)
        .map((format) => ({ ...format, contents: [...format.contents] })),
    },
  });
}
