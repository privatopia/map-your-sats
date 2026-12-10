import {
  ASSISTANT_PLACEHOLDER_PATTERN,
  type AssistantFeatureContext,
  type AssistantTransactionFacts,
} from '../contextPacket';

/** Any feature's packet, as far as reading its references goes. */
interface PacketReferences {
  context: AssistantFeatureContext;
}

/**
 * Reading a model answer: the text is untrusted. It is cut to a bound, any reasoning block and
 * a surrounding code fence are removed, and the one JSON object is parsed. Anything else is
 * unreadable and yields no suggestion.
 */

/** Longest answer text that is read at all. */
export const MAX_ANSWER_LENGTH = 100_000;

const THINKING = /<think>[\s\S]*?<\/think>/gi;
const FENCE = /^```(?:json)?[ \t]*\n([\s\S]*?)\n?```$/i;

/** The JSON value of an answer, or `undefined` when the text holds no single JSON object. */
export function parseAnswerJson(text: string): unknown {
  if (typeof text !== 'string' || text.length > MAX_ANSWER_LENGTH) return undefined;
  let body = text.replace(THINKING, '').trim();
  const fenced = FENCE.exec(body);
  if (fenced) body = fenced[1].trim();
  if (!body.startsWith('{')) {
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start < 0 || end <= start) return undefined;
    body = body.slice(start, end + 1);
  }
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const LINK = /[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\bmailto:/i;

/** Whether model-written text carries a link; the assistant's answers never do. */
export const hasLink = (text: string): boolean => LINK.test(text);

const PLACEHOLDER_IN_TEXT = /\b(?:T[1-9]\d{0,5}(?::\d{1,5})?|[AC][1-9]\d{0,5})\b/g;

/** Placeholders a text mentions. */
export function placeholdersIn(text: string): string[] {
  return (text.match(PLACEHOLDER_IN_TEXT) ?? []).filter((match) =>
    ASSISTANT_PLACEHOLDER_PATTERN.test(match),
  );
}

const transactionsOf = (packet: PacketReferences): AssistantTransactionFacts[] =>
  packet.context.feature === 'label-suggestion' || packet.context.feature === 'unknown-source'
    ? [packet.context.transaction, ...packet.context.related]
    : [];

/** Every placeholder the packet sent: transactions, outputs, addresses, counterparties. */
export function sentPlaceholders(packet: PacketReferences): Set<string> {
  const sent = new Set<string>();
  for (const transaction of transactionsOf(packet)) {
    sent.add(transaction.ref);
    for (const io of [...transaction.inputs, ...transaction.outputs]) {
      if (io.ref) sent.add(io.ref);
      if (io.addressRef) sent.add(io.addressRef);
      if (io.counterpartyRef) sent.add(io.counterpartyRef);
    }
  }
  const { context } = packet;
  if (context.feature === 'label-suggestion' || context.feature === 'unknown-source')
    for (const counterparty of context.counterparties) sent.add(counterparty.ref);
  if (context.feature === 'unknown-source')
    for (const finding of context.findings) for (const ref of finding.refs) sent.add(ref);
  return sent;
}

/**
 * Whether free text from the model is fit to show beside this packet: no link, and every
 * placeholder it names was sent, so each maps back to a real item on screen.
 */
export function isGroundedText(text: string, sent: ReadonlySet<string>): boolean {
  return !hasLink(text) && placeholdersIn(text).every((ref) => sent.has(ref));
}
