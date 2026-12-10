import type { AssistantE2eeScheme } from '../providerConfig';
import type { AssistantMessage } from '../request';
import type { AssistantAttestationStep } from '../vocabulary';

/**
 * The Chat Completions body the client sends: the prepared request's model and messages plus the
 * fixed options. Nothing else is ever added: no tools, no sampling options, no metadata, no
 * user ID.
 */
export interface AssistantChatBody {
  model: string;
  messages: AssistantMessage[];
  stream: true;
  store: false;
}

/** Fetches JSON with the client's options and error mapping; never sends the API key. */
export type AssistantCodecFetchJson = (url: string, signal?: AbortSignal) => Promise<unknown>;

export interface AssistantCodecContext {
  /** Base URL of the provider, from its validated configuration. */
  baseUrl: string;
  /**
   * GET of a JSON document, such as an attestation report, with the client's fetch options and
   * a size limit. Rejects with `AssistantProviderError` (status, network and timeout codes); the
   * codec should let that error through unchanged.
   */
  fetchJson: AssistantCodecFetchJson;
  /** Aborts on cancel and on the client's response timeout. */
  signal: AbortSignal;
}

/**
 * One request under end-to-end encryption, produced by `AssistantRequestCodec.open`.
 * The client sends `body` (after forcing `model`, `stream` and `store` back to their values),
 * adds `headers`, and hands every parsed answer chunk to `openChunk`. The client itself handles
 * HTTP errors and error objects in the stream before calling the codec, and reads no answer
 * text on its own while a codec is active.
 */
export interface AssistantCodecSession {
  /** The body with encrypted message content. Same number and roles of messages. */
  body: AssistantChatBody;
  /** Extra request headers. Names must start with `x-`; they cannot replace the client's own. */
  headers?: Readonly<Record<string, string>>;
  /** The attestation step reached before encrypting. Reported with the answer. */
  attestation: AssistantAttestationStep;
  /**
   * Opens one parsed stream chunk (or the whole answer of a server that did not stream) and
   * returns its plain text, possibly empty. Must throw on any readable text or anything else
   * that is not valid ciphertext for this session, so a provider cannot inject plaintext. The
   * thrown value is discarded and reported as `e2ee-failed`.
   */
  openChunk(chunk: unknown): string | Promise<string>;
  /** After the last chunk: returns any held-back text; may throw to discard the answer. */
  finish(): string | Promise<string>;
  /** Wipes session secrets on cancel and failure paths. Called at most once, never throws. */
  dispose?(): void;
}

/**
 * Seam for end-to-end encryption to an enclave (such as Venice E2EE). The provider client stays
 * one OpenAI-format client; a codec only transforms the body, adds headers and opens chunks.
 * A codec may refuse by throwing `AssistantProviderError` with `attestation-failed` or
 * `e2ee-failed`; an `AssistantProviderError` from `fetchJson` passes through unchanged; any
 * other thrown value becomes `e2ee-failed`. A provider configured with `e2ee` is never called
 * without the matching codec.
 */
export interface AssistantRequestCodec {
  readonly scheme: AssistantE2eeScheme;
  open(body: AssistantChatBody, context: AssistantCodecContext): Promise<AssistantCodecSession>;
}
