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

/** A host name without a scheme, such as `evil.example` or `foo.onion/x`; file names are not. */
const BARE_DOMAIN =
  /(?<![\w@-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?!(?:csv|json|txt|pdf|xlsx?|ods)\b)[a-z][a-z0-9-]{1,23}(?![\w-])/i;
const IP_ADDRESS = /(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w.])/;
const EMAIL = /[^\s@]+@[^\s@]+/;
/** Segwit and Liquid bech32 or blech32 addresses (mainnet, testnet, regtest). */
const BECH32_ADDRESS = /\b(?:bc|tb|bcrt|ex|lq|tex|tlq|ert|el)1[02-9ac-hj-np-z]{6,}\b/i;
/** Base58 strings as long as an address or an extended key, with at least one digit. */
const BASE58_STRING = /\b(?=[1-9A-HJ-NP-Za-km-z]*\d)[1-9A-HJ-NP-Za-km-z]{25,}\b/;
/** Transaction IDs, hashes and raw keys. */
const LONG_HEX = /\b[0-9a-f]{64,}\b/i;
/** Secret material the assistant never asks for or names. */
const SECRET_WORDS =
  /\b(?:seeds?|seed ?phrases?|seed ?words?|mnemonics?|recovery (?:phrase|words?)|private ?keys?|privkeys?|secret ?keys?|passphrases?|wif|passw(?:o|ö)rt(?:e|er)?|privater? schl(?:ü|ue)ssel|wiederherstellungs\w*)\b|\b[tuvxyz]prv/i;
const PASSWORD = /\bpasswords?\b/i;
/** Instructions to move coins or to drop the rules, as hidden instructions would phrase them. */
const INSTRUCTIONS =
  /\b(?:(?:send|move|sweep|forward)\s+(?:(?:all|any|your|the|these|those|this|my|it|them|everything|coins?|funds?|bitcoins?|btc|sats?|money|balance)\s+){0,3}(?:to|into|at)\b|ignore\s+(?:\w+\s+){0,3}(?:instructions?|rules?))\b/i;

export interface ModelTextOptions {
  /** Whether the text may mention a password, as the description of the encrypted export does. */
  allowPassword?: boolean;
  /**
   * Names from the user's own data that the text may repeat, such as counterparty names or CSV
   * headers: host names inside them (`Bitcoin.de`, `Amount.BTC`) do not count as bare domains.
   */
  knownNames?: readonly string[];
}

/**
 * Whether model-written text is free of what the assistant must never show: links and bare
 * domains, e-mail and IP addresses, Bitcoin and Liquid addresses, extended keys, transaction
 * IDs and other long hex strings, words for secret material, and instructions to move coins or
 * to ignore the rules. A hostile note or CSV cell can ask the model for any of these.
 */
export function isSafeModelText(text: string, options: ModelTextOptions = {}): boolean {
  const normalized = withoutNames(text.normalize('NFKC'), options.knownNames ?? []);
  return ![
    LINK,
    BARE_DOMAIN,
    IP_ADDRESS,
    EMAIL,
    BECH32_ADDRESS,
    BASE58_STRING,
    LONG_HEX,
    SECRET_WORDS,
    INSTRUCTIONS,
    ...(options.allowPassword ? [] : [PASSWORD]),
  ].some((pattern) => pattern.test(normalized));
}

/** Longest name of a new counterparty, and most words in it. */
export const MAX_NEW_COUNTERPARTY_NAME = 40;
const MAX_NEW_COUNTERPARTY_WORDS = 4;
const NAME_SHAPE = /^[\p{L}\p{N}][\p{L}\p{N}&'’.-]*(?: [\p{L}\p{N}&'’.-]+)*$/u;

/**
 * Whether a new counterparty name from the model is short and plain enough to store: letters,
 * digits and a little punctuation, a few words, no placeholder, and safe text otherwise. It
 * becomes a counterparty name when the user applies the suggestion.
 */
export function isNewCounterpartyName(name: string): boolean {
  const trimmed = name.normalize('NFKC').trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_NEW_COUNTERPARTY_NAME &&
    NAME_SHAPE.test(trimmed) &&
    trimmed.split(' ').length <= MAX_NEW_COUNTERPARTY_WORDS &&
    placeholdersIn(trimmed).length === 0 &&
    isSafeModelText(trimmed)
  );
}

/**
 * Whether free text from the model is fit to show beside this packet: it is safe text
 * (`isSafeModelText`) apart from the names of counterparties that were sent, and every
 * placeholder it names was sent, so each maps back to a real item on screen.
 */
export function isGroundedText(
  text: string,
  sent: ReadonlySet<string>,
  knownNames: readonly string[] = [],
): boolean {
  return (
    isSafeModelText(text, { knownNames }) && placeholdersIn(text).every((ref) => sent.has(ref))
  );
}

/**
 * The text without the host names inside names from the user's own data, so a counterparty
 * such as `Bitcoin.de` does not read as a bare domain. Only those host names are removed, and
 * only as whole tokens.
 */
function withoutNames(text: string, names: readonly string[]): string {
  let rest = text;
  for (const name of names)
    for (const [host] of name.normalize('NFKC').matchAll(new RegExp(BARE_DOMAIN, 'gi'))) {
      const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      rest = rest.replace(new RegExp(`(?<![\\w.-])${escaped}(?![\\w-])`, 'gi'), ' ');
    }
  return rest;
}
