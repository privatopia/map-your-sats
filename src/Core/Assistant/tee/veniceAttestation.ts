import { bytesToHex } from '@noble/hashes/utils.js';
import { z } from 'zod';
import type { AssistantAttestationStep } from '../vocabulary';
import { decodeTdxQuoteText, parseTdxQuote } from './tdxQuote';
import { AssistantTeeError } from './teeError';
import { hexBytes, publicKeyAddress, uncompressedPublicKey } from './veniceCrypto';

// Attestation step 1 for Venice's end-to-end encrypted models: the enclave's Intel TDX report
// must carry this request's fresh nonce, commit to the model key the request will be sealed
// to, and come from an enclave that is not in debug mode. The report's own signature chain
// (Intel and Nvidia) is step 2 and is not checked here, so the result is never "verified".
//
// Venice's answer comes in two shapes, depending on who runs the model's enclave:
// - models run by NEAR AI: `signing_key` and `signing_public_key` (equal), `info`, ...
// - `-p` models run by Phala: `signing_public_key`, `attestation.report_data`,
//   `attestation.workload_keyset.e2ee_public_keys`, ...
// Both carry `intel_quote` (hex, although the docs say base64), `nonce`, `model`,
// `signing_address`, `verified` and `tee_provider`. In both, the quote's report data is
// `signing address (20 bytes) || 12 zero bytes || nonce (32 bytes)`, where the signing address
// is the last 20 bytes of keccak-256 over the uncompressed model key without its prefix.

export const VENICE_ATTESTATION_NONCE_BYTES = 32;
const ADDRESS_BYTES = 20;
const NONCE_OFFSET = 32;
/** Cap on text fields copied out of the answer; quotes are a few kilobytes. */
const MAX_FIELD_LENGTH = 200_000;

const text = z.string().max(MAX_FIELD_LENGTH);

const veniceAttestationAnswerSchema = z.object({
  verified: z.boolean(),
  nonce: text,
  model: text,
  tee_provider: text.optional(),
  intel_quote: text,
  signing_key: text.optional(),
  signing_public_key: text.optional(),
  signing_address: text.optional(),
  attestation: z
    .object({
      report_data: text.optional(),
      workload_keyset: z
        .object({
          e2ee_public_keys: z
            .array(z.object({ algo: text, public_key: text }))
            .max(100)
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

/**
 * A model key whose binding to a non-debug TDX report with a fresh nonce was checked here.
 * It covers the request only: a request sealed to this key can be read only inside the enclave
 * the report describes. It says nothing about the answer, whose confidentiality and origin hold
 * only against a passive provider (see `VENICE_E2EE_PROTECTION`).
 */
export interface AssistantTeeAttestation {
  readonly scheme: 'venice-e2ee';
  /** Plan step 1. The UI must never call this step "verified". */
  readonly step: Extract<AssistantAttestationStep, 'report-bound'>;
  readonly model: string;
  /**
   * Who runs the enclave, as Venice states it (`near-ai`, `phala`); a provider claim. Only
   * lowercase letters, digits and hyphens survive; anything else becomes `undefined`.
   */
  readonly operator: string | undefined;
  /** The model key the request is sealed to: 130 lowercase hex characters, `04…`. */
  readonly modelPublicKey: string;
  /** `0x` and 40 lowercase hex characters, derived here from the model key. */
  readonly signingAddress: string;
  /** Measurement of the enclave's initial contents, for later steps. */
  readonly mrtd: string;
  /** The nonce this device chose, 64 lowercase hex characters. */
  readonly nonce: string;
}

const checked = new WeakSet<AssistantTeeAttestation>();

/** Whether this object came from `checkVeniceAttestation` in this session. */
export function isCheckedTeeAttestation(value: unknown): value is AssistantTeeAttestation {
  return typeof value === 'object' && value !== null && checked.has(value as never);
}

/** A fresh 32-byte nonce as lowercase hex. */
export function veniceAttestationNonce(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(VENICE_ATTESTATION_NONCE_BYTES)));
}

/** `GET {baseUrl}/tee/attestation?model=…&nonce=…` (public; no key needed). */
export function veniceAttestationUrl(baseUrl: string, model: string, nonce: string): string {
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}/tee/attestation`);
  url.searchParams.set('model', model);
  url.searchParams.set('nonce', nonce);
  return url.toString();
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

function modelKey(answer: z.infer<typeof veniceAttestationAnswerSchema>): Uint8Array {
  const named = [answer.signing_key, answer.signing_public_key].filter(
    (value): value is string => value !== undefined && value !== '',
  );
  if (named.length === 0) throw new AssistantTeeError('attestation-malformed');
  const keys = named.map(uncompressedPublicKey);
  const [key] = keys;
  if (!key || keys.some((other) => !other)) throw new AssistantTeeError('attestation-malformed');
  if (keys.some((other) => other && !sameBytes(other, key)))
    throw new AssistantTeeError('key-mismatch');
  // A Phala keyset lists the enclave's encryption keys; a secp256k1 entry must be this key.
  for (const entry of answer.attestation?.workload_keyset?.e2ee_public_keys ?? []) {
    if (!entry.algo.toLowerCase().startsWith('secp256k1')) continue;
    const listed = uncompressedPublicKey(entry.public_key);
    if (!listed || !sameBytes(listed, key)) throw new AssistantTeeError('key-mismatch');
  }
  return key;
}

/**
 * Checks Venice's attestation answer for `expected.model` against the nonce this device chose.
 * Returns the checked model key, or throws `AssistantTeeError`; nothing may be sent then.
 * `verified: true` is required but not relied on: it is Venice's claim, not a check made here.
 */
export function checkVeniceAttestation(
  answer: unknown,
  expected: { model: string; nonce: string },
): AssistantTeeAttestation {
  const nonce = expected.nonce.toLowerCase();
  const nonceBytes = hexBytes(nonce);
  if (nonceBytes?.length !== VENICE_ATTESTATION_NONCE_BYTES)
    throw new RangeError('The attestation nonce must be 32 bytes of hex.');

  const parsed = veniceAttestationAnswerSchema.safeParse(answer);
  if (!parsed.success) throw new AssistantTeeError('attestation-malformed');
  const data = parsed.data;
  if (data.verified !== true) throw new AssistantTeeError('attestation-rejected');
  if (data.model !== expected.model) throw new AssistantTeeError('model-mismatch');
  if (data.nonce.toLowerCase() !== nonce) throw new AssistantTeeError('nonce-mismatch');

  const key = modelKey(data);
  const quoteBytes = decodeTdxQuoteText(data.intel_quote);
  if (!quoteBytes) throw new AssistantTeeError('attestation-malformed');
  const quote = parseTdxQuote(quoteBytes);
  if (quote.debug) throw new AssistantTeeError('debug-enclave');

  const reportData = quote.reportData;
  if (!sameBytes(reportData.subarray(NONCE_OFFSET), nonceBytes))
    throw new AssistantTeeError('nonce-mismatch');
  const address = publicKeyAddress(key);
  if (
    !sameBytes(reportData.subarray(0, ADDRESS_BYTES), address) ||
    reportData.subarray(ADDRESS_BYTES, NONCE_OFFSET).some((byte) => byte !== 0)
  )
    throw new AssistantTeeError('key-not-bound');
  const signingAddress = `0x${bytesToHex(address)}`;
  if (data.signing_address !== undefined && data.signing_address.toLowerCase() !== signingAddress)
    throw new AssistantTeeError('key-mismatch');
  // Phala repeats the report data beside the quote; a copy that differs is a broken answer.
  const copy = data.attestation?.report_data;
  if (copy !== undefined) {
    const copyBytes = hexBytes(copy);
    if (!copyBytes || !sameBytes(copyBytes, reportData))
      throw new AssistantTeeError('attestation-malformed');
  }

  const operator = data.tee_provider?.toLowerCase();
  const result: AssistantTeeAttestation = Object.freeze({
    scheme: 'venice-e2ee',
    step: 'report-bound',
    model: data.model,
    operator: operator && /^[a-z0-9-]{1,40}$/.test(operator) ? operator : undefined,
    modelPublicKey: bytesToHex(key),
    signingAddress,
    mrtd: quote.mrtd,
    nonce,
  });
  checked.add(result);
  return result;
}

/**
 * Fetches JSON for a URL. Supplied by the provider client, which owns headers, timeouts and
 * error mapping. It must reject on a non-2xx status or a body that is not JSON.
 */
export type AssistantTeeFetchJson = (url: string, signal?: AbortSignal) => Promise<unknown>;

export interface AssistantTeeAttestInput {
  /** Provider base URL as in `AssistantProviderConfig`, such as `https://api.venice.ai/api/v1`. */
  baseUrl: string;
  model: string;
  fetchJson: AssistantTeeFetchJson;
  signal?: AbortSignal;
}

/** Fetches a fresh attestation for the model and checks it (step 1). */
export async function attestVeniceModel(
  input: AssistantTeeAttestInput,
): Promise<AssistantTeeAttestation> {
  const nonce = veniceAttestationNonce();
  const answer = await input.fetchJson(
    veniceAttestationUrl(input.baseUrl, input.model, nonce),
    input.signal,
  );
  return checkVeniceAttestation(answer, { model: input.model, nonce });
}
