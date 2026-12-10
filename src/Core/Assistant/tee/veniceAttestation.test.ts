import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import glmAnswer from './fixtures/e2ee-glm-5-3-flash.json';
import kimiAnswer from './fixtures/e2ee-kimi-k3-1-pro-p.json';
import qwenPhalaAnswer from './fixtures/e2ee-qwen-2-5-7b-p.json';
import qwenAnswer from './fixtures/e2ee-qwen3-6-35b-a3b.json';
import {
  QUOTE_TD_ATTRIBUTES_OFFSET,
  syntheticVeniceAnswer,
  veniceReportData,
  withQuoteByte,
  withReportData,
} from './fixtures/syntheticAttestation';
import { ASSISTANT_TEE_ERROR_CODES, AssistantTeeError } from './teeError';
import {
  attestVeniceModel,
  checkVeniceAttestation,
  isCheckedTeeAttestation,
  veniceAttestationUrl,
} from './veniceAttestation';

// Captured from the public attestation endpoint (no key) on 10 Dec 2026: two models whose
// enclaves NEAR AI runs and two `-p` models whose enclaves Phala runs.
const NEAR_ANSWERS = [qwenAnswer, glmAnswer];
const PHALA_ANSWERS = [kimiAnswer, qwenPhalaAnswer];
const OTHER_NONCE = 'ab'.repeat(32);
const OTHER_KEY = bytesToHex(secp256k1.getPublicKey(new Uint8Array(32).fill(7), false));

function expectedFor(answer: { model: string; nonce: string }) {
  return { model: answer.model, nonce: answer.nonce };
}

function refusal(answer: unknown, expected: { model: string; nonce: string }): string | undefined {
  try {
    checkVeniceAttestation(answer, expected);
  } catch (error) {
    if (error instanceof AssistantTeeError) return error.code;
    throw error;
  }
  return undefined;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Venice attestation step 1', () => {
  it('accepts captured answers from both enclave operators and binds their model key', () => {
    for (const answer of [...NEAR_ANSWERS, ...PHALA_ANSWERS]) {
      const result = checkVeniceAttestation(answer, expectedFor(answer));
      expect(result.step).toBe('report-bound');
      expect(result.scheme).toBe('venice-e2ee');
      expect(result.model).toBe(answer.model);
      expect(result.modelPublicKey).toBe(answer.signing_public_key.toLowerCase());
      expect(result.signingAddress).toBe(answer.signing_address.toLowerCase());
      expect(result.nonce).toBe(answer.nonce);
      expect(result.mrtd).toMatch(/^[0-9a-f]{96}$/);
      expect(isCheckedTeeAttestation(result)).toBe(true);
      expect(Object.isFrozen(result)).toBe(true);
    }
    expect(checkVeniceAttestation(qwenAnswer, expectedFor(qwenAnswer)).operator).toBe('near-ai');
    expect(checkVeniceAttestation(kimiAnswer, expectedFor(kimiAnswer)).operator).toBe('phala');
  });

  it('refuses a report made for another nonce', () => {
    // The answer echoes a different nonce: a replayed answer.
    expect(refusal(qwenAnswer, { model: qwenAnswer.model, nonce: OTHER_NONCE })).toBe(
      'nonce-mismatch',
    );
    // The answer echoes our nonce, but the quote was made for another one.
    for (const answer of [qwenAnswer, kimiAnswer])
      expect(
        refusal({ ...answer, nonce: OTHER_NONCE }, { ...expectedFor(answer), nonce: OTHER_NONCE }),
      ).toBe('nonce-mismatch');
  });

  it('refuses a debug enclave', () => {
    for (const answer of [qwenAnswer, kimiAnswer]) {
      const intel_quote = withQuoteByte(answer.intel_quote, QUOTE_TD_ATTRIBUTES_OFFSET, 0x01);
      expect(refusal({ ...answer, intel_quote }, expectedFor(answer))).toBe('debug-enclave');
    }
  });

  it('refuses a model key the report does not commit to', () => {
    // A NEAR-shaped answer with another key in both key fields.
    const swapped = { ...qwenAnswer, signing_key: OTHER_KEY, signing_public_key: OTHER_KEY };
    expect(refusal(swapped, expectedFor(qwenAnswer))).toBe('key-not-bound');
    const { signing_address: _address, ...withoutAddress } = swapped;
    expect(refusal(withoutAddress, expectedFor(qwenAnswer))).toBe('key-not-bound');
    // A Phala-shaped answer whose keyset lists the same other key.
    const phala = {
      ...kimiAnswer,
      signing_public_key: OTHER_KEY,
      attestation: {
        ...kimiAnswer.attestation,
        workload_keyset: {
          e2ee_public_keys: kimiAnswer.attestation.workload_keyset.e2ee_public_keys.map((entry) =>
            entry.algo.startsWith('secp256k1') ? { ...entry, public_key: OTHER_KEY } : entry,
          ),
        },
      },
    };
    expect(refusal(phala, expectedFor(kimiAnswer))).toBe('key-not-bound');
    // Report data whose address is right but whose middle bytes are not zero.
    const reportData = veniceReportData(
      hexToBytes(qwenAnswer.signing_public_key),
      qwenAnswer.nonce,
    );
    reportData[25] = 1;
    const padded = {
      ...qwenAnswer,
      intel_quote: withReportData(qwenAnswer.intel_quote, reportData),
    };
    expect(refusal(padded, expectedFor(qwenAnswer))).toBe('key-not-bound');
  });

  it('refuses answers that name two different keys', () => {
    expect(refusal({ ...qwenAnswer, signing_key: OTHER_KEY }, expectedFor(qwenAnswer))).toBe(
      'key-mismatch',
    );
    expect(
      refusal({ ...qwenAnswer, signing_address: `0x${'00'.repeat(20)}` }, expectedFor(qwenAnswer)),
    ).toBe('key-mismatch');
    const keyset = {
      ...kimiAnswer,
      attestation: {
        ...kimiAnswer.attestation,
        workload_keyset: {
          e2ee_public_keys: [{ algo: 'secp256k1-aes-256-gcm-hkdf-sha256', public_key: OTHER_KEY }],
        },
      },
    };
    expect(refusal(keyset, expectedFor(kimiAnswer))).toBe('key-mismatch');
  });

  it('refuses when the provider reports a failed check or another model', () => {
    expect(refusal({ ...qwenAnswer, verified: false }, expectedFor(qwenAnswer))).toBe(
      'attestation-rejected',
    );
    expect(refusal(qwenAnswer, { ...expectedFor(qwenAnswer), model: glmAnswer.model })).toBe(
      'model-mismatch',
    );
  });

  it('refuses incomplete or inconsistent answers', () => {
    const expected = expectedFor(qwenAnswer);
    const { signing_key: _key, signing_public_key: _publicKey, ...keyless } = qwenAnswer;
    const { intel_quote: _quote, ...quoteless } = qwenAnswer;
    for (const answer of [
      null,
      'text',
      {},
      keyless,
      quoteless,
      { ...qwenAnswer, verified: 'true' },
      { ...qwenAnswer, intel_quote: 'zz' },
      { ...qwenAnswer, signing_key: '04abc' },
      { ...qwenAnswer, intel_quote: qwenAnswer.intel_quote.slice(0, 1000) },
    ])
      expect(refusal(answer, expected)).toBe('attestation-malformed');
    const copy = {
      ...kimiAnswer,
      attestation: { ...kimiAnswer.attestation, report_data: '00'.repeat(64) },
    };
    expect(refusal(copy, expectedFor(kimiAnswer))).toBe('attestation-malformed');
    const sgx = { ...qwenAnswer, intel_quote: withQuoteByte(qwenAnswer.intel_quote, 4, 0) };
    expect(refusal(sgx, expected)).toBe('not-tdx');
  });

  it('accepts a synthetic answer for a test key, since step 1 does not check signatures', () => {
    const secret = new Uint8Array(32).fill(9);
    const answer = syntheticVeniceAnswer(secret, OTHER_NONCE);
    const result = checkVeniceAttestation(answer, { model: answer.model, nonce: OTHER_NONCE });
    expect(result.modelPublicKey).toBe(bytesToHex(secp256k1.getPublicKey(secret, false)));
  });

  it('only trusts results it produced', () => {
    const result = checkVeniceAttestation(qwenAnswer, expectedFor(qwenAnswer));
    expect(isCheckedTeeAttestation({ ...result })).toBe(false);
    expect(isCheckedTeeAttestation(null)).toBe(false);
  });

  it('never calls a refusal "verified" and never repeats provider text', () => {
    for (const code of ASSISTANT_TEE_ERROR_CODES) {
      const message = new AssistantTeeError(code).message;
      expect(message).not.toMatch(/verif/i);
      expect(message).not.toContain(qwenAnswer.signing_public_key.slice(0, 16));
    }
  });
});

describe('fetching an attestation', () => {
  it('asks for the model with a fresh 32-byte nonce and checks the answer against it', async () => {
    const seen: string[] = [];
    const signal = new AbortController().signal;
    const fetchJson = vi.fn(async (url: string, passed?: AbortSignal) => {
      seen.push(url);
      expect(passed).toBe(signal);
      return qwenAnswer;
    });
    vi.spyOn(crypto, 'getRandomValues').mockImplementation(
      <T extends ArrayBufferView | null>(array: T): T => {
        if (array instanceof Uint8Array) array.set(hexToBytes(qwenAnswer.nonce));
        return array;
      },
    );
    const result = await attestVeniceModel({
      baseUrl: 'https://api.venice.ai/api/v1',
      model: qwenAnswer.model,
      fetchJson,
      signal,
    });
    expect(result.nonce).toBe(qwenAnswer.nonce);
    const url = new URL(seen[0]);
    expect(url.origin + url.pathname).toBe('https://api.venice.ai/api/v1/tee/attestation');
    expect(url.searchParams.get('model')).toBe(qwenAnswer.model);
    expect(url.searchParams.get('nonce')).toBe(qwenAnswer.nonce);
  });

  it('refuses a replayed answer, because every request uses a new nonce', async () => {
    const attempt = attestVeniceModel({
      baseUrl: 'https://api.venice.ai/api/v1',
      model: qwenAnswer.model,
      fetchJson: async () => qwenAnswer,
    });
    await expect(attempt).rejects.toMatchObject({ code: 'nonce-mismatch' });
  });

  it('passes the provider client’s own errors through', async () => {
    const failure = new Error('client error');
    await expect(
      attestVeniceModel({
        baseUrl: 'https://api.venice.ai/api/v1',
        model: qwenAnswer.model,
        fetchJson: async () => {
          throw failure;
        },
      }),
    ).rejects.toBe(failure);
  });

  it('builds the attestation address from a base URL with or without a trailing slash', () => {
    const nonce = OTHER_NONCE;
    expect(veniceAttestationUrl('https://api.venice.ai/api/v1/', 'e2ee-a b', nonce)).toBe(
      `https://api.venice.ai/api/v1/tee/attestation?model=e2ee-a+b&nonce=${nonce}`,
    );
  });
});
