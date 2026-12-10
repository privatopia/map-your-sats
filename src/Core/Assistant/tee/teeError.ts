/**
 * Why an end-to-end encrypted request was refused. Every refusal stops the request before
 * anything is sent, or discards the answer when it is not wholly encrypted to this request's key.
 * An answer that passes is still not proof of where it came from (see `VENICE_E2EE_PROTECTION`).
 */
export const ASSISTANT_TEE_ERROR_CODES = [
  /** The attestation answer is missing a required field or has the wrong shape. */
  'attestation-malformed',
  /** The provider's own check of its enclave failed. */
  'attestation-rejected',
  /** The report names another model than the one asked for. */
  'model-mismatch',
  /** The report was not made for this request's fresh nonce (possible replay). */
  'nonce-mismatch',
  /** The enclave runs in debug mode, so its memory can be inspected. */
  'debug-enclave',
  /** The report is not an Intel TDX quote. */
  'not-tdx',
  /** The model's key is not the key the enclave's report commits to. */
  'key-not-bound',
  /** The attestation answer names two different model keys. */
  'key-mismatch',
  /** The request has earlier answers or no question, which would leave the device unencrypted. */
  'not-single-turn',
  /** The request was not prepared from a checked attestation. */
  'attestation-missing',
  /** The answer contains readable text where only ciphertext may appear. */
  'plaintext-response',
  /** The answer contains ciphertext that does not open with this request's key. */
  'undecryptable-response',
  /** The answer calls a tool although none was offered. */
  'unexpected-tool-call',
  /** The answer arrived after the request was finished or cancelled. */
  'session-closed',
] as const;
export type AssistantTeeErrorCode = (typeof ASSISTANT_TEE_ERROR_CODES)[number];

// Messages lead with the consequence for the user. They never repeat provider text, keys or
// ciphertext, and they never call the enclave "verified": the checks here are a first step.
const MESSAGES: Record<AssistantTeeErrorCode, string> = {
  'attestation-malformed':
    'Nothing was sent: the provider’s enclave report is incomplete or unreadable.',
  'attestation-rejected': 'Nothing was sent: the provider reports that its enclave check failed.',
  'model-mismatch': 'Nothing was sent: the enclave report is for a different model.',
  'nonce-mismatch': 'Nothing was sent: the enclave report was not made for this request.',
  'debug-enclave': 'Nothing was sent: the enclave runs in debug mode, which exposes its memory.',
  'not-tdx': 'Nothing was sent: the enclave report is not of a supported kind.',
  'key-not-bound':
    'Nothing was sent: the encryption key is not the one the enclave report commits to.',
  'key-mismatch': 'Nothing was sent: the provider named two different encryption keys.',
  'not-single-turn':
    'Nothing was sent: an encrypted request can carry one question without earlier answers.',
  'attestation-missing': 'Nothing was sent: the enclave report has not been checked.',
  'plaintext-response':
    'The answer was discarded: it contained unencrypted text although encryption was on.',
  'undecryptable-response':
    'The answer was discarded: part of it could not be decrypted on this device.',
  'unexpected-tool-call': 'The answer was discarded: it asked to run a tool that was not offered.',
  'session-closed': 'The answer was discarded: it arrived after the request had ended.',
};

/** A refused encrypted request or answer. The message never repeats provider content. */
export class AssistantTeeError extends Error {
  readonly code: AssistantTeeErrorCode;

  constructor(code: AssistantTeeErrorCode) {
    super(MESSAGES[code]);
    this.name = 'AssistantTeeError';
    this.code = code;
  }
}
