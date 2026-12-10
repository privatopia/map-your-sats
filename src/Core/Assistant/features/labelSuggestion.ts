import { RAMP_KINDS } from '../../Workspace/Counterparties/counterpartyRecords';
import type {
  AssistantContextPacket,
  AssistantLabelQuestion,
  LabelSuggestionContext,
} from '../contextPacket';
import type { LabelSuggestion } from '../suggestions';
import { isGroundedText, isNewCounterpartyName, sentPlaceholders } from './answer';
import type { AssistantFeaturePrompt } from './prompt';

/**
 * Label and source suggestions for a Provenance worklist question: a counterparty, ramp kind
 * or KYC class for one transaction or output, with the reasoning and what would confirm it.
 */

const QUESTIONS: Record<AssistantLabelQuestion, string> = {
  'inflow-sender':
    'Who sent the coins the user received in the transaction? Propose a counterparty (an existing one by its placeholder, or a new name) and its ramp kind.',
  'inflow-class':
    'The sender is known but not whether the coins came with identity checks. Propose a provenance class: "kyc" (bought or received through a service that verified the user\'s identity) or "noKyc".',
  'empty-pool':
    'The user withdrew from one of their own accounts before anything was paid into it. Propose a provenance class for the withdrawn coins: "kyc" or "noKyc".',
  'unresolved-link':
    'The inflow is linked to a payment the app has not loaded. Propose a provenance class for it: "kyc" or "noKyc".',
  'outflow-recipient':
    'The user paid an address outside their wallets without naming the recipient. Propose a counterparty (an existing one by its placeholder, or a new name) and its ramp kind.',
};

/** Questions answered by a class rather than by a counterparty. */
const CLASS_QUESTIONS: ReadonlySet<AssistantLabelQuestion> = new Set([
  'inflow-class',
  'empty-pool',
  'unresolved-link',
]);

const EXAMPLE: LabelSuggestion = {
  subject: 'T1',
  counterparty: { ref: 'C1' },
  rampKind: 'exchange',
  provenanceClass: 'kyc',
  reasoning: 'The note on T1 reads like an exchange withdrawal and C1 is that exchange.',
  confirmWith: 'The withdrawal in the exchange account history with the same amount and day.',
  confidence: 'medium',
};

export function labelSuggestionPrompt(
  packet: AssistantContextPacket<'label-suggestion'>,
): AssistantFeaturePrompt {
  const { context } = packet;
  return {
    task: 'You answer one open question about where coins came from or went to, so the user can record it. You propose; the user decides.',
    rules: [
      'context.transaction is the transaction the question is about; context.related are neighbouring transactions; context.counterparties are counterparties the user already has.',
      `"subject" is ${context.transaction.ref} or one of its outputs (such as ${context.transaction.ref}:0).`,
      'Reuse an existing counterparty by {"ref": "C1"} when it fits; propose {"name": "..."} only for a new one.',
      `"rampKind" is one of: ${RAMP_KINDS.join(', ')}. "provenanceClass" is "kyc" or "noKyc". "confidence" is "low", "medium" or "high".`,
      '"reasoning" names the facts from the data the suggestion rests on. "confirmWith" names evidence the user can check, such as a statement or a receipt.',
      'Never claim that an address or a transaction belongs to someone; wallet membership comes only from the "owner" field.',
    ],
    example: EXAMPLE,
    request: `Question for ${context.transaction.ref} (${context.question}): ${QUESTIONS[context.question]}`,
  };
}

const sameName = (a: string, b: string) =>
  a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Keeps the suggestions that fit the packet: the subject is the asked transaction or one of its
 * sent outputs, an existing counterparty was sent, the suggestion answers the question asked,
 * its text is safe (no link, domain, address, transaction ID, secret or instruction) and names
 * only placeholders that were sent, and a new counterparty name is short and plain. A new name
 * equal to an existing counterparty's becomes a reference to it.
 */
export function checkLabelSuggestions(
  suggestions: readonly LabelSuggestion[],
  packet: AssistantContextPacket<'label-suggestion'>,
): LabelSuggestion[] {
  const context: LabelSuggestionContext = packet.context;
  const subjects = new Set([
    context.transaction.ref,
    ...context.transaction.outputs.flatMap((output) => (output.ref ? [output.ref] : [])),
  ]);
  const known = new Map(
    context.counterparties.map((counterparty) => [counterparty.ref, counterparty]),
  );
  const sent = sentPlaceholders(packet);
  const knownNames = context.counterparties.flatMap((counterparty) =>
    counterparty.name ? [counterparty.name] : [],
  );
  const kept: LabelSuggestion[] = [];
  for (const suggestion of suggestions) {
    if (!subjects.has(suggestion.subject)) continue;
    let { counterparty } = suggestion;
    if (counterparty && 'ref' in counterparty && !known.has(counterparty.ref)) continue;
    if (counterparty && 'name' in counterparty) {
      const { name } = counterparty;
      const existing = context.counterparties.find(
        (candidate) => candidate.name !== undefined && sameName(candidate.name, name),
      );
      if (existing) counterparty = { ref: existing.ref };
    }
    if (CLASS_QUESTIONS.has(context.question)) {
      if (!suggestion.provenanceClass) continue;
    } else if (!counterparty && !suggestion.rampKind) continue;
    if (counterparty && 'name' in counterparty && !isNewCounterpartyName(counterparty.name))
      continue;
    const texts = [suggestion.reasoning, suggestion.confirmWith];
    if (!texts.every((text) => isGroundedText(text, sent, knownNames))) continue;
    kept.push(counterparty ? { ...suggestion, counterparty } : suggestion);
  }
  return kept;
}
