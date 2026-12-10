/**
 * Failures of the provider client. Every failure carries a fixed code and a fixed message; no
 * message, field or cause ever repeats provider response text, request content, a URL with a
 * path, or the API key. Provider error bodies can echo the key, so they are read only to pick a
 * code and then dropped.
 */
export const ASSISTANT_PROVIDER_ERROR_CODES = [
  /** The prepared request, credential or codec does not fit this provider. Nothing was sent. */
  'invalid-request',
  /** HTTP 401 or 403. */
  'unauthorized',
  /** HTTP 402. Never acted on: no payment offer in the response is read. */
  'payment-required',
  /** HTTP 404 on an endpoint: the address is not an OpenAI-compatible API. */
  'not-found',
  /** HTTP 404 (or 400) naming an unknown model. */
  'model-not-found',
  /** HTTP 429. `retryAfterSeconds` is set when the provider said when to retry. */
  'rate-limited',
  /** HTTP 413, a context-length error, or a request over the client's own size limit. */
  'request-too-large',
  /** Any other HTTP 4xx. */
  'rejected',
  /** HTTP 5xx, or an error object inside the stream. */
  'provider-error',
  /** The response could not be read as an OpenAI-format answer or exceeded the size limit. */
  'invalid-response',
  /** The stream ended before the provider marked the answer complete. */
  'incomplete',
  /** No response, or no new data, within the time limit. */
  'timeout',
  /** The caller cancelled. */
  'cancelled',
  /** The provider could not be reached; the browser gives no cause. */
  'network',
  /**
   * Firefox stopped a request carrying an API key to a provider whose CORS answer allows
   * headers only through a wildcard, which per the Fetch standard does not cover
   * `Authorization`.
   */
  'cors-authorization-blocked',
  /** The browser did not grant this site access to servers on this computer. */
  'local-permission-denied',
  /** A server on this computer answers but does not allow this site's origin (CORS). */
  'local-cors-not-allowed',
  /** Nothing answers at the loopback address, or the browser blocked it without saying why. */
  'local-unreachable',
  /** The page runs over plain http on a network address; browsers deny it loopback access. */
  'local-insecure-page',
  /** The end-to-end encryption codec could not encrypt or decrypt, or saw plaintext. */
  'e2ee-failed',
  /** The end-to-end encryption codec refused the enclave's attestation. Nothing was sent. */
  'attestation-failed',
] as const;
export type AssistantProviderErrorCode = (typeof ASSISTANT_PROVIDER_ERROR_CODES)[number];

/** Default English messages. The UI may replace them by code. */
const MESSAGES: Record<AssistantProviderErrorCode, string> = {
  'invalid-request': 'The request does not match this provider’s settings, so nothing was sent.',
  unauthorized: 'The provider refused the API key. Check the key in the provider settings.',
  'payment-required':
    'The provider refused the request for billing reasons. Check the API key and the account’s credit with the provider.',
  'not-found':
    'The provider address did not answer like an OpenAI-compatible API. Check the address; it usually ends in /v1.',
  'model-not-found':
    'The provider does not offer the selected model. Choose one from its current model list.',
  'rate-limited': 'The provider is limiting requests right now.',
  'request-too-large': 'The request is too large for this provider or model.',
  rejected: 'The provider rejected the request.',
  'provider-error': 'The provider failed to answer.',
  'invalid-response': 'The provider’s answer could not be read, so it was discarded.',
  incomplete: 'The answer broke off before it was complete, so it was discarded.',
  timeout: 'The provider did not answer in time.',
  cancelled: 'The request was cancelled.',
  network: 'The provider could not be reached.',
  'cors-authorization-blocked':
    'Firefox blocked sending the API key to this provider, because the provider does not explicitly allow the key header for this site. Use another browser for this provider until it changes that setting.',
  'local-permission-denied':
    'The browser blocked this site from reaching the model server on this computer. Allow local network access for this site in the browser’s site settings, then try again.',
  'local-cors-not-allowed':
    'The model server on this computer does not accept requests from this site. Add this site’s address to the server’s allowed origins (Ollama: OLLAMA_ORIGINS; LM Studio: enable CORS).',
  'local-unreachable':
    'The model server on this computer could not be reached. Check that it is running at this address, and that the browser allows this site to reach local network devices.',
  'local-insecure-page':
    'This page is opened over plain http on a network address, so the browser does not let it reach a model server on this computer. Open the app over https or on localhost.',
  'e2ee-failed': 'The end-to-end encrypted exchange failed, so no answer was used.',
  'attestation-failed': 'The provider’s enclave could not be checked, so nothing was sent.',
};

export interface AssistantProviderErrorDetails {
  /** HTTP status, when the provider answered with one. */
  status?: number;
  /** From a `Retry-After` header in seconds, at most one day. */
  retryAfterSeconds?: number;
  /**
   * UTF-8 size of the request body handed to the network before the failure; 0 when nothing
   * was handed over. The audit log records it.
   */
  bytesSent?: number;
}

export class AssistantProviderError extends Error {
  readonly code: AssistantProviderErrorCode;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly bytesSent: number;

  constructor(code: AssistantProviderErrorCode, details: AssistantProviderErrorDetails = {}) {
    super(MESSAGES[code]);
    this.name = 'AssistantProviderError';
    this.code = code;
    if (details.status !== undefined) this.status = details.status;
    if (details.retryAfterSeconds !== undefined) this.retryAfterSeconds = details.retryAfterSeconds;
    this.bytesSent = details.bytesSent ?? 0;
  }
}

/** The default message for a code. */
export const assistantProviderErrorMessage = (code: AssistantProviderErrorCode): string =>
  MESSAGES[code];

const MAX_RETRY_AFTER_SECONDS = 86_400;

/** Reads `Retry-After` as delay seconds; HTTP dates and anything else are ignored. */
export function retryAfterSeconds(value: string | null): number | undefined {
  if (!value || !/^\s*\d{1,6}\s*$/.test(value)) return undefined;
  const seconds = Number(value);
  return seconds <= MAX_RETRY_AFTER_SECONDS ? seconds : undefined;
}

/**
 * Error code and type strings from an OpenAI-format error body, lowercased. Used only to pick a
 * code; the strings never leave this module.
 */
function errorHints(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const error = (body as { error?: unknown }).error;
  const source = error && typeof error === 'object' ? error : body;
  const hints: string[] = [];
  for (const key of ['code', 'type'] as const) {
    const value = (source as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.length <= 100) hints.push(value.toLowerCase());
  }
  return hints.join(' ');
}

/** Maps an HTTP failure status (and the parsed error body, if any) to an error code. */
export function providerErrorCodeForStatus(
  status: number,
  body: unknown,
): AssistantProviderErrorCode {
  const hints = errorHints(body);
  const namesModel = /model[_ -]?not[_ -]?found|unknown[_ -]?model|invalid[_ -]?model/.test(hints);
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 402) return 'payment-required';
  if (status === 404) return namesModel ? 'model-not-found' : 'not-found';
  if (status === 413) return 'request-too-large';
  if (status === 429) return 'rate-limited';
  if (status >= 500) return 'provider-error';
  if (/context[_ -]?length|too[_ -]?long/.test(hints)) return 'request-too-large';
  if (namesModel) return 'model-not-found';
  return 'rejected';
}
