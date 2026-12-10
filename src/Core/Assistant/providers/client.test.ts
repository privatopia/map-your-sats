import http from 'node:http';
import type net from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assistantApiKey,
  type AssistantProviderConfig,
  type AssistantCredential,
} from '../providerConfig';
import type { AssistantPreparedRequest } from '../request';
import {
  assistantChatBody,
  assistantRequestPayload,
  createAssistantProviderClient,
  type AssistantProviderClientOptions,
} from './client';
import type { AssistantCodecSession, AssistantRequestCodec } from './codec';
import { AssistantProviderError, type AssistantProviderErrorCode } from './errors';

// Synthetic key; the fake server echoes it back in error bodies the way some providers do.
const KEY = 'sk-test-SYNTHETIC-0123456789abcdef';

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, seen: Seen) => void;

const cleanups: Array<() => Promise<void> | void> = [];
const consoleSpies: Array<ReturnType<typeof vi.spyOn>> = [];

beforeEach(() => {
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const)
    consoleSpies.push(vi.spyOn(console, method).mockImplementation(() => undefined));
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  // The client never logs: nothing it does may put a key or content into a console.
  for (const spy of consoleSpies.splice(0)) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
});

async function listen(server: http.Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return (server.address() as net.AddressInfo).port;
}

async function fakeProvider(handler: Handler) {
  const seen: Seen[] = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const entry = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body };
    seen.push(entry);
    handler(req, res, entry);
  });
  const port = await listen(server);
  return { seen, baseUrl: `http://127.0.0.1:${port}/v1` };
}

const delta = (content: string) => ({
  id: 'c1',
  object: 'chat.completion.chunk',
  choices: [{ index: 0, delta: { content }, finish_reason: null }],
});
const stop = (reason = 'stop') => ({
  id: 'c1',
  object: 'chat.completion.chunk',
  choices: [{ index: 0, delta: {}, finish_reason: reason }],
});

function streamHead(res: http.ServerResponse) {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
}

function stream(res: http.ServerResponse, events: unknown[], done = true) {
  streamHead(res);
  for (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`);
  if (done) res.write('data: [DONE]\n\n');
  res.end();
}

const CONFIG: AssistantProviderConfig = {
  id: 'fake',
  name: 'Fake provider',
  tier: 'cloud',
  baseUrl: 'http://127.0.0.1:1/v1',
};
const CREDENTIAL: AssistantCredential = { providerId: 'fake', apiKey: assistantApiKey(KEY) };

function client(baseUrl: string, overrides: Partial<AssistantProviderClientOptions> = {}) {
  return createAssistantProviderClient({
    config: { ...CONFIG, ...overrides.config, baseUrl },
    credential: CREDENTIAL,
    environment: { fetch: (input, init) => fetch(input, init), userAgent: 'test' },
    ...Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== 'config')),
  });
}

const request = (overrides: Partial<AssistantPreparedRequest> = {}): AssistantPreparedRequest => ({
  providerId: 'fake',
  feature: 'export-help',
  tier: 'cloud',
  model: 'test-model',
  messages: [
    { role: 'system', content: 'Answer with JSON.' },
    { role: 'user', content: 'Which export fits a tax tool? €' },
  ],
  categories: ['export-formats', 'user-question'],
  notices: [],
  placeholders: new Map(),
  ...overrides,
});

function expectNoKey(value: unknown) {
  const texts = [String(value)];
  if (value instanceof Error) texts.push(value.message, value.stack ?? '');
  if (value && typeof value === 'object')
    texts.push(JSON.stringify(value, Object.getOwnPropertyNames(value)));
  for (const text of texts) {
    expect(text).not.toContain(KEY);
    expect(text).not.toContain('SYNTHETIC');
  }
}

async function rejection(promise: Promise<unknown>): Promise<AssistantProviderError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AssistantProviderError);
    expectNoKey(error);
    expect((error as Error).cause).toBeUndefined();
    return error as AssistantProviderError;
  }
  throw new Error('Expected the request to fail.');
}

const utf8 = (text: string) => Buffer.byteLength(text, 'utf8');

describe('assistant provider client: streaming', () => {
  it('streams the answer and reports what was sent', async () => {
    const provider = await fakeProvider((_req, res) =>
      stream(res, [delta('{"sugg'), delta('estions":[]}'), stop()]),
    );
    const pieces: string[] = [];
    const answer = await client(provider.baseUrl).complete(request(), {
      onText: (piece) => pieces.push(piece),
    });
    expect(pieces).toEqual(['{"sugg', 'estions":[]}']);
    expect(answer).toEqual({
      text: '{"suggestions":[]}',
      bytesSent: utf8(provider.seen[0]!.body),
      attestation: 'none',
      finishReason: 'stop',
    });
    expect(provider.seen[0]!.body).toBe(assistantRequestPayload(request()));
  });

  it('sends exactly model, messages, stream and store: false to /chat/completions', async () => {
    const provider = await fakeProvider((_req, res) => stream(res, [delta('ok'), stop()]));
    await client(provider.baseUrl).complete(request());
    const [seen] = provider.seen;
    expect(seen!.method).toBe('POST');
    expect(seen!.url).toBe('/v1/chat/completions');
    const body = JSON.parse(seen!.body);
    expect(body).toEqual({
      model: 'test-model',
      messages: request().messages,
      stream: true,
      store: false,
    });
    expect(Object.keys(body)).toEqual(['model', 'messages', 'stream', 'store']);
    expect(assistantChatBody(request())).toEqual(body);
  });

  it('adds only the content type, accept and credential headers', async () => {
    const provider = await fakeProvider((_req, res) => stream(res, [delta('ok'), stop()]));
    await client(provider.baseUrl).complete(request());
    const { headers } = provider.seen[0]!;
    expect(headers.authorization).toBe(`Bearer ${KEY}`);
    expect(headers['content-type']).toBe('application/json');
    expect(headers.accept).toBe('text/event-stream');
    // The runtime's own transport headers; anything else would be added by the client.
    const transport = new Set([
      'host',
      'connection',
      'content-length',
      'transfer-encoding',
      'user-agent',
      'accept-encoding',
      'accept-language',
      'sec-fetch-mode',
      // Added by the runtime for the no-store cache mode, as the Fetch standard requires.
      'cache-control',
      'pragma',
    ]);
    const added = Object.keys(headers).filter((name) => !transport.has(name));
    expect(added.sort()).toEqual(['accept', 'authorization', 'content-type']);
    for (const name of ['referer', 'origin', 'cookie', 'x-title', 'http-referer'])
      expect(headers).not.toHaveProperty(name);
  });

  it('sends no credential header without a key', async () => {
    const provider = await fakeProvider((_req, res) => stream(res, [delta('ok'), stop()]));
    await client(provider.baseUrl, { credential: undefined }).complete(request());
    expect(provider.seen[0]!.headers).not.toHaveProperty('authorization');
  });

  it('reassembles events and characters split across network chunks', async () => {
    const provider = await fakeProvider(async (_req, res) => {
      streamHead(res);
      const raw = Buffer.from(
        `: keep-alive\r\ndata: ${JSON.stringify(delta('5 €'))}\r\n\r\n` +
          `data: ${JSON.stringify({ choices: [], usage: { total_tokens: 3 } })}\r\n\r\n` +
          `data: ${JSON.stringify(stop('length'))}\r\n\r\ndata: [DONE]\r\n\r\n`,
      );
      for (let start = 0; start < raw.length; start += 7) {
        res.write(raw.subarray(start, start + 7));
        await new Promise((resolve) => setImmediate(resolve));
      }
      res.end();
    });
    const answer = await client(provider.baseUrl).complete(request());
    expect(answer.text).toBe('5 €');
    expect(answer.finishReason).toBe('length');
  });

  it('accepts a server that ignored streaming and sent one JSON answer', async () => {
    const provider = await fakeProvider((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { index: 0, message: { role: 'assistant', content: 'whole' }, finish_reason: 'stop' },
          ],
        }),
      );
    });
    const pieces: string[] = [];
    const answer = await client(provider.baseUrl).complete(request(), {
      onText: (piece) => pieces.push(piece),
    });
    expect(answer.text).toBe('whole');
    expect(pieces).toEqual(['whole']);
  });

  it('ignores reasoning fields beside the answer content', async () => {
    const provider = await fakeProvider((_req, res) =>
      stream(res, [
        { choices: [{ index: 0, delta: { reasoning_content: 'thinking' }, finish_reason: null }] },
        delta('answer'),
        stop(),
      ]),
    );
    expect((await client(provider.baseUrl).complete(request())).text).toBe('answer');
  });
});

describe('assistant provider client: cancel and timeouts', () => {
  it('cancels a running stream and closes the connection', async () => {
    let closed!: () => void;
    const connectionClosed = new Promise<void>((resolve) => (closed = resolve));
    const provider = await fakeProvider((_req, res) => {
      res.on('close', () => closed());
      streamHead(res);
      res.write(`data: ${JSON.stringify(delta('first'))}\n\n`);
    });
    const controller = new AbortController();
    const error = await rejection(
      client(provider.baseUrl).complete(request(), {
        signal: controller.signal,
        onText: () => controller.abort(),
      }),
    );
    expect(error.code).toBe('cancelled');
    expect(error.bytesSent).toBe(utf8(provider.seen[0]!.body));
    await connectionClosed;
  });

  it('sends nothing when cancelled before the call', async () => {
    const provider = await fakeProvider((_req, res) => stream(res, [stop()]));
    const controller = new AbortController();
    controller.abort();
    const error = await rejection(
      client(provider.baseUrl).complete(request(), { signal: controller.signal }),
    );
    expect(error.code).toBe('cancelled');
    expect(error.bytesSent).toBe(0);
    expect(provider.seen).toHaveLength(0);
  });

  it('times out when no response arrives', async () => {
    const provider = await fakeProvider(() => undefined);
    const error = await rejection(
      client(provider.baseUrl, { timeouts: { responseMs: 50 } }).complete(request()),
    );
    expect(error.code).toBe('timeout');
  });

  it('times out when a stream stalls', async () => {
    const provider = await fakeProvider((_req, res) => {
      streamHead(res);
      res.write(`data: ${JSON.stringify(delta('Hel'))}\n\n`);
    });
    const pieces: string[] = [];
    const error = await rejection(
      client(provider.baseUrl, { timeouts: { idleMs: 80 } }).complete(request(), {
        onText: (piece) => pieces.push(piece),
      }),
    );
    expect(error.code).toBe('timeout');
    expect(pieces).toEqual(['Hel']);
  });

  it('times out a stream that never ends', async () => {
    const provider = await fakeProvider((_req, res) => {
      streamHead(res);
      const timer = setInterval(() => res.write(`data: ${JSON.stringify(delta('.'))}\n\n`), 10);
      res.on('close', () => clearInterval(timer));
    });
    const error = await rejection(
      client(provider.baseUrl, { timeouts: { totalMs: 150, idleMs: 1_000 } }).complete(request()),
    );
    expect(error.code).toBe('timeout');
  });

  it('times out a model list that does not answer', async () => {
    const provider = await fakeProvider(() => undefined);
    const error = await rejection(
      client(provider.baseUrl, { timeouts: { listMs: 50 } }).listModels(),
    );
    expect(error.code).toBe('timeout');
  });
});

describe('assistant provider client: error mapping', () => {
  const cases: Array<{
    status: number;
    body: string | ((auth: string) => string);
    code: AssistantProviderErrorCode;
    headers?: Record<string, string>;
  }> = [
    {
      status: 401,
      body: (auth) =>
        JSON.stringify({
          error: {
            message: `Incorrect API key provided: ${auth}`,
            type: 'invalid_request_error',
            code: 'invalid_api_key',
          },
        }),
      code: 'unauthorized',
    },
    { status: 403, body: (auth) => `forbidden for ${auth}`, code: 'unauthorized' },
    {
      status: 402,
      body: JSON.stringify({ x402Version: 1, accepts: [{ scheme: 'exact', network: 'base' }] }),
      code: 'payment-required',
    },
    {
      status: 404,
      body: JSON.stringify({ error: { code: 'model_not_found', message: 'no such model' } }),
      code: 'model-not-found',
    },
    { status: 404, body: '<html>Not Found</html>', code: 'not-found' },
    {
      status: 400,
      body: JSON.stringify({ error: { code: 'context_length_exceeded' } }),
      code: 'request-too-large',
    },
    { status: 413, body: '', code: 'request-too-large' },
    { status: 422, body: (auth) => JSON.stringify({ detail: auth }), code: 'rejected' },
    { status: 429, body: '{}', code: 'rate-limited', headers: { 'retry-after': '7' } },
    { status: 500, body: (auth) => `stack trace with ${auth}`, code: 'provider-error' },
    { status: 503, body: 'down', code: 'provider-error' },
  ];

  it.each(cases)('maps HTTP $status to $code without the key', async (entry) => {
    const provider = await fakeProvider((req, res) => {
      res.writeHead(entry.status, { 'content-type': 'application/json', ...entry.headers });
      res.end(
        typeof entry.body === 'string' ? entry.body : entry.body(req.headers.authorization ?? ''),
      );
    });
    const error = await rejection(client(provider.baseUrl).complete(request()));
    expect(error.code).toBe(entry.code);
    expect(error.status).toBe(entry.status);
    expect(error.bytesSent).toBe(utf8(provider.seen[0]!.body));
    if (entry.status === 429) expect(error.retryAfterSeconds).toBe(7);
    const listed = await rejection(client(provider.baseUrl).listModels());
    expect(listed.status).toBe(entry.status);
  });

  it('reports an error object inside the stream without its text', async () => {
    const provider = await fakeProvider((req, res) =>
      stream(res, [delta('par'), { error: { message: `bad key ${req.headers.authorization}` } }]),
    );
    expect((await rejection(client(provider.baseUrl).complete(request()))).code).toBe(
      'provider-error',
    );
  });

  it('refuses an unreadable stream event', async () => {
    const provider = await fakeProvider((_req, res) => {
      streamHead(res);
      res.end(`data: {"choices": [\n\n`);
    });
    expect((await rejection(client(provider.baseUrl).complete(request()))).code).toBe(
      'invalid-response',
    );
  });

  it('refuses content that is not text', async () => {
    const provider = await fakeProvider((_req, res) =>
      stream(res, [{ choices: [{ index: 0, delta: { content: [{ type: 'image' }] } }] }, stop()]),
    );
    expect((await rejection(client(provider.baseUrl).complete(request()))).code).toBe(
      'invalid-response',
    );
  });

  it('refuses a response that is not an event stream or JSON', async () => {
    const provider = await fakeProvider((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html></html>');
    });
    expect((await rejection(client(provider.baseUrl).complete(request()))).code).toBe(
      'invalid-response',
    );
  });

  it('discards an answer whose stream ended before it was complete', async () => {
    const provider = await fakeProvider((_req, res) => stream(res, [delta('half')], false));
    expect((await rejection(client(provider.baseUrl).complete(request()))).code).toBe('incomplete');
  });

  it('does not follow a redirect, so the key never reaches another host', async () => {
    const other = await fakeProvider((_req, res) => stream(res, [delta('x'), stop()]));
    const provider = await fakeProvider((_req, res) => {
      res.writeHead(307, { location: `${other.baseUrl}/chat/completions` });
      res.end();
    });
    await rejection(client(provider.baseUrl).complete(request()));
    for (const seen of [...other.seen, ...provider.seen.slice(1)]) {
      expect(seen.headers).not.toHaveProperty('authorization');
      expect(seen.body).toBe('');
    }
  });

  it('reports an unreachable local server', async () => {
    const server = http.createServer();
    const port = await listen(server);
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const config = { tier: 'local' as const, baseUrl: `http://127.0.0.1:${port}/v1` };
    const error = await rejection(
      client(config.baseUrl, { config: { ...CONFIG, ...config } }).complete(
        request({ tier: 'local' }),
      ),
    );
    expect(error.code).toBe('local-unreachable');
  });
});

describe('assistant provider client: browser network failures', () => {
  const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:155.0) Gecko/20100101 Firefox/155.0';

  function refusingFetch() {
    return vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('NetworkError when attempting to fetch resource.');
    });
  }

  it('names the Firefox wildcard-header block for a key sent to such a provider', async () => {
    const fetchFake = refusingFetch();
    const venice = createAssistantProviderClient({
      config: { id: 'fake', name: 'Venice', tier: 'tee', baseUrl: 'https://api.venice.ai/api/v1' },
      credential: CREDENTIAL,
      environment: { fetch: fetchFake, userAgent: FIREFOX },
    });
    const error = await rejection(venice.complete(request({ tier: 'tee' })));
    expect(error.code).toBe('cors-authorization-blocked');
    expect((await rejection(venice.listModels())).code).toBe('cors-authorization-blocked');
    const [url, init] = fetchFake.mock.calls[0]!;
    expect(url).toBe('https://api.venice.ai/api/v1/chat/completions');
    expect(init).toMatchObject({
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    expect(init).not.toHaveProperty('targetAddressSpace');
  });

  it('asks for the loopback address space on local providers', async () => {
    const fetchFake = refusingFetch();
    const local = createAssistantProviderClient({
      config: { id: 'fake', name: 'Ollama', tier: 'local', baseUrl: 'http://localhost:11434/v1' },
      environment: { fetch: fetchFake, pageHostname: 'map.example', isSecureContext: true },
    });
    const error = await rejection(local.complete(request({ tier: 'local' })));
    expect(error.code).toBe('local-unreachable');
    expect(fetchFake.mock.calls[0]![1]).toMatchObject({ targetAddressSpace: 'loopback' });
    expect(fetchFake.mock.calls[0]![1]!.headers).not.toHaveProperty('authorization');
  });

  it('reports a denied loopback permission', async () => {
    const local = createAssistantProviderClient({
      config: { id: 'fake', name: 'Ollama', tier: 'local', baseUrl: 'http://127.0.0.1:11434/v1' },
      environment: {
        fetch: refusingFetch(),
        pageHostname: 'map.example',
        isSecureContext: true,
        permissionState: async () => 'denied',
      },
    });
    expect((await rejection(local.listModels())).code).toBe('local-permission-denied');
  });
});

describe('assistant provider client: refusals before sending', () => {
  it('refuses a request prepared for another provider or tier', async () => {
    const provider = await fakeProvider((_req, res) => stream(res, [stop()]));
    const fake = client(provider.baseUrl);
    for (const bad of [
      request({ providerId: 'other' }),
      request({ tier: 'local' }),
      request({ model: '' }),
      request({ messages: [] }),
      request({ messages: [{ role: 'tool' as 'user', content: 'x' }] }),
    ])
      expect((await rejection(fake.complete(bad))).code).toBe('invalid-request');
    expect(provider.seen).toHaveLength(0);
  });

  it('refuses a request over the size limit', async () => {
    const provider = await fakeProvider((_req, res) => stream(res, [stop()]));
    const error = await rejection(
      client(provider.baseUrl).complete(
        request({ messages: [{ role: 'user', content: 'x'.repeat(1_000_001) }] }),
      ),
    );
    expect(error.code).toBe('request-too-large');
    expect(error.bytesSent).toBe(0);
    expect(provider.seen).toHaveLength(0);
  });

  it('refuses invalid configurations and credentials for another provider', () => {
    const create = (options: Partial<AssistantProviderClientOptions>) => () =>
      createAssistantProviderClient({ config: CONFIG, ...options });
    expect(create({ credential: { ...CREDENTIAL, providerId: 'other' } })).toThrow(
      AssistantProviderError,
    );
    expect(create({ credential: { providerId: 'fake', apiKey: 'has space' as never } })).toThrow(
      AssistantProviderError,
    );
    expect(
      create({ config: { ...CONFIG, tier: 'local', baseUrl: 'https://api.example/v1' } }),
    ).toThrow(AssistantProviderError);
    expect(create({ config: { ...CONFIG, baseUrl: 'http://api.example/v1' } })).toThrow(
      AssistantProviderError,
    );
    try {
      create({ credential: { providerId: 'fake', apiKey: `${KEY} x` as never } })();
    } catch (error) {
      expectNoKey(error);
    }
  });
});

describe('assistant provider client: end-to-end encryption seam', () => {
  const E2EE: Partial<AssistantProviderConfig> = { tier: 'tee', e2ee: 'venice-e2ee' };
  const seal = (text: string) => `enc:${Buffer.from(text).toString('hex')}`;
  const ATTESTATION = { verified: true, signing_key: '04ab' };

  /**
   * A stand-in for an enclave codec: fetches an attestation through the client, seals every
   * message, opens whole chunks, refuses any readable text and holds back the last character
   * of each piece until `finish`, like a decoder holding back a split UTF-8 character.
   */
  function codec(overrides: Partial<AssistantCodecSession> = {}, attestationUrl?: string) {
    const calls = { attestation: [] as unknown[], chunks: 0, dispose: 0 };
    const value: AssistantRequestCodec = {
      scheme: 'venice-e2ee',
      async open(body, context) {
        calls.attestation.push(
          await context.fetchJson(
            attestationUrl ?? `${context.baseUrl}/tee/attestation?model=${body.model}`,
            context.signal,
          ),
        );
        let held = '';
        return {
          // A codec cannot change the model or the fixed options.
          body: {
            ...body,
            model: 'other',
            stream: false as never,
            store: true as never,
            messages: body.messages.map((message) => ({
              ...message,
              content: seal(message.content),
            })),
          },
          headers: { 'X-Test-Client-Key': 'abc123' },
          attestation: 'report-bound',
          openChunk(chunk) {
            calls.chunks += 1;
            const choice = (chunk as { choices?: Array<{ delta?: Record<string, unknown> }> })
              .choices?.[0];
            let text = '';
            for (const [field, content] of Object.entries(choice?.delta ?? {})) {
              if (typeof content !== 'string' || content === '' || field === 'role') continue;
              if (field !== 'content' || !content.startsWith('enc:'))
                throw new Error(`plaintext ${KEY}`);
              text += Buffer.from(content.slice(4), 'hex').toString();
            }
            if (text === '') return '';
            const out = held + text.slice(0, -1);
            held = text.slice(-1);
            return out;
          },
          finish: () => held,
          dispose: () => {
            calls.dispose += 1;
          },
          ...overrides,
        };
      },
    };
    return { value, calls };
  }

  async function enclaveProvider(chat: Handler, attestation: Handler | undefined = undefined) {
    return fakeProvider((req, res, seen) => {
      if (seen.url.startsWith('/v1/tee/attestation')) {
        if (attestation) return attestation(req, res, seen);
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(ATTESTATION));
      }
      chat(req, res, seen);
    });
  }
  const chats = (seen: Seen[]) => seen.filter((entry) => entry.url === '/v1/chat/completions');

  const e2eeClient = (baseUrl: string, value: AssistantRequestCodec) =>
    client(baseUrl, { config: { ...CONFIG, ...E2EE, baseUrl }, codec: value });

  it('refuses an encrypted provider without its codec, and a codec without encryption', async () => {
    const provider = await fakeProvider((_req, res) => stream(res, [stop()]));
    expect(() => client(provider.baseUrl, { config: { ...CONFIG, ...E2EE } })).toThrow(
      AssistantProviderError,
    );
    expect(() => client(provider.baseUrl, { codec: codec().value })).toThrow(
      AssistantProviderError,
    );
    expect(provider.seen).toHaveLength(0);
  });

  it('fetches the attestation without the key, sends the sealed body and opens the answer', async () => {
    const provider = await enclaveProvider((_req, res) =>
      stream(res, [
        { choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] },
        delta(seal('{"sugg')),
        delta(seal('estions":[]}')),
        stop(),
      ]),
    );
    const { value, calls } = codec();
    const pieces: string[] = [];
    const answer = await e2eeClient(provider.baseUrl, value).complete(request({ tier: 'tee' }), {
      onText: (piece) => pieces.push(piece),
    });
    expect(calls.attestation).toEqual([ATTESTATION]);
    const [attestation, chat] = provider.seen;
    expect(attestation!.method).toBe('GET');
    expect(attestation!.url).toBe('/v1/tee/attestation?model=test-model');
    expect(attestation!.headers).not.toHaveProperty('authorization');
    const body = JSON.parse(chat!.body);
    expect(body).toEqual({
      model: 'test-model',
      messages: request().messages.map((message) => ({
        ...message,
        content: seal(message.content),
      })),
      stream: true,
      store: false,
    });
    expect(chat!.headers['x-test-client-key']).toBe('abc123');
    expect(chat!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(pieces.join('')).toBe('{"suggestions":[]}');
    expect(pieces.at(-1)).toBe('}');
    expect(answer).toMatchObject({
      text: '{"suggestions":[]}',
      attestation: 'report-bound',
      bytesSent: utf8(chat!.body),
    });
    expect(calls.chunks).toBe(4);
    expect(calls.dispose).toBe(0);
  });

  it('passes a whole non-streamed answer to the codec', async () => {
    const provider = await enclaveProvider((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ index: 0, message: { content: seal('whole') }, finish_reason: 'stop' }],
        }),
      );
    });
    const opened: unknown[] = [];
    const answer = await e2eeClient(
      provider.baseUrl,
      codec({
        openChunk: (chunk) => {
          opened.push(chunk);
          return 'whole';
        },
        finish: () => '',
      }).value,
    ).complete(request({ tier: 'tee' }));
    expect(answer.text).toBe('whole');
    expect(opened).toHaveLength(1);
  });

  it('discards the answer and wipes the session when readable text arrives', async () => {
    for (const injected of [
      delta('injected'),
      { choices: [{ index: 0, delta: { reasoning_content: 'readable' } }] },
    ]) {
      const provider = await enclaveProvider((_req, res) =>
        stream(res, [delta(seal('fine')), injected, stop()]),
      );
      const { value, calls } = codec();
      const error = await rejection(
        e2eeClient(provider.baseUrl, value).complete(request({ tier: 'tee' })),
      );
      expect(error.code).toBe('e2ee-failed');
      expect(error.bytesSent).toBeGreaterThan(0);
      expect(calls.dispose).toBe(1);
    }
  });

  it('reports a stream error object itself and wipes the session', async () => {
    const provider = await enclaveProvider((_req, res) =>
      stream(res, [delta(seal('par')), { error: { message: 'overloaded' } }]),
    );
    const { value, calls } = codec();
    const error = await rejection(
      e2eeClient(provider.baseUrl, value).complete(request({ tier: 'tee' })),
    );
    expect(error.code).toBe('provider-error');
    expect(calls.chunks).toBe(1);
    expect(calls.dispose).toBe(1);
  });

  it('wipes the session when cancelled mid-stream', async () => {
    const provider = await enclaveProvider((_req, res) => {
      streamHead(res);
      res.write(`data: ${JSON.stringify(delta(seal('ab')))}\n\n`);
    });
    const { value, calls } = codec();
    const controller = new AbortController();
    const error = await rejection(
      e2eeClient(provider.baseUrl, value).complete(request({ tier: 'tee' }), {
        signal: controller.signal,
        onText: () => controller.abort(),
      }),
    );
    expect(error.code).toBe('cancelled');
    expect(calls.dispose).toBe(1);
  });

  it('keeps the code of a failed attestation request and sends no chat', async () => {
    const provider = await enclaveProvider(
      (_req, res) => stream(res, [stop()]),
      (_req, res) => {
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end('{"error":"bad gateway"}');
      },
    );
    const error = await rejection(
      e2eeClient(provider.baseUrl, codec().value).complete(request({ tier: 'tee' })),
    );
    expect(error.code).toBe('provider-error');
    expect(error.status).toBe(502);
    expect(error.bytesSent).toBe(0);
    expect(chats(provider.seen)).toHaveLength(0);
  });

  it('lets a codec fetch only from the provider itself', async () => {
    const other = await fakeProvider((_req, res) => res.end('{}'));
    const provider = await enclaveProvider((_req, res) => stream(res, [stop()]));
    const error = await rejection(
      e2eeClient(provider.baseUrl, codec({}, `${other.baseUrl}/tee/attestation`).value).complete(
        request({ tier: 'tee' }),
      ),
    );
    expect(error.code).toBe('e2ee-failed');
    expect(other.seen).toHaveLength(0);
    expect(provider.seen).toHaveLength(0);
  });

  it('sends nothing when the codec refuses or returns something unusable', async () => {
    const provider = await enclaveProvider((_req, res) => stream(res, [stop()]));
    const refusing = (error: unknown): AssistantRequestCodec => ({
      scheme: 'venice-e2ee',
      open: async () => {
        throw error;
      },
    });
    const cases: Array<[AssistantRequestCodec, AssistantProviderErrorCode]> = [
      [refusing(new AssistantProviderError('attestation-failed')), 'attestation-failed'],
      [refusing(new Error(`boom ${KEY}`)), 'e2ee-failed'],
      [codec({ headers: { authorization: 'Bearer other' } }).value, 'e2ee-failed'],
      [codec({ headers: { 'content-type': 'text/plain' } }).value, 'e2ee-failed'],
      [codec({ headers: { 'x-bad': 'line\nbreak' } }).value, 'e2ee-failed'],
      [codec({ attestation: 'verified' as never }).value, 'e2ee-failed'],
      [
        codec({
          body: {
            model: 'test-model',
            messages: [{ role: 'user', content: 'merged' }],
            stream: true,
            store: false,
          },
        }).value,
        'e2ee-failed',
      ],
    ];
    for (const [value, code] of cases) {
      const error = await rejection(
        e2eeClient(provider.baseUrl, value).complete(request({ tier: 'tee' })),
      );
      expect(error.code).toBe(code);
      expect(error.bytesSent).toBe(0);
    }
    expect(chats(provider.seen)).toHaveLength(0);
  });

  it('discards the answer when the codec rejects the end of the stream', async () => {
    const provider = await enclaveProvider((_req, res) => stream(res, [delta(seal('x')), stop()]));
    const { value, calls } = codec({
      finish: () => {
        throw new Error('unauthenticated end');
      },
    });
    const error = await rejection(
      e2eeClient(provider.baseUrl, value).complete(request({ tier: 'tee' })),
    );
    expect(error.code).toBe('e2ee-failed');
    expect(calls.dispose).toBe(1);
  });
});

describe('assistant provider client: model list and connection test', () => {
  it('lists valid model IDs once, sorted, with the key', async () => {
    const provider = await fakeProvider((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: [
            { id: 'zeta' },
            { id: 'alpha:7b' },
            { id: 'zeta' },
            { id: 'has space' },
            { id: 'line\nbreak' },
            { id: 42 },
            {},
            null,
          ],
        }),
      );
    });
    const fake = client(provider.baseUrl, { config: { ...CONFIG, model: 'zeta' } });
    expect(await fake.listModels()).toEqual(['alpha:7b', 'zeta']);
    expect(await fake.testConnection()).toEqual({
      models: ['alpha:7b', 'zeta'],
      modelListed: true,
    });
    const [seen] = provider.seen;
    expect(seen!.method).toBe('GET');
    expect(seen!.url).toBe('/v1/models');
    expect(seen!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(seen!.body).toBe('');
  });

  it('reports whether the configured model is offered', async () => {
    const provider = await fakeProvider((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify([{ id: 'one' }]));
    });
    expect(
      await client(provider.baseUrl, { config: { ...CONFIG, model: 'gone' } }).testConnection(),
    ).toEqual({ models: ['one'], modelListed: false });
    expect(await client(provider.baseUrl).testConnection()).toEqual({ models: ['one'] });
  });

  it('refuses a model list that is not one', async () => {
    const provider = await fakeProvider((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>login</html>');
    });
    expect((await rejection(client(provider.baseUrl).testConnection())).code).toBe(
      'invalid-response',
    );
  });
});
