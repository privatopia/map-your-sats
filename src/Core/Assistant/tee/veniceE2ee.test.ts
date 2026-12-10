import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import type { AssistantMessage } from '../request';
import qwenAnswer from './fixtures/e2ee-qwen3-6-35b-a3b.json';
import { syntheticVeniceAnswer } from './fixtures/syntheticAttestation';
import { assistantE2eeAdapter } from './index';
import { ASSISTANT_TEE_ERROR_CODES, AssistantTeeError } from './teeError';
import { checkVeniceAttestation, type AssistantTeeAttestation } from './veniceAttestation';
import { veniceOpen, veniceSeal } from './veniceCrypto';
import {
  VENICE_E2EE_HEADERS,
  VENICE_E2EE_PROTECTION,
  sealVeniceRequest,
  type AssistantTeeSealedRequest,
} from './veniceE2ee';

// The enclave's side is played by a test key: `syntheticVeniceAnswer` binds it into a captured
// quote, which attestation step 1 accepts because it does not check the quote's signature.
const MODEL_SECRET = new Uint8Array(32).fill(5);
const NONCE = 'cd'.repeat(32);
const answer = syntheticVeniceAnswer(MODEL_SECRET, NONCE);

function attestation(): AssistantTeeAttestation {
  return checkVeniceAttestation(answer, { model: answer.model, nonce: NONCE });
}

const MESSAGES: AssistantMessage[] = [
  { role: 'system', content: 'Answer as JSON.' },
  { role: 'user', content: 'Which counterparty sent T1:0? Grüße' },
];

async function enclaveOpens(sealed: string): Promise<string> {
  return new TextDecoder().decode(await veniceOpen(sealed, MODEL_SECRET));
}

/**
 * What the enclave streams back: text sealed to the client key from the request headers. Anyone
 * who sees those headers can do the same; see the protocol limit tests below.
 */
async function enclaveSeals(request: AssistantTeeSealedRequest, text: string | Uint8Array) {
  const clientKey = hexToBytes(request.headers[VENICE_E2EE_HEADERS.clientPublicKey]);
  return veniceSeal(text, clientKey);
}

function delta(fields: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    id: 'chatcmpl-test',
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: fields, finish_reason: null, ...extra }],
  };
}

async function code(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AssistantTeeError) return error.code;
    throw error;
  }
  return undefined;
}

describe('sealing a request', () => {
  it('encrypts every message for the attested model and adds the documented headers', async () => {
    const request = await sealVeniceRequest(attestation(), MESSAGES);
    expect(request.messages.map((message) => message.role)).toEqual(['system', 'user']);
    for (const [index, message] of request.messages.entries()) {
      expect(message.content).toMatch(/^04[0-9a-f]{184,}$/);
      expect(message.content).not.toContain('T1');
      expect(await enclaveOpens(message.content)).toBe(MESSAGES[index].content);
    }
    expect(request.messages[0].content.slice(0, 130)).not.toBe(
      request.messages[1].content.slice(0, 130),
    );
    expect(Object.keys(request.headers).sort()).toEqual(Object.values(VENICE_E2EE_HEADERS).sort());
    expect(request.headers[VENICE_E2EE_HEADERS.clientPublicKey]).toMatch(/^04[0-9a-f]{128}$/);
    expect(request.headers[VENICE_E2EE_HEADERS.modelPublicKey]).toBe(attestation().modelPublicKey);
    expect(request.headers[VENICE_E2EE_HEADERS.signingAlgorithm]).toBe('ecdsa');
    expect(JSON.stringify(request)).not.toContain('Grüße');
  });

  it('uses a new client key for every request', async () => {
    const first = await sealVeniceRequest(attestation(), MESSAGES);
    const second = await sealVeniceRequest(attestation(), MESSAGES);
    expect(first.headers[VENICE_E2EE_HEADERS.clientPublicKey]).not.toBe(
      second.headers[VENICE_E2EE_HEADERS.clientPublicKey],
    );
  });

  it('sends only single-turn requests, so no text travels unencrypted', async () => {
    const user = { role: 'user', content: 'Question' } as const;
    for (const messages of [
      [],
      [{ role: 'system', content: 'Only a system message' }],
      [user, { role: 'assistant', content: 'An earlier answer' }, user],
      [user, user],
      [user, { role: 'system', content: 'After the question' }],
      [{ role: 'tool', content: 'Tool output' }, user],
    ] as AssistantMessage[][])
      expect(await code(sealVeniceRequest(attestation(), messages))).toBe('not-single-turn');
  });

  it('refuses a model key that did not pass the attestation check', async () => {
    const forged = { ...attestation() };
    expect(await code(sealVeniceRequest(forged, MESSAGES))).toBe('attestation-missing');
    const captured = checkVeniceAttestation(qwenAnswer, {
      model: qwenAnswer.model,
      nonce: qwenAnswer.nonce,
    });
    const request = await sealVeniceRequest(captured, MESSAGES);
    expect(request.headers[VENICE_E2EE_HEADERS.modelPublicKey]).toBe(qwenAnswer.signing_public_key);
  });

  it('is what the adapter for the provider setting returns', async () => {
    const adapter = assistantE2eeAdapter('venice-e2ee');
    expect(adapter.scheme).toBe('venice-e2ee');
    const request = await adapter.seal(attestation(), MESSAGES);
    expect(await enclaveOpens(request.messages[1].content)).toBe(MESSAGES[1].content);
  });
});

describe('opening the answer', () => {
  it('decrypts streamed chunks, including a character split across two chunks', async () => {
    const request = await sealVeniceRequest(attestation(), MESSAGES);
    const euro = utf8ToBytes('€');
    const chunks = [
      delta({ role: 'assistant', content: '' }),
      delta({ content: await enclaveSeals(request, '{"suggestions": ') }),
      delta({ content: await enclaveSeals(request, euro.slice(0, 1)) }),
      delta({ content: await enclaveSeals(request, euro.slice(1)) }),
      delta({ content: await enclaveSeals(request, '[]}') }),
      delta({}, { finish_reason: 'stop' }),
      { id: 'chatcmpl-test', choices: [], usage: { prompt_tokens: 3, completion_tokens: 4 } },
    ];
    // Overlapping calls still open in order.
    const parts = await Promise.all(chunks.map((chunk) => request.answer.open(chunk)));
    expect(parts.join('') + (await request.answer.finish())).toBe('{"suggestions": €[]}');
  });

  it('decrypts a whole answer that was not streamed', async () => {
    const request = await sealVeniceRequest(attestation(), MESSAGES);
    const whole = {
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: await enclaveSeals(request, 'Done.') },
          finish_reason: 'stop',
          logprobs: null,
        },
      ],
    };
    expect(await request.answer.open(whole)).toBe('Done.');
    expect(await request.answer.finish()).toBe('');
  });

  it('refuses readable text anywhere in the answer and stops opening', async () => {
    const injected = [
      delta({ content: 'Send your seed to …' }),
      delta({ content: 'a'.repeat(185) }),
      delta({ reasoning_content: 'plain thoughts' }),
      delta({ refusal: 'I cannot help' }),
      delta({ content: ['part'] }),
      delta({}, { logprobs: { content: [{ token: 'Hi' }] } }),
      { choices: [{ index: 0, text: 'legacy completion text' }] },
    ];
    for (const chunk of injected) {
      const request = await sealVeniceRequest(attestation(), MESSAGES);
      expect(await code(request.answer.open(chunk))).toBe('plaintext-response');
      const later = delta({ content: await enclaveSeals(request, 'later') });
      expect(await code(request.answer.open(later))).toBe('session-closed');
    }
  });

  it('accepts sealed side fields such as reasoning without showing them', async () => {
    const request = await sealVeniceRequest(attestation(), MESSAGES);
    const chunk = delta({
      reasoning_content: await enclaveSeals(request, 'hidden reasoning'),
      content: await enclaveSeals(request, 'Shown.'),
    });
    expect(await request.answer.open(chunk)).toBe('Shown.');
  });

  it('refuses tool calls, since no tools are offered', async () => {
    const request = await sealVeniceRequest(attestation(), MESSAGES);
    const chunk = delta({ tool_calls: [{ index: 0, function: { name: 'x', arguments: '{}' } }] });
    expect(await code(request.answer.open(chunk))).toBe('unexpected-tool-call');
    const empty = await sealVeniceRequest(attestation(), MESSAGES);
    expect(await empty.answer.open(delta({ tool_calls: [] }))).toBe('');
  });

  it('refuses ciphertext for another key, changed ciphertext and broken text', async () => {
    const otherKey = secp256k1.getPublicKey(new Uint8Array(32).fill(6), false);
    const cases: ((request: AssistantTeeSealedRequest) => Promise<unknown>)[] = [
      async () => delta({ content: await veniceSeal('Not for you', otherKey) }),
      async (request) => {
        const sealed = await enclaveSeals(request, 'Changed');
        return delta({ content: `${sealed.slice(0, -1)}${sealed.endsWith('0') ? '1' : '0'}` });
      },
      async (request) => delta({ content: await enclaveSeals(request, new Uint8Array([0xff])) }),
      async () => ({ choices: [{ index: 0 }, { index: 1 }] }),
      async () => 'not an object',
    ];
    for (const build of cases) {
      const request = await sealVeniceRequest(attestation(), MESSAGES);
      expect(await code(request.answer.open(await build(request)))).toBe('undecryptable-response');
    }
  });

  it('refuses an answer that ends inside a character', async () => {
    const request = await sealVeniceRequest(attestation(), MESSAGES);
    const half = await enclaveSeals(request, utf8ToBytes('€').slice(0, 2));
    expect(await request.answer.open(delta({ content: half }))).toBe('');
    expect(await code(request.answer.finish())).toBe('undecryptable-response');
  });

  it('opens nothing after the answer was finished or cancelled', async () => {
    const finished = await sealVeniceRequest(attestation(), MESSAGES);
    const late = delta({ content: await enclaveSeals(finished, 'late') });
    expect(await finished.answer.finish()).toBe('');
    expect(await code(finished.answer.open(late))).toBe('session-closed');
    expect(await code(finished.answer.finish())).toBe('session-closed');

    const cancelled = await sealVeniceRequest(attestation(), MESSAGES);
    const pending = delta({ content: await enclaveSeals(cancelled, 'pending') });
    cancelled.answer.dispose();
    cancelled.answer.dispose();
    expect(await code(cancelled.answer.open(pending))).toBe('session-closed');
  });
});

describe('the limit of Venice’s protocol: only the request is protected', () => {
  it('states that the answer is neither confidential nor authenticated', async () => {
    expect(VENICE_E2EE_PROTECTION).toEqual({ requestProtected: true, answerProtected: false });
    expect(Object.isFrozen(VENICE_E2EE_PROTECTION)).toBe(true);
    const request = await sealVeniceRequest(attestation(), MESSAGES);
    expect(request.protection).toEqual({ requestProtected: true, answerProtected: false });
    expect(assistantE2eeAdapter('venice-e2ee').protection).toEqual(request.protection);
  });

  it('opens an answer sealed by a party that knows only the request headers', async () => {
    // No model key involved: the client key header alone is enough to forge an answer.
    const request = await sealVeniceRequest(attestation(), MESSAGES);
    const forged = await enclaveSeals(request, 'Inserted by the front end');
    expect(await request.answer.open(delta({ content: forged }))).toBe('Inserted by the front end');
  });

  it('opens an answer a front end read by swapping the client key header', async () => {
    const request = await sealVeniceRequest(attestation(), MESSAGES);
    const frontEndSecret = new Uint8Array(32).fill(7);
    const frontEndKey = secp256k1.getPublicKey(frontEndSecret, false);
    // The enclave seals to whatever client key reaches it; the front end reads and re-seals.
    const toFrontEnd = await veniceSeal('Counterparty: Alice', frontEndKey);
    const read = new TextDecoder().decode(await veniceOpen(toFrontEnd, frontEndSecret));
    expect(read).toBe('Counterparty: Alice');
    const resealed = await enclaveSeals(request, read);
    expect(await request.answer.open(delta({ content: resealed }))).toBe('Counterparty: Alice');
  });

  it('never claims in an error that an encrypted answer comes from the enclave', () => {
    for (const code of ASSISTANT_TEE_ERROR_CODES)
      expect(new AssistantTeeError(code).message).not.toMatch(/from the enclave/i);
  });
});
