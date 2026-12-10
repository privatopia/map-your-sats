import { bytesToHex } from '@noble/hashes/utils.js';
import type { AssistantMessage } from '../request';
import { isCheckedTeeAttestation, type AssistantTeeAttestation } from './veniceAttestation';
import { AssistantTeeError } from './teeError';
import {
  isVeniceSealed,
  uncompressedPublicKey,
  veniceKeyPair,
  veniceOpen,
  veniceSeal,
} from './veniceCrypto';

// Sealing a request to the attested model key and opening the answer.
//
// Venice encrypts only the content of `user` and `system` messages; `assistant` messages and
// tool definitions travel in plaintext. Requests are therefore single-turn: system messages
// and one user message, no earlier answers, no tools. Earlier context belongs inside the
// encrypted user message.
//
// Venice's sample client prints any answer text that is not hex as it is. Here every text in
// the answer must be ciphertext that opens with this request's key; anything readable is
// refused, so an answer is either wholly encrypted or discarded.
//
// Limit of Venice's current protocol: only the request is protected. The attestation binds the
// model key, so only the enclave can read the request. The client key travels as a plain
// header that nothing binds to the enclave, and an answer carries no signature. Whoever handles
// the request in plaintext transport (Venice's API front end, for one) can swap that header and
// read the answer, or seal an answer of its own to the client key. Ciphertext that opens here
// therefore shows neither that the answer came from the enclave nor that only this device
// could read it. `VENICE_E2EE_PROTECTION` states this for the receipt.

export const VENICE_E2EE_HEADERS = {
  clientPublicKey: 'X-Venice-TEE-Client-Pub-Key',
  modelPublicKey: 'X-Venice-TEE-Model-Pub-Key',
  signingAlgorithm: 'X-Venice-TEE-Signing-Algo',
} as const;

/**
 * What end-to-end encryption protects, so a receipt can claim only what holds.
 * `requestProtected`: only the attested enclave can read the request.
 * `answerProtected`: the answer is confidential to this device and comes from the enclave.
 */
export interface AssistantTeeProtection {
  readonly requestProtected: boolean;
  readonly answerProtected: boolean;
}

/**
 * Venice: the request is sealed to the attested model key; the answer is sealed to a client
 * key that nothing binds, so its confidentiality and origin hold only against a passive
 * provider. Binding the client key or a signed answer would be attestation step 2 work.
 */
export const VENICE_E2EE_PROTECTION: AssistantTeeProtection = Object.freeze({
  requestProtected: true,
  answerProtected: false,
});

/**
 * Opens the answer to one sealed request. Holds the request's secret key until closed.
 * An answer that opens is not proof that it came from the enclave or that nobody else read it;
 * see `VENICE_E2EE_PROTECTION`.
 */
export interface AssistantTeeAnswer {
  /**
   * Takes one parsed answer object: a streamed chunk (`choices[0].delta`) or a whole answer
   * (`choices[0].message`). Returns the decrypted text to append, possibly empty. Throws
   * `AssistantTeeError` for readable text, ciphertext that does not open, tool calls, or after
   * `finish`/`dispose`; the caller then discards the whole answer and calls `dispose`.
   * Chunks are opened in call order even when calls overlap.
   */
  open(chunk: unknown): Promise<string>;
  /** After the last chunk: returns any held-back text and wipes the key. */
  finish(): Promise<string>;
  /** Wipes the key without finishing, for cancel and error paths. Safe to call twice. */
  dispose(): void;
}

/** A request ready for the provider client to send. */
export interface AssistantTeeSealedRequest {
  /** Same roles and order as given; every content is ciphertext. */
  readonly messages: readonly AssistantMessage[];
  /** Added to the chat request beside the client's own headers. */
  readonly headers: Readonly<Record<string, string>>;
  readonly answer: AssistantTeeAnswer;
  /** What this request's encryption protects; the receipt must not claim more. */
  readonly protection: AssistantTeeProtection;
}

function assertSingleTurn(messages: readonly AssistantMessage[]): void {
  const users = messages.filter((message) => message.role === 'user').length;
  const allowed = messages.every(
    (message) =>
      (message.role === 'user' || message.role === 'system') && typeof message.content === 'string',
  );
  if (!allowed || users !== 1 || messages.at(-1)?.role !== 'user')
    throw new AssistantTeeError('not-single-turn');
}

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return typeof value === 'boolean' || typeof value === 'number';
}

/** Choice fields that may appear but carry no answer text. */
const CHOICE_METADATA = new Set(['index', 'finish_reason', 'stop_reason', 'delta', 'message']);
const TOOL_FIELDS = new Set(['tool_calls', 'function_call']);

/** The sealed `content` of one chunk, after refusing any readable text around it. */
function sealedContent(chunk: unknown): string | undefined {
  if (typeof chunk !== 'object' || chunk === null)
    throw new AssistantTeeError('undecryptable-response');
  const choices = (chunk as { choices?: unknown }).choices;
  if (choices === undefined || (Array.isArray(choices) && choices.length === 0)) return undefined;
  if (!Array.isArray(choices) || choices.length !== 1)
    throw new AssistantTeeError('undecryptable-response');
  const choice: unknown = choices[0];
  if (typeof choice !== 'object' || choice === null)
    throw new AssistantTeeError('undecryptable-response');
  for (const [name, value] of Object.entries(choice))
    if (!CHOICE_METADATA.has(name) && !isEmpty(value))
      throw new AssistantTeeError('plaintext-response');
  const record = choice as { delta?: unknown; message?: unknown };
  const part = record.delta ?? record.message;
  if (part === undefined || part === null) return undefined;
  if (typeof part !== 'object') throw new AssistantTeeError('undecryptable-response');

  let content: string | undefined;
  for (const [name, value] of Object.entries(part)) {
    if (name === 'role') continue;
    if (TOOL_FIELDS.has(name)) {
      if (!isEmpty(value)) throw new AssistantTeeError('unexpected-tool-call');
      continue;
    }
    if (isEmpty(value)) continue;
    // Readable text anywhere is refused; sealed side fields (such as reasoning) are not shown.
    if (typeof value !== 'string' || !isVeniceSealed(value))
      throw new AssistantTeeError('plaintext-response');
    if (name === 'content') content = value;
  }
  return content;
}

function openAnswer(secretKey: Uint8Array): AssistantTeeAnswer {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let active = true;
  let queue: Promise<unknown> = Promise.resolve();
  const close = () => {
    active = false;
    secretKey.fill(0);
  };
  const openOne = async (chunk: unknown): Promise<string> => {
    if (!active) throw new AssistantTeeError('session-closed');
    try {
      const sealed = sealedContent(chunk);
      if (sealed === undefined) return '';
      const bytes = await veniceOpen(sealed, secretKey);
      if (!active) throw new AssistantTeeError('session-closed');
      // A character may be split across chunks; the decoder holds its first bytes back.
      return decoder.decode(bytes, { stream: true });
    } catch (error) {
      close();
      if (error instanceof AssistantTeeError) throw error;
      throw new AssistantTeeError('undecryptable-response');
    }
  };
  return {
    open(chunk) {
      const next = queue.then(() => openOne(chunk));
      queue = next.catch(() => undefined);
      return next;
    },
    async finish() {
      await queue;
      if (!active) throw new AssistantTeeError('session-closed');
      try {
        return decoder.decode();
      } catch {
        throw new AssistantTeeError('undecryptable-response');
      } finally {
        close();
      }
    },
    dispose: close,
  };
}

/**
 * Seals a single-turn request to a model key checked by `checkVeniceAttestation` /
 * `attestVeniceModel`. Every request gets its own client key pair; every message its own
 * ephemeral key and IV.
 */
export async function sealVeniceRequest(
  attestation: AssistantTeeAttestation,
  messages: readonly AssistantMessage[],
): Promise<AssistantTeeSealedRequest> {
  if (!isCheckedTeeAttestation(attestation)) throw new AssistantTeeError('attestation-missing');
  assertSingleTurn(messages);
  const modelKey = uncompressedPublicKey(attestation.modelPublicKey);
  if (!modelKey) throw new AssistantTeeError('attestation-missing');
  const sealed = await Promise.all(
    messages.map(async (message) => ({
      role: message.role,
      content: await veniceSeal(message.content, modelKey),
    })),
  );
  const client = veniceKeyPair();
  return Object.freeze({
    messages: Object.freeze(sealed),
    headers: Object.freeze({
      [VENICE_E2EE_HEADERS.clientPublicKey]: bytesToHex(client.publicKey),
      [VENICE_E2EE_HEADERS.modelPublicKey]: attestation.modelPublicKey,
      [VENICE_E2EE_HEADERS.signingAlgorithm]: 'ecdsa',
    }),
    answer: openAnswer(client.secretKey),
    protection: VENICE_E2EE_PROTECTION,
  });
}
