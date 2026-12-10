import {
  ASSISTANT_FINDING_KINDS,
  type AssistantContextPacket,
  type AssistantFindingKind,
} from '../contextPacket';
import type { UnknownSourceExplanation } from '../suggestions';
import { isGroundedText, sentPlaceholders } from './answer';
import type { AssistantFeaturePrompt } from './prompt';

/**
 * Unknown-source explanation: what the app already derived for one transaction, in plain
 * words, and which question to answer next. The model explains the app's findings; it does not
 * add findings of its own.
 */

const FINDINGS: Record<AssistantFindingKind, string> = {
  'co-spent-outside-inputs':
    'inputs that are not the user\'s were spent in the same transaction as the user\'s inputs ("count" says how many)',
  'possible-own-wallet':
    'an address or output may belong to a wallet of the user that is not loaded; this is a hypothesis, not proof',
  'coinjoin-shape': 'the transaction has the shape of a CoinJoin (many equal outputs)',
  'missing-history': 'earlier transactions needed to trace the coins are not loaded',
  'linked-payment-missing': 'a payment the transaction is linked to is not loaded',
  'no-sender': 'no sender is recorded for the coins received',
};

const EXAMPLE: UnknownSourceExplanation = {
  subject: 'T1',
  summary:
    'T1 spent two inputs that are not yours together with yours, so part of the money came from someone else.',
  points: [
    {
      finding: 'co-spent-outside-inputs',
      text: 'T2:0 and T3:1 were spent with your input but are not in your wallets.',
    },
  ],
  nextQuestion: 'Did you pay together with someone else, for example in a shared payment?',
};

export function unknownSourcePrompt(
  packet: AssistantContextPacket<'unknown-source'>,
): AssistantFeaturePrompt {
  const { context } = packet;
  return {
    task: 'You explain in plain words what the app found about where the coins of one transaction came from, and which question the user should answer next.',
    rules: [
      'context.transaction is the transaction to explain; context.related are neighbouring transactions; context.findings is what the app derived.',
      `Finding kinds: ${ASSISTANT_FINDING_KINDS.map((kind) => `"${kind}": ${FINDINGS[kind]}`).join('; ')}.`,
      `"subject" is ${context.transaction.ref}. Each point's "finding" is the kind of a finding present in context.findings, or "other" for an observation from the transaction data itself.`,
      'Do not present a hypothesis as fact: a possible own wallet or a CoinJoin shape is a sign, not proof of ownership.',
      '"summary" is two or three sentences for a person who is not a Bitcoin expert. "nextQuestion" is one question the user can answer from their own records.',
    ],
    example: EXAMPLE,
    request: `Explain ${context.transaction.ref}.`,
  };
}

/**
 * Keeps an explanation that fits the packet: its subject is the transaction asked about, every
 * point names a finding the app sent (or `other`), and its text is safe (no link, domain,
 * address, transaction ID, secret or instruction) and names only placeholders that were sent.
 */
export function checkUnknownSourceExplanations(
  explanations: readonly UnknownSourceExplanation[],
  packet: AssistantContextPacket<'unknown-source'>,
): UnknownSourceExplanation[] {
  const { context } = packet;
  const findings = new Set<string>(context.findings.map((finding) => finding.kind));
  const sent = sentPlaceholders(packet);
  const knownNames = context.counterparties.flatMap((counterparty) =>
    counterparty.name ? [counterparty.name] : [],
  );
  return explanations.filter(
    (explanation) =>
      explanation.subject === context.transaction.ref &&
      explanation.points.every(
        (point) => point.finding === 'other' || findings.has(point.finding),
      ) &&
      [
        explanation.summary,
        explanation.nextQuestion,
        ...explanation.points.map((point) => point.text),
      ].every((text) => isGroundedText(text, sent, knownNames)),
  );
}
