import {
  assistantApiKey,
  assistantProviderConfigSchema,
  type AssistantApiKey,
  type AssistantCredential,
  type AssistantProviderConfig,
} from '../providerConfig';
import type { AssistantMessage, AssistantPreparedRequest, AssistantResponse } from '../request';
import { ASSISTANT_ATTESTATION_STEPS } from '../vocabulary';
import type { AssistantChatBody, AssistantCodecSession, AssistantRequestCodec } from './codec';
import {
  AssistantProviderError,
  providerErrorCodeForStatus,
  retryAfterSeconds,
  type AssistantProviderErrorCode,
} from './errors';
import {
  classifyNetworkFailure,
  defaultAssistantFetchEnvironment,
  loopbackInit,
  type AssistantFetchEnvironment,
} from './network';
import { createSseDataReader } from './sse';

export interface AssistantProviderTimeouts {
  /** From sending until the response headers arrive, including a codec's attestation. */
  responseMs: number;
  /** Longest pause between two pieces of a streamed answer. */
  idleMs: number;
  /** Whole answer, from sending to the last piece. */
  totalMs: number;
  /** Model list and connection test. */
  listMs: number;
}

/** A local model may first load into memory, so the first byte can take a while. */
export const DEFAULT_ASSISTANT_PROVIDER_TIMEOUTS: Readonly<AssistantProviderTimeouts> = {
  responseMs: 120_000,
  idleMs: 60_000,
  totalMs: 300_000,
  listMs: 20_000,
};

/** UTF-8 size limit of a request body. */
export const MAX_ASSISTANT_REQUEST_BYTES = 1_000_000;
/** Length limit of an answer's text. */
export const MAX_ASSISTANT_ANSWER_LENGTH = 200_000;
/** Size limit of a streamed response, including parts that are not answer text. */
export const MAX_ASSISTANT_STREAM_BYTES = 16 * 1024 * 1024;
/** Size limit of a model list response. */
export const MAX_ASSISTANT_MODEL_LIST_BYTES = 8 * 1024 * 1024;
/** Number of model IDs kept from a model list. */
export const MAX_ASSISTANT_MODELS = 5_000;
const MAX_ERROR_BODY_BYTES = 64 * 1024;
const MAX_MESSAGES = 100;
const MAX_MODEL_ID_LENGTH = 200;

export interface AssistantProviderClientOptions {
  config: AssistantProviderConfig;
  /** Omitted for providers without a key, such as most local servers. */
  credential?: AssistantCredential;
  /** Required exactly when `config.e2ee` is set, with the same scheme. */
  codec?: AssistantRequestCodec;
  timeouts?: Partial<AssistantProviderTimeouts>;
  environment?: Partial<AssistantFetchEnvironment>;
}

export interface AssistantCompleteOptions {
  signal?: AbortSignal;
  /**
   * Receives each new piece of answer text as it arrives (decrypted under a codec). Untrusted
   * text. If it throws, the request is cancelled and its error is rethrown unchanged.
   */
  onText?: (piece: string) => void;
}

export interface AssistantCompletion extends AssistantResponse {
  /** The provider's `finish_reason`, such as `stop` or `length` (answer cut at the limit). */
  finishReason?: string;
}

export interface AssistantConnectionResult {
  /** Model IDs the provider lists, sorted. A public list does not prove that the key works. */
  models: string[];
  /** Whether the configured model is in the list; undefined when none is configured. */
  modelListed?: boolean;
}

export interface AssistantProviderClient {
  readonly config: AssistantProviderConfig;
  /** Sends a prepared request and streams the answer. */
  complete(
    request: AssistantPreparedRequest,
    options?: AssistantCompleteOptions,
  ): Promise<AssistantCompletion>;
  /** Reads the provider's model list (`GET /models`). */
  listModels(options?: { signal?: AbortSignal }): Promise<string[]>;
  /** Checks address, CORS and model list; reports whether the configured model is offered. */
  testConnection(options?: { signal?: AbortSignal }): Promise<AssistantConnectionResult>;
}

/**
 * The exact Chat Completions body for a prepared request: its model and messages, `stream: true`
 * and `store: false`, nothing else. The preview and audit log show this; a codec may encrypt
 * the message content before it is sent.
 */
export function assistantChatBody(request: AssistantPreparedRequest): AssistantChatBody {
  return {
    model: request.model,
    messages: request.messages.map(({ role, content }) => ({ role, content })),
    stream: true,
    store: false,
  };
}

/** The audit payload of a prepared request: its body as JSON, without any credential. */
export const assistantRequestPayload = (request: AssistantPreparedRequest): string =>
  JSON.stringify(assistantChatBody(request));

const utf8Length = (text: string) => new TextEncoder().encode(text).byteLength;

const MESSAGE_ROLES = new Set<AssistantMessage['role']>(['system', 'user', 'assistant']);
const PRINTABLE = /^[\x21-\x7e]+$/;
const CODEC_HEADER_NAME = /^x-[a-z0-9-]{1,64}$/i;
const CODEC_HEADER_VALUE = /^[\x20-\x7e]{0,4096}$/;
const FINISH_REASON = /^[a-z_]{1,40}$/;

/** Thrown inside the client to carry the caller's own `onText` error out unchanged. */
class CallbackFailure {
  constructor(readonly error: unknown) {}
}

/** One timer for the whole request and one for its current stage. */
class Deadline {
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private stage: ReturnType<typeof setTimeout> | undefined;
  private readonly total: ReturnType<typeof setTimeout>;

  constructor(
    private readonly caller: AbortSignal | undefined,
    totalMs: number,
  ) {
    this.signal = caller
      ? AbortSignal.any([caller, this.controller.signal])
      : this.controller.signal;
    this.total = setTimeout(() => this.controller.abort(), totalMs);
  }

  arm(ms: number) {
    clearTimeout(this.stage);
    this.stage = setTimeout(() => this.controller.abort(), ms);
  }

  dispose() {
    clearTimeout(this.stage);
    clearTimeout(this.total);
  }

  get abortCode(): 'cancelled' | 'timeout' | undefined {
    if (this.caller?.aborted) return 'cancelled';
    if (this.controller.signal.aborted) return 'timeout';
    return undefined;
  }
}

function invalidRequest(): AssistantProviderError {
  return new AssistantProviderError('invalid-request');
}

function checkModelId(model: unknown): model is string {
  return typeof model === 'string' && model.length <= MAX_MODEL_ID_LENGTH && PRINTABLE.test(model);
}

function checkMessages(messages: unknown): messages is AssistantMessage[] {
  return (
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.length <= MAX_MESSAGES &&
    messages.every(
      (message) =>
        !!message &&
        typeof message === 'object' &&
        MESSAGE_ROLES.has((message as AssistantMessage).role) &&
        typeof (message as AssistantMessage).content === 'string',
    )
  );
}

/** Reads at most `maxBytes` of a body as UTF-8; more is `invalid-response`. */
async function readCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      total += value.byteLength;
      if (total > maxBytes) throw new AssistantProviderError('invalid-response');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function statusFailure(response: Response): Promise<AssistantProviderError> {
  let body: unknown;
  try {
    body = parseJson(await readCapped(response, MAX_ERROR_BODY_BYTES));
  } catch {
    body = undefined;
  }
  const code = providerErrorCodeForStatus(response.status, body);
  return new AssistantProviderError(code, {
    status: response.status,
    retryAfterSeconds:
      code === 'rate-limited' ? retryAfterSeconds(response.headers.get('retry-after')) : undefined,
  });
}

/** Model IDs from an OpenAI-format list (`{data: [{id}]}`) or a bare array. */
export function readModelIds(body: unknown): string[] {
  const list = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data)
      ? ((body as { data: unknown[] }).data as unknown[])
      : undefined;
  if (!list) throw new AssistantProviderError('invalid-response');
  const ids = new Set<string>();
  for (const item of list) {
    const id = item && typeof item === 'object' ? (item as { id?: unknown }).id : undefined;
    if (checkModelId(id)) ids.add(id);
    if (ids.size >= MAX_ASSISTANT_MODELS) break;
  }
  return [...ids].sort();
}

function hasError(chunk: unknown): boolean {
  return (
    !!chunk &&
    typeof chunk === 'object' &&
    'error' in chunk &&
    (chunk as { error?: unknown }).error != null
  );
}

function firstChoice(chunk: unknown): Record<string, unknown> | undefined {
  if (!chunk || typeof chunk !== 'object') return undefined;
  const choices = (chunk as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== 'object') return undefined;
  return choices[0] as Record<string, unknown>;
}

function contentOf(container: unknown): string | undefined {
  if (!container || typeof container !== 'object') return undefined;
  const content = (container as { content?: unknown }).content;
  if (content == null) return undefined;
  if (typeof content !== 'string') throw new AssistantProviderError('invalid-response');
  return content;
}

async function openChunk(session: AssistantCodecSession, chunk: unknown): Promise<string> {
  let piece: unknown;
  try {
    piece = await session.openChunk(chunk);
  } catch {
    throw new AssistantProviderError('e2ee-failed');
  }
  if (typeof piece !== 'string') throw new AssistantProviderError('e2ee-failed');
  return piece;
}

/** Validates what a codec returned and builds the body actually sent. */
function sealedRequest(
  session: AssistantCodecSession,
  plain: AssistantChatBody,
): { body: AssistantChatBody; headers: Record<string, string> } {
  const fail = () => new AssistantProviderError('e2ee-failed');
  if (
    !session ||
    typeof session !== 'object' ||
    typeof session.openChunk !== 'function' ||
    typeof session.finish !== 'function'
  )
    throw fail();
  if (!ASSISTANT_ATTESTATION_STEPS.includes(session.attestation)) throw fail();
  const messages = session.body?.messages;
  if (
    !checkMessages(messages) ||
    messages.length !== plain.messages.length ||
    messages.some((message, index) => message.role !== plain.messages[index]!.role)
  )
    throw fail();
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(session.headers ?? {})) {
    if (!CODEC_HEADER_NAME.test(name) || typeof value !== 'string') throw fail();
    if (!CODEC_HEADER_VALUE.test(value)) throw fail();
    headers[name.toLowerCase()] = value;
  }
  return {
    body: {
      model: plain.model,
      messages: messages.map(({ role, content }) => ({ role, content })),
      stream: true,
      store: false,
    },
    headers,
  };
}

/**
 * Creates the OpenAI-format client for one provider. The configuration is validated again here;
 * a provider configured for end-to-end encryption is refused without its codec, and a codec is
 * refused for a provider without it, so content is never sent in the clear by mistake.
 * Requests omit cookies, the referrer and every attribution header, and do not follow redirects.
 */
export function createAssistantProviderClient(
  options: AssistantProviderClientOptions,
): AssistantProviderClient {
  const parsed = assistantProviderConfigSchema.safeParse(options.config);
  if (!parsed.success) throw invalidRequest();
  const config = parsed.data;
  const codec = options.codec;
  if ((config.e2ee ?? null) !== (codec?.scheme ?? null)) throw invalidRequest();

  let apiKey: AssistantApiKey | undefined;
  if (options.credential) {
    if (options.credential.providerId !== config.id) throw invalidRequest();
    try {
      apiKey = assistantApiKey(options.credential.apiKey);
    } catch {
      throw invalidRequest();
    }
  }

  const timeouts = { ...DEFAULT_ASSISTANT_PROVIDER_TIMEOUTS, ...options.timeouts };
  const environment: AssistantFetchEnvironment = {
    ...defaultAssistantFetchEnvironment(),
    ...options.environment,
  };
  const base = new URL(config.baseUrl);
  const requestInit: RequestInit = {
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    ...loopbackInit(base),
  };
  const authorization: Record<string, string> = apiKey ? { authorization: `Bearer ${apiKey}` } : {};

  /** Turns anything thrown during a request into a provider error without its text. */
  function failure(error: unknown, deadline: Deadline, bytesSent: number): unknown {
    if (error instanceof CallbackFailure) return error.error;
    const aborted = deadline.abortCode;
    if (aborted) return new AssistantProviderError(aborted, { bytesSent });
    if (error instanceof AssistantProviderError)
      return new AssistantProviderError(error.code, {
        status: error.status,
        retryAfterSeconds: error.retryAfterSeconds,
        bytesSent,
      });
    return new AssistantProviderError('invalid-response', { bytesSent });
  }

  async function send(
    url: string,
    init: RequestInit,
    deadline: Deadline,
    keySent: boolean,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await environment.fetch(url, { ...requestInit, ...init, signal: deadline.signal });
    } catch {
      const aborted = deadline.abortCode;
      if (aborted) throw new AssistantProviderError(aborted);
      const code: AssistantProviderErrorCode = await classifyNetworkFailure(
        config.baseUrl,
        { keySent, signal: deadline.signal },
        environment,
      );
      throw new AssistantProviderError(code);
    }
    if (!response.ok) throw await statusFailure(response);
    return response;
  }

  async function openCodec(plain: AssistantChatBody, deadline: Deadline) {
    try {
      return await codec!.open(plain, {
        baseUrl: config.baseUrl,
        fetchJson: (url) => fetchJson(url, deadline),
        signal: deadline.signal,
      });
    } catch (error) {
      // Codec refusals and `fetchJson` failures keep their code; anything else is discarded.
      if (error instanceof AssistantProviderError) throw error;
      throw new AssistantProviderError(deadline.abortCode ?? 'e2ee-failed');
    }
  }

  /** GET of a JSON document on the provider's host, without the key, for a codec. */
  async function fetchJson(url: string, deadline: Deadline): Promise<unknown> {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      throw new AssistantProviderError('e2ee-failed');
    }
    // A codec reads only from the configured provider, so no other host learns of the request.
    if (target.origin !== base.origin) throw new AssistantProviderError('e2ee-failed');
    // Bounded by the request's own deadline (response timeout and cancel), which `signal`
    // from the codec context already follows.
    const response = await send(
      target.href,
      { method: 'GET', headers: { accept: 'application/json' } },
      deadline,
      false,
    );
    const body = parseJson(await readCapped(response, MAX_ASSISTANT_MODEL_LIST_BYTES));
    if (body === undefined) throw new AssistantProviderError('invalid-response');
    return body;
  }

  async function readAnswer(
    response: Response,
    deadline: Deadline,
    session: AssistantCodecSession | undefined,
    onText: AssistantCompleteOptions['onText'],
  ): Promise<{ text: string; finishReason?: string }> {
    let text = '';
    let finishReason: string | undefined;
    let complete = false;

    const add = async (piece: string | undefined) => {
      if (piece === undefined || piece === '') return;
      text += piece;
      if (text.length > MAX_ASSISTANT_ANSWER_LENGTH)
        throw new AssistantProviderError('invalid-response');
      try {
        onText?.(piece);
      } catch (error) {
        throw new CallbackFailure(error);
      }
    };
    const finish = (choice: Record<string, unknown>) => {
      const reason = choice.finish_reason;
      if (typeof reason !== 'string') return;
      complete = true;
      if (FINISH_REASON.test(reason)) finishReason = reason;
    };

    const type = response.headers.get('content-type') ?? '';
    if (/^\s*application\/json\b/i.test(type)) {
      // A server that ignored `stream: true` and sent the whole answer at once.
      deadline.arm(timeouts.idleMs);
      const body = parseJson(await readCapped(response, MAX_ASSISTANT_STREAM_BYTES));
      if (hasError(body)) throw new AssistantProviderError('provider-error');
      const choice = firstChoice(body);
      if (!choice) throw new AssistantProviderError('invalid-response');
      await add(session ? await openChunk(session, body) : contentOf(choice.message));
      finish(choice);
      if (!complete) throw new AssistantProviderError('incomplete');
      return { text, finishReason };
    }
    if (!/^\s*text\/event-stream\b/i.test(type) || !response.body)
      throw new AssistantProviderError('invalid-response');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const sse = createSseDataReader();
    let total = 0;
    let done = false;
    const handle = async (data: string) => {
      if (data.trim() === '[DONE]') {
        complete = true;
        done = true;
        return;
      }
      const chunk = parseJson(data);
      if (chunk === undefined) throw new AssistantProviderError('invalid-response');
      if (hasError(chunk)) throw new AssistantProviderError('provider-error');
      // Under a codec every chunk goes to it, also one without choices, so it sees all text.
      if (session) await add(await openChunk(session, chunk));
      const choice = firstChoice(chunk);
      if (!choice) return;
      if (!session) await add(contentOf(choice.delta));
      finish(choice);
    };
    try {
      while (!done) {
        deadline.arm(timeouts.idleMs);
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch {
          throw new AssistantProviderError(deadline.abortCode ?? 'incomplete');
        }
        let events: string[];
        if (chunk.done) {
          events = [...sse.push(decoder.decode()), ...sse.end()];
        } else {
          total += chunk.value.byteLength;
          if (total > MAX_ASSISTANT_STREAM_BYTES)
            throw new AssistantProviderError('invalid-response');
          events = sse.push(decoder.decode(chunk.value, { stream: true }));
        }
        for (const data of events) {
          await handle(data);
          if (done) break;
        }
        if (chunk.done) break;
      }
    } finally {
      reader.cancel().catch(() => undefined);
    }
    if (!complete) throw new AssistantProviderError('incomplete');
    return { text, finishReason };
  }

  async function complete(
    request: AssistantPreparedRequest,
    options: AssistantCompleteOptions = {},
  ): Promise<AssistantCompletion> {
    if (options.signal?.aborted) throw new AssistantProviderError('cancelled');
    if (
      !request ||
      request.providerId !== config.id ||
      request.tier !== config.tier ||
      !checkModelId(request.model) ||
      !checkMessages(request.messages)
    )
      throw invalidRequest();

    const plain = assistantChatBody(request);
    const deadline = new Deadline(options.signal, timeouts.totalMs);
    deadline.arm(timeouts.responseMs);
    let bytesSent = 0;
    let session: AssistantCodecSession | undefined;
    let codecAttestation: AssistantCodecSession['attestation'] | undefined;
    try {
      let body = plain;
      let headers: Record<string, string> = {};
      if (codec) {
        session = await openCodec(plain, deadline);
        ({ body, headers } = sealedRequest(session, plain));
        codecAttestation = session.attestation;
      }
      const payload = JSON.stringify(body);
      const bytes = utf8Length(payload);
      if (bytes > MAX_ASSISTANT_REQUEST_BYTES)
        throw new AssistantProviderError('request-too-large');
      bytesSent = bytes;
      const response = await send(
        `${config.baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: {
            ...headers,
            accept: 'text/event-stream',
            'content-type': 'application/json',
            ...authorization,
          },
          body: payload,
        },
        deadline,
        apiKey !== undefined,
      );
      const answer = await readAnswer(response, deadline, session, options.onText);
      let text = answer.text;
      if (session) {
        let rest: unknown;
        try {
          rest = await session.finish();
        } catch {
          throw new AssistantProviderError('e2ee-failed');
        }
        if (typeof rest !== 'string') throw new AssistantProviderError('e2ee-failed');
        if (rest !== '') {
          text += rest;
          if (text.length > MAX_ASSISTANT_ANSWER_LENGTH)
            throw new AssistantProviderError('invalid-response');
          try {
            options.onText?.(rest);
          } catch (error) {
            throw new CallbackFailure(error);
          }
        }
        session = undefined;
      }
      return {
        text,
        bytesSent,
        attestation: codecAttestation ?? 'none',
        ...(answer.finishReason ? { finishReason: answer.finishReason } : {}),
      };
    } catch (error) {
      try {
        session?.dispose?.();
      } catch {
        // Disposal is best effort; the original failure is reported.
      }
      throw failure(error, deadline, bytesSent);
    } finally {
      deadline.dispose();
    }
  }

  async function listModels(options: { signal?: AbortSignal } = {}): Promise<string[]> {
    if (options.signal?.aborted) throw new AssistantProviderError('cancelled');
    const deadline = new Deadline(options.signal, timeouts.listMs);
    try {
      const response = await send(
        `${config.baseUrl}/models`,
        { method: 'GET', headers: { accept: 'application/json', ...authorization } },
        deadline,
        apiKey !== undefined,
      );
      const body = parseJson(await readCapped(response, MAX_ASSISTANT_MODEL_LIST_BYTES));
      return readModelIds(body);
    } catch (error) {
      throw failure(error, deadline, 0);
    } finally {
      deadline.dispose();
    }
  }

  async function testConnection(
    options: { signal?: AbortSignal } = {},
  ): Promise<AssistantConnectionResult> {
    const models = await listModels(options);
    return config.model ? { models, modelListed: models.includes(config.model) } : { models };
  }

  return { config, complete, listModels, testConnection };
}
