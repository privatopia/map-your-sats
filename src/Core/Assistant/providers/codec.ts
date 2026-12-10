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

export interface AssistantCodecContext {
  /** Base URL of the provider, from its validated configuration. */
  baseUrl: string;
  /** Fetch of the client's environment, for attestation requests. Never carries the API key. */
  fetch: typeof fetch;
  /** Aborts on cancel and on the client's response timeout. */
  signal: AbortSignal;
}

/**
 * One request under end-to-end encryption, produced by `AssistantRequestCodec.open`.
 * The client sends `body` (after forcing `model`, `stream` and `store` back to their values),
 * adds `headers`, and passes every streamed `delta.content` through `decodeContent`.
 */
export interface AssistantCodecSession {
  /** The body with encrypted message content. Same number and roles of messages. */
  body: AssistantChatBody;
  /** Extra request headers. Names must start with `x-`; they cannot replace the client's own. */
  headers?: Readonly<Record<string, string>>;
  /** The attestation step reached before encrypting. Reported with the answer. */
  attestation: AssistantAttestationStep;
  /**
   * Decrypts one streamed `delta.content`. Must throw on anything that is not valid ciphertext
   * for this session, so a provider cannot inject plaintext. The thrown value is discarded and
   * reported as `e2ee-failed`.
   */
  decodeContent(content: string): string | Promise<string>;
  /** Called once after the stream completed; may throw to discard the answer. */
  finish?(): void | Promise<void>;
}

/**
 * Seam for end-to-end encryption to an enclave (such as Venice E2EE). The provider client stays
 * one OpenAI-format client; a codec only transforms the body, adds headers and decodes content.
 * A codec may refuse by throwing `AssistantProviderError` with `attestation-failed` or
 * `e2ee-failed`; any other thrown value becomes `e2ee-failed`. A provider configured with
 * `e2ee` is never called without the matching codec.
 */
export interface AssistantRequestCodec {
  readonly scheme: AssistantE2eeScheme;
  open(body: AssistantChatBody, context: AssistantCodecContext): Promise<AssistantCodecSession>;
}
