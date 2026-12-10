import { canonicalAddress } from '../../Workspace/entityReferences';
import type {
  AssistantPlaceholderKind,
  AssistantPlaceholderMap,
  AssistantPlaceholderTarget,
} from '../contextPacket';
import { findAddresses, OUTPOINT, TXID_TEXT } from './identifiers';

/**
 * Hands out the placeholders of one packet: `T1` for a transaction, `T1:0` for its output,
 * `A1` for an address and `C1` for a counterparty. The same value always gets the same
 * placeholder, and the map back to real values stays on this device.
 */
export class AssistantPlaceholders {
  readonly #targets = new Map<string, AssistantPlaceholderTarget>();
  readonly #refs = new Map<string, string>();
  readonly #next = { T: 0, A: 0, C: 0 };

  #allocate(prefix: 'T' | 'A' | 'C', kind: AssistantPlaceholderKind, value: string): string {
    const key = `${kind}\u0000${value}`;
    const existing = this.#refs.get(key);
    if (existing) return existing;
    const ref = `${prefix}${++this.#next[prefix]}`;
    this.#refs.set(key, ref);
    this.#targets.set(ref, { kind, value });
    return ref;
  }

  transaction(txid: string): string {
    return this.#allocate('T', 'transaction', txid.toLowerCase());
  }

  output(txid: string, vout: number): string {
    const ref = `${this.transaction(txid)}:${vout}`;
    const value = `${txid.toLowerCase()}:${vout}`;
    this.#refs.set(`output\u0000${value}`, ref);
    this.#targets.set(ref, { kind: 'output', value });
    return ref;
  }

  address(address: string): string {
    return this.#allocate('A', 'address', canonicalAddress(address));
  }

  counterparty(id: string): string {
    return this.#allocate('C', 'counterparty', id.toLowerCase());
  }

  /** The placeholder already given to a value, without handing out a new one. */
  existing(kind: AssistantPlaceholderKind, value: string): string | undefined {
    return this.#refs.get(`${kind}\u0000${value}`);
  }

  /** The map back, limited to `used` when given (the placeholders a packet actually holds). */
  map(used?: ReadonlySet<string>): AssistantPlaceholderMap {
    const map = new Map<string, AssistantPlaceholderTarget>();
    for (const [ref, target] of this.#targets)
      if (!used || used.has(ref)) map.set(ref, { ...target });
    return map;
  }
}

/** Placeholders inside text, as the model writes them in an answer. */
const PLACEHOLDER_TEXT =
  /(?<![0-9A-Za-z])(?:T[1-9]\d{0,5}:\d{1,5}|[TAC][1-9]\d{0,5})(?![0-9A-Za-z])/g;

/** The placeholders that occur in `text`. */
export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER_TEXT)].map((match) => match[0]);
}

/** What one placeholder stands for in this packet, or undefined if it was never sent. */
export function resolveAssistantPlaceholder(
  map: AssistantPlaceholderMap,
  ref: string,
): AssistantPlaceholderTarget | undefined {
  return map.get(ref.trim());
}

export type AssistantTextSegment =
  { text: string } | { text: string; ref: string; target: AssistantPlaceholderTarget };

/**
 * Splits an answer into plain text and placeholders this packet sent, so the screen can link
 * `T3` to the real transaction. Unknown placeholders stay plain text.
 */
export function assistantTextSegments(
  map: AssistantPlaceholderMap,
  text: string,
): AssistantTextSegment[] {
  const segments: AssistantTextSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(PLACEHOLDER_TEXT)) {
    const target = map.get(match[0]);
    if (!target) continue;
    if (match.index > last) segments.push({ text: text.slice(last, match.index) });
    segments.push({ text: match[0], ref: match[0], target });
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments;
}

/** Text with every known placeholder replaced by the real value, for display on this device. */
export function restoreAssistantPlaceholders(map: AssistantPlaceholderMap, text: string): string {
  return text.replace(PLACEHOLDER_TEXT, (ref) => map.get(ref)?.value ?? ref);
}

/**
 * Replaces on-chain identifiers in free text (labels, notes, the user's question) with
 * placeholders: outpoints and txids of transactions `isKnownTransaction` accepts, and every
 * address. A 64-character hex string that is not a known transaction stays for the secret
 * floor, which removes it on remote tiers: it may be a key.
 */
export function substituteIdentifiers(
  text: string,
  placeholders: AssistantPlaceholders,
  isKnownTransaction: (txid: string) => boolean,
): string {
  let result = text.replace(OUTPOINT, (whole, txid: string, vout: string) =>
    isKnownTransaction(txid.toLowerCase()) ? placeholders.output(txid, Number(vout)) : whole,
  );
  result = result.replace(TXID_TEXT, (txid) =>
    isKnownTransaction(txid.toLowerCase()) ? placeholders.transaction(txid) : txid,
  );
  const addresses = findAddresses(result);
  if (!addresses.length) return result;
  let out = '';
  let last = 0;
  for (const { start, end, address } of addresses) {
    if (start < last) continue;
    out += result.slice(last, start) + placeholders.address(address);
    last = end;
  }
  return out + result.slice(last);
}
