/**
 * The tool executor: argument validation in Kassiber's fixed order, then the gates in
 * `ASSISTANT_TOOL_GATES` order, then the tool, then the result floor (Kassiber's
 * `validate.rs`, `executor.rs` and `mutate.rs`, see `../VENDOR.md`). A call that fails a gate
 * is refused with that gate's reason and never reaches a later gate or the tool; the user is
 * never asked about a call that a gate before consent refuses.
 *
 * Tools are injected through `AssistantToolRegistry`; this file has no tools of its own, sends
 * nothing and stores nothing beyond the failure records it is given.
 */
import { ASSISTANT_TXID_TEXT_PATTERN } from '../contextPacket';
import { ASSISTANT_REDACTED, isSecretKeyName, type AssistantRedactor } from '../redaction';
import { isRemoteTier, type AssistantTier } from '../vocabulary';
import {
  ASSISTANT_CONSENT_DENIAL_REASONS,
  ASSISTANT_CONSENT_TIMEOUT_MS,
  ASSISTANT_TOOL_CODE_PATTERN,
  ASSISTANT_UNKNOWN_TOOL,
  MAX_CANONICAL_JSON_DEPTH,
  MAX_FAILURE_HINT_CHARS,
  MAX_TOOL_ARGUMENT_CHARS,
  MAX_TOOL_ERROR_DETAILS_CHARS,
  MAX_TOOL_SCHEMA_DEPTH,
  assistantConsentAllows,
  assistantConsentClass,
  assistantConsentRecordSchema,
  assistantReadGrantAllows,
  assistantReadGrantSchema,
  assistantToolCallSchema,
  assistantToolDenied,
  assistantToolParametersSchema,
  assistantToolWireName,
  canonicalAssistantJson,
  isPlainToolText,
  type AssistantCallConsentClass,
  type AssistantConsentDecision,
  type AssistantConsentRecord,
  type AssistantJsonObject,
  type AssistantJsonValue,
  type AssistantPlan,
  type AssistantReadGrant,
  type AssistantRemediation,
  type AssistantToolCall,
  type AssistantToolDefinition,
  type AssistantToolDenial,
  type AssistantToolDenialReason,
  type AssistantToolResult,
  type AssistantToolSurface,
  type AssistantUndoHint,
} from './contracts';
import {
  assistantBoundedText,
  assistantFailureCode,
  assistantIdLevelDetails,
  type AssistantFailureOutcome,
  type AssistantFailureScope,
  type AssistantToolFailureStore,
} from './failures';

// ---------------------------------------------------------------------------------------------
// Argument validation (Kassiber's `validate.rs`)
// ---------------------------------------------------------------------------------------------

/** A refused argument document: the message names the path, the details its keys. */
export class AssistantToolArgumentError extends Error {
  readonly details?: AssistantJsonObject;
  constructor(message: string, details?: AssistantJsonObject) {
    super(message);
    this.name = 'AssistantToolArgumentError';
    if (details !== undefined) this.details = details;
  }
}

type Schema = Record<string, unknown>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const typeMatches = (value: unknown, expected: unknown): boolean => {
  switch (expected) {
    case 'null':
      return value === null;
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'string':
      return typeof value === 'string';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isObject(value);
    default:
      return false;
  }
};

/** JSON equality of two argument values. */
function jsonEqual(a: unknown, b: unknown): boolean {
  try {
    return canonicalAssistantJson(a) === canonicalAssistantJson(b);
  } catch {
    return false;
  }
}

const patterns = new Map<string, RegExp>();

/** A schema pattern, compiled once; Kassiber's `re.search` semantics (unanchored). */
function compiled(source: string): RegExp {
  let pattern = patterns.get(source);
  if (pattern === undefined) {
    try {
      pattern = new RegExp(source);
    } catch {
      throw new AssistantToolArgumentError('Tool schema is invalid.');
    }
    patterns.set(source, pattern);
  }
  return pattern;
}

const integerKeyword = (schema: Schema, keyword: string): number | undefined => {
  const value = schema[keyword];
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
};

const numberKeyword = (schema: Schema, keyword: string): number | undefined => {
  const value = schema[keyword];
  return typeof value === 'number' ? value : undefined;
};

const pathError = (path: string, suffix: string, details?: AssistantJsonObject) =>
  new AssistantToolArgumentError(`Tool argument ${path}${suffix}`, details);

/**
 * Kassiber's `_validate_ai_schema_value`: one value against one JSON schema node, check by
 * check in this order: type, enum (and `const`), then for objects required fields before
 * unknown fields before each field's own checks, for lists their bounds and items, for text
 * its length and then its pattern, for numbers their bounds. Throws the first failure.
 */
export function validateAssistantSchemaValue(
  value: unknown,
  schema: Schema,
  path: string,
  depth = 0,
): void {
  if (depth > MAX_TOOL_SCHEMA_DEPTH)
    throw new AssistantToolArgumentError('Tool arguments are nested too deeply.');
  const expected =
    typeof schema.type === 'string' ? [schema.type] : Array.isArray(schema.type) ? schema.type : [];
  if (expected.length > 0 && !expected.some((type) => typeMatches(value, type)))
    throw pathError(path, ' has the wrong type.', {
      path,
      expected: expected.filter((type): type is string => typeof type === 'string'),
    });
  const allowed = Array.isArray(schema.enum)
    ? schema.enum
    : 'const' in schema
      ? [schema.const]
      : undefined;
  if (allowed !== undefined && !allowed.some((item) => jsonEqual(value, item)))
    throw pathError(path, ' is unsupported.', {
      path,
      allowed: allowed.filter((item): item is AssistantJsonValue => item !== undefined),
    });
  if (isObject(value)) {
    const properties = isObject(schema.properties) ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    const missing = required.filter((key) => typeof key !== 'string' || !Object.hasOwn(value, key));
    if (missing.length > 0)
      throw pathError(path, ' is missing required fields.', {
        path,
        missing: missing.filter((key): key is string => typeof key === 'string'),
      });
    const additional = 'additionalProperties' in schema ? schema.additionalProperties : true;
    const unknown = Object.keys(value)
      .filter((key) => !Object.hasOwn(properties, key))
      .sort();
    if (additional === false && unknown.length > 0)
      throw pathError(path, ' received unsupported fields.', { path, unknown });
    for (const [key, item] of Object.entries(value)) {
      const own = Object.hasOwn(properties, key) ? properties[key] : undefined;
      const child = isObject(own) ? own : isObject(additional) ? additional : undefined;
      if (child !== undefined)
        validateAssistantSchemaValue(item, child, `${path}.${key}`, depth + 1);
    }
  }
  if (Array.isArray(value)) {
    const minimum = integerKeyword(schema, 'minItems');
    if (minimum !== undefined && value.length < minimum)
      throw pathError(path, ' has too few items.');
    const maximum = integerKeyword(schema, 'maxItems');
    if (maximum !== undefined && value.length > maximum)
      throw pathError(path, ' has too many items.');
    if (schema.uniqueItems === true) {
      const seen = new Set<string>();
      for (const item of value) {
        const canonical = canonicalAssistantJson(item);
        if (seen.has(canonical)) throw pathError(path, ' contains duplicate items.');
        seen.add(canonical);
      }
    }
    if (isObject(schema.items))
      for (const [index, item] of value.entries())
        validateAssistantSchemaValue(item, schema.items, `${path}[${index}]`, depth + 1);
  }
  if (typeof value === 'string') {
    const length = [...value].length;
    const minimum = integerKeyword(schema, 'minLength');
    if (minimum !== undefined && length < minimum) throw pathError(path, ' is too short.');
    const maximum = integerKeyword(schema, 'maxLength');
    if (maximum !== undefined && length > maximum) throw pathError(path, ' is too long.');
    if (typeof schema.pattern === 'string' && !compiled(schema.pattern).test(value))
      throw pathError(path, ' does not match its required format.');
  }
  if (typeof value === 'number') {
    const exclusiveMinimum = numberKeyword(schema, 'exclusiveMinimum');
    if (exclusiveMinimum !== undefined && value <= exclusiveMinimum)
      throw pathError(path, ' must be greater than its minimum.');
    const exclusiveMaximum = numberKeyword(schema, 'exclusiveMaximum');
    if (exclusiveMaximum !== undefined && value >= exclusiveMaximum)
      throw pathError(path, ' must be less than its maximum.');
    const minimum = numberKeyword(schema, 'minimum');
    if (minimum !== undefined && value < minimum) throw pathError(path, ' is below its minimum.');
    const maximum = numberKeyword(schema, 'maximum');
    if (maximum !== undefined && value > maximum) throw pathError(path, ' exceeds its maximum.');
  }
}

const jsonSchemas = new WeakMap<AssistantToolDefinition, Schema>();

/** A zod issue path as a record may show it: schema keys and indexes, other keys withheld. */
const issuePath = (segments: readonly PropertyKey[]): string =>
  segments
    .map((segment) =>
      typeof segment === 'number'
        ? `[${segment}]`
        : typeof segment === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(segment)
          ? `.${segment}`
          : '.[key]',
    )
    .join('');

/**
 * Kassiber's `_validate_ai_tool_arguments`, then the tool's own zod schema: the size bound,
 * the JSON schema the provider was given, then the refinements only zod knows. Returns the
 * parsed arguments (defaults applied) or throws `AssistantToolArgumentError`.
 */
export function validateAssistantToolArguments<A extends Record<string, unknown>>(
  tool: AssistantToolDefinition<A>,
  args: unknown,
): A {
  let size: number;
  try {
    size = JSON.stringify(args)?.length ?? Number.POSITIVE_INFINITY;
  } catch {
    throw new AssistantToolArgumentError('Tool arguments are not JSON.');
  }
  if (size > MAX_TOOL_ARGUMENT_CHARS)
    throw new AssistantToolArgumentError('Tool arguments are too large.');
  const definition = tool as AssistantToolDefinition;
  let schema = jsonSchemas.get(definition);
  if (schema === undefined) {
    try {
      schema = assistantToolParametersSchema(tool);
    } catch {
      throw new AssistantToolArgumentError('Tool schema is invalid.');
    }
    jsonSchemas.set(definition, schema);
  }
  validateAssistantSchemaValue(args, schema, tool.name);
  const parsed = tool.parameters.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw pathError(`${tool.name}${issuePath(issue?.path ?? [])}`, ' is invalid.');
  }
  return parsed.data;
}

// ---------------------------------------------------------------------------------------------
// The result floor (Kassiber's `redact.rs`)
// ---------------------------------------------------------------------------------------------

const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>]+/gi;
/**
 * Real absolute paths only: a home or system root (`/home/`, `/Users/`, `/tmp/`, …), `~/`, a
 * drive letter or a UNC share. Ordinary text with slashes ("Coffee / lunch / dinner", "50/50",
 * app routes such as `/transactions/123`) is not a path. A path runs to the next whitespace;
 * it continues past a space only when the next word goes on with a separator, as in
 * a user folder named with a space.
 */
const PATH_PATTERN = new RegExp(
  [
    '(?:',
    String.raw`(?<![\w.~-])~(?=[\\/])`,
    String.raw`|(?<![\w.~-])\/(?:home|Users|root|tmp|var|etc|opt|mnt|media|private|Volumes|srv|usr|run|Library)(?=[\\/])`,
    String.raw`|(?<![A-Za-z0-9])[A-Za-z]:[\\/]`,
    String.raw`|\\\\(?=[^\s\\])`,
    ')',
    String.raw`[^\s'"<>]*(?:[ \t][^\s'"<>\\/]+[\\/][^\s'"<>]*)*`,
  ].join(''),
  'g',
);
const EXTENDED_KEY_PATTERN = /\b[xyztuvYZUV](?:pub|prv)[1-9A-HJ-NP-Za-km-z]{100,112}\b/g;
const WIF_PATTERN = /\b[5KLc9][1-9A-HJ-NP-Za-km-z]{50,51}\b/g;
const DESCRIPTOR_PATTERN =
  /\b(?:sh|wsh|pkh|wpkh|tr|rawtr|combo|multi|sortedmulti|multi_a|sortedmulti_a|addr|raw|ct|elsh|elwsh|elwpkh|eltr|elpkh|slip77)\(.*/gi;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const SECRET_TOKEN_PATTERN = /\bsk-[A-Za-z0-9_-]{8,}/g;

/** Kassiber's `scrub_text`: secrets in free text, then URLs, then local paths. */
function scrubText(text: string): string {
  return text
    .replace(EXTENDED_KEY_PATTERN, ASSISTANT_REDACTED)
    .replace(WIF_PATTERN, ASSISTANT_REDACTED)
    .replace(DESCRIPTOR_PATTERN, ASSISTANT_REDACTED)
    .replace(BEARER_PATTERN, `Bearer ${ASSISTANT_REDACTED}`)
    .replace(SECRET_TOKEN_PATTERN, ASSISTANT_REDACTED)
    .replace(URL_PATTERN, ASSISTANT_REDACTED)
    .replace(PATH_PATTERN, ASSISTANT_REDACTED);
}

/**
 * Kassiber's `redact_ai_tool_result`: values of secret-named fields blanked, `debug` fields
 * dropped, and secrets, URLs and local paths scrubbed from every string, on every tier. Throws
 * `TypeError` for anything that is not plain JSON.
 */
export function assistantToolResultFloor(value: unknown, depth = 0): AssistantJsonValue {
  if (depth > MAX_CANONICAL_JSON_DEPTH) throw new TypeError('Value is nested too deeply.');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Value holds a non-finite number.');
    return value;
  }
  if (typeof value === 'string') return scrubText(value);
  if (Array.isArray(value)) return value.map((item) => assistantToolResultFloor(item, depth + 1));
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
      throw new TypeError('Value holds a non-plain object.');
    const out: AssistantJsonObject = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined || key === 'debug') continue;
      out[key] = isSecretKeyName(key)
        ? ASSISTANT_REDACTED
        : assistantToolResultFloor(item, depth + 1);
    }
    return out;
  }
  throw new TypeError('Value is not JSON.');
}

/** Free text a refusal may carry: floored, plain, bounded. */
function refusalText(text: string | undefined, max: number): string | undefined {
  if (text === undefined) return undefined;
  const floored = scrubText(text);
  const plain = assistantBoundedText(floored, max - 1).trim();
  return plain.length > 0 && isPlainToolText(plain) ? plain : undefined;
}

// ---------------------------------------------------------------------------------------------
// Digest handles
// ---------------------------------------------------------------------------------------------

/**
 * What the model sends in a `digestArguments` field: a plan handle (`P1`, `P2`, …) or the first
 * 16 hex digits of another digest it was shown. Tools use it in their argument schema.
 */
export const ASSISTANT_DIGEST_HANDLE_PATTERN = /^(?:P[1-9][0-9]{0,8}|[0-9a-f]{16})$/;

const DIGEST_RUN = /(?<![0-9a-fA-F])[0-9a-f]{64}(?![0-9a-fA-F])/g;

/**
 * The model never sees a 64-hex digest (it would also look like a txid to a remote tier's
 * floor). Plans are shown as `P1`, `P2`, …; other digests a tool reports (such as an argument
 * digest) as their first 16 hex digits. The table maps a handle back to the full digest, on
 * this device only. Keep one per chat, so a plan shown in one turn can be applied in the next.
 */
export interface AssistantDigestHandles {
  /** The handle of a plan's digest; the same digest keeps its handle. */
  plan(plan: Pick<AssistantPlan, 'digest'>): string;
  /** The 16-hex handle of another digest, or `undefined` when that prefix names another one. */
  digest(digest: string): string | undefined;
  /** The digest a handle names, and whether it is a plan's. */
  resolve(handle: string): { digest: string; plan: boolean } | undefined;
  /** Text with every known digest replaced by its handle. */
  shorten(text: string): string;
}

export function createAssistantDigestHandles(): AssistantDigestHandles {
  const byDigest = new Map<string, string>();
  const byHandle = new Map<string, { digest: string; plan: boolean }>();
  let plans = 0;
  return {
    plan({ digest }) {
      const known = byDigest.get(digest);
      if (known !== undefined && byHandle.get(known)?.plan === true) return known;
      plans += 1;
      const handle = `P${plans}`;
      byDigest.set(digest, handle);
      byHandle.set(handle, { digest, plan: true });
      return handle;
    },
    digest(digest) {
      const known = byDigest.get(digest);
      if (known !== undefined) return known;
      const handle = digest.slice(0, 16);
      if (!/^[0-9a-f]{64}$/.test(digest) || byHandle.has(handle)) return undefined;
      byDigest.set(digest, handle);
      byHandle.set(handle, { digest, plan: false });
      return handle;
    },
    resolve: (handle) => byHandle.get(handle),
    shorten: (text) => text.replace(DIGEST_RUN, (run) => byDigest.get(run) ?? run),
  };
}

/** A value with every known digest in its strings replaced by its handle. */
function shortenDigests(value: unknown, handles: AssistantDigestHandles, depth = 0): unknown {
  if (depth > MAX_CANONICAL_JSON_DEPTH) return value;
  if (typeof value === 'string') return handles.shorten(value);
  if (Array.isArray(value)) return value.map((item) => shortenDigests(item, handles, depth + 1));
  if (value !== null && typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return value;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value))
      out[key] = shortenDigests(item, handles, depth + 1);
    return out;
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// Tools, consent and the turn
// ---------------------------------------------------------------------------------------------

/**
 * Codes whose bounded, id-level details the model needs to act on (Kassiber's
 * `ERROR_DETAIL_CODES`); other codes' details stay in the failure record.
 */
export const ASSISTANT_TOOL_ERROR_DETAIL_CODES: readonly string[] = [
  'ambiguous_reference',
  'interaction_required',
  'plan_stale',
];

/**
 * What a tool throws for an expected failure. `code` is a lower snake code (anything else
 * becomes `tool_error`); `message` and `hint` are shown to the model after the floor.
 */
export class AssistantToolError extends Error {
  readonly code: string;
  readonly hint?: string;
  readonly details?: AssistantJsonObject;
  readonly remediation?: AssistantRemediation;
  constructor(
    code: string,
    message?: string,
    options: {
      hint?: string;
      details?: AssistantJsonObject;
      remediation?: AssistantRemediation;
    } = {},
  ) {
    super(message ?? '');
    this.name = 'AssistantToolError';
    this.code = ASSISTANT_TOOL_CODE_PATTERN.test(code) ? code : 'tool_error';
    if (options.hint !== undefined) this.hint = options.hint;
    if (options.details !== undefined) this.details = options.details;
    if (options.remediation !== undefined) this.remediation = options.remediation;
  }
}

/** What a run hands to the tool besides its validated arguments. */
export interface AssistantToolRunContext {
  callId: string;
  tier: AssistantTier;
  surface: AssistantToolSurface;
  signal?: AbortSignal;
}

/** A tool's raw outcome. The executor projects `result`; the model never sees it raw. */
export interface AssistantToolRunOutput {
  result: unknown;
  /** The undo step a write created; attached only for reversible writes. */
  undo?: AssistantUndoHint;
  /** A plan preview that answered but cannot be applied; recorded as a failure. */
  planFailure?: { code: string; hint?: string; details?: AssistantJsonObject };
  /** Plans this call computed; the model sees each digest as a plan handle (`P1`). */
  plans?: readonly Pick<AssistantPlan, 'digest'>[];
  /** Other digests the result reports; the model sees each as its 16-hex handle. */
  digests?: readonly string[];
}

/**
 * The tools the executor may run. `get` finds a catalogue entry by name or wire name (an
 * `AssistantToolCatalog` fits); `run` runs one with arguments that passed every gate.
 */
export interface AssistantToolRegistry {
  get(name: string): AssistantToolDefinition | undefined;
  run(
    tool: AssistantToolDefinition,
    args: Record<string, unknown>,
    context: AssistantToolRunContext,
  ): Promise<AssistantToolRunOutput>;
}

/** What the consent card shows for one call; computed by the program, never by the model. */
export interface AssistantCallConsentRequest {
  /**
   * The call as it will run: its arguments are the validated ones the tool receives (defaults
   * applied, digest handles mapped back). The record's `argumentsDigest` is taken over these.
   */
  call: AssistantToolCall;
  tool: AssistantToolDefinition;
  consentClass: AssistantCallConsentClass;
  /** `tool.describeCall` over the validated arguments, when the tool has one. */
  line?: string;
  /**
   * Exactly the arguments the write will use, unfiltered, so the card hides nothing the user
   * approves. The card is shown on this device only.
   */
  argumentsPreview: AssistantJsonValue;
  /** For a plan-bound apply: the plan's digest; the record must carry it as `planDigest`. */
  planDigest?: string;
  requestedAt: string;
}

/** What the read-grant card asks: reads of one area for this chat, provider and tier. */
export interface AssistantReadGrantRequest {
  tool: AssistantToolDefinition;
  chat: AssistantToolChat;
  tier: Exclude<AssistantTier, 'local'>;
}

/**
 * The consent queue the executor asks (B5 provides it). Every answer is checked here again:
 * a record for another call, tool, class or argument set, or a grant for another chat,
 * provider, tier or area, lets nothing run. `signal` ends when the call is cancelled or the
 * consent timeout passes; the card should close then.
 */
export interface AssistantConsentPort {
  /** Asks for one write or egress; resolves with the audited record of the decision. */
  askCall(
    request: AssistantCallConsentRequest,
    signal: AbortSignal,
  ): Promise<AssistantConsentRecord>;
  /** The read grants this chat holds now. */
  readGrants(): readonly AssistantReadGrant[];
  /** Asks to allow reads of one area for the chat; a granted answer is also kept by the port. */
  askReadGrant(
    request: AssistantReadGrantRequest,
    signal: AbortSignal,
  ): Promise<AssistantReadGrant | Exclude<AssistantConsentDecision, 'allow-once'>>;
}

export interface AssistantToolChat {
  chatId: string;
  providerId: string;
}

/** Everything one turn's executor needs. */
export interface AssistantToolTurn {
  tier: AssistantTier;
  surface: AssistantToolSurface;
  /**
   * Wire names offered to the model in this turn, `load_tools` additions included. A chat or
   * auto-read call without a list is refused; only a direct caller may omit it.
   */
  advertised?: readonly string[];
  /** The "may propose changes" setting (P8); without it every write is refused. */
  mayProposeChanges: boolean;
  chat?: AssistantToolChat;
  consent?: AssistantConsentPort;
  scope: AssistantFailureScope;
  failures?: AssistantToolFailureStore;
  signal?: AbortSignal;
  /** A tier redactor run over every result and refusal after the floor (the context redactor). */
  redactor?: AssistantRedactor;
  /** The chat's digest handles; without one, handles last for this executor only. */
  handles?: AssistantDigestHandles;
  now?: () => Date;
}

export interface AssistantToolExecutor {
  /** Runs one call through every gate. Never throws; a refusal is a result. */
  execute(call: AssistantToolCall): Promise<AssistantToolResult>;
}

type Gate = { ok: true } | { ok: false; denial: AssistantToolDenial };
const pass: Gate = { ok: true };
const refuse = (denial: AssistantToolDenial): Gate => ({ ok: false, denial });

/** The answer of a consent wait: the port's answer, or why none came. */
async function wait<T>(
  ask: (signal: AbortSignal) => Promise<T>,
  outer: AbortSignal | undefined,
): Promise<T | 'timeout' | 'cancelled' | 'failed'> {
  if (outer?.aborted) return 'cancelled';
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stopped = new Promise<'timeout' | 'cancelled'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ASSISTANT_CONSENT_TIMEOUT_MS);
    onAbort = () => resolve('cancelled');
    outer?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([ask(controller.signal).catch(() => 'failed' as const), stopped]);
  } finally {
    clearTimeout(timer);
    if (onAbort !== undefined) outer?.removeEventListener('abort', onAbort);
    controller.abort();
  }
}

/** The single remote txid floor: a 64-hex run never goes to a remote provider. */
function holdsTxid(value: AssistantJsonValue): boolean {
  return ASSISTANT_TXID_TEXT_PATTERN.test(canonicalAssistantJson(value));
}

/**
 * Creates the executor of one turn. Its gates, in order (`ASSISTANT_TOOL_GATES`):
 * 1. `parse`: the call is well formed, its arguments were readable, its id is new this turn.
 * 2. `catalog`: the name is catalogued; an auto-read runs only reads that contact no network.
 * 3. `tier`: the tool may run on this provider's tier.
 * 4. `advertised`: the tool was offered to the model in this turn.
 * 5. `arguments`: size bound, JSON schema in Kassiber's order, then the zod schema.
 * 6. `grant`: a write needs the "may propose changes" setting.
 * 7. `consent`: per the tool's consent class on this tier (P2: remote reads once per chat
 *    and area; writes and egress per call).
 * Then the tool runs, its result is projected for the tier and passes the floor.
 */
export function createAssistantToolExecutor(
  registry: AssistantToolRegistry,
  turn: AssistantToolTurn,
): AssistantToolExecutor {
  const seen = new Set<string>();
  const handles = turn.handles ?? createAssistantDigestHandles();
  const now = () => (turn.now ?? (() => new Date()))();
  const advertised = turn.advertised === undefined ? undefined : new Set(turn.advertised);

  const parseGate = (call: AssistantToolCall): Gate => {
    const shaped = assistantToolCallSchema.safeParse(call);
    const callId =
      typeof call?.callId === 'string' && call.callId.length > 0 && call.callId.length <= 128
        ? call.callId
        : 'call_invalid';
    if (!shaped.success)
      return refuse(assistantToolDenied({ callId }, ASSISTANT_UNKNOWN_TOOL, 'invalid_tool_call'));
    const name = registry.get(call.name)?.name ?? ASSISTANT_UNKNOWN_TOOL;
    if (call.argumentError !== undefined)
      return refuse(assistantToolDenied(call, name, call.argumentError));
    if (seen.has(call.callId))
      return refuse(assistantToolDenied(call, name, 'duplicate_tool_call_id'));
    return pass;
  };

  /** Kassiber's auto-reads never run a write or a tool that contacts a network service. */
  const classAllows = (tool: AssistantToolDefinition): boolean =>
    turn.surface !== 'auto-read' || (tool.kind === 'read' && !tool.egresses);

  /**
   * `call` carries the validated arguments the tool will receive; `planDigest` is the plan a
   * plan-bound apply names.
   */
  const consentGate = async (
    call: AssistantToolCall,
    tool: AssistantToolDefinition,
    args: Record<string, unknown>,
    planDigest: string | undefined,
  ): Promise<Gate> => {
    const deny = (reason: AssistantToolDenialReason) =>
      refuse(assistantToolDenied(call, tool.name, reason));
    const consentClass = assistantConsentClass(tool, turn.tier);
    if (consentClass === 'none') return pass;
    const port = turn.consent;
    if (port === undefined) return deny('consent_required');
    if (consentClass === 'chat-area') {
      const chat = turn.chat;
      if (chat === undefined || !isRemoteTier(turn.tier)) return deny('consent_required');
      const view = { ...chat, tier: turn.tier };
      if (assistantReadGrantAllows(port.readGrants(), view, tool)) return pass;
      const answer = await wait(
        (signal) => port.askReadGrant({ tool, chat, tier: turn.tier as 'tee' | 'cloud' }, signal),
        turn.signal,
      );
      if (answer === 'timeout') return deny('consent_timeout');
      if (answer === 'cancelled') return deny('cancelled');
      if (answer === 'failed') return deny('consent_required');
      if (typeof answer === 'string') return deny(ASSISTANT_CONSENT_DENIAL_REASONS[answer]);
      const grant = assistantReadGrantSchema.safeParse(answer);
      return grant.success && assistantReadGrantAllows([grant.data], view, tool)
        ? pass
        : deny('consent_required');
    }
    let line: string | undefined;
    try {
      line = tool.describeCall?.(args);
    } catch {
      line = undefined;
    }
    const request: AssistantCallConsentRequest = {
      call,
      tool,
      consentClass,
      ...(line === undefined ? {} : { line }),
      argumentsPreview: call.arguments,
      ...(planDigest === undefined ? {} : { planDigest }),
      requestedAt: now().toISOString(),
    };
    const answer = await wait((signal) => port.askCall(request, signal), turn.signal);
    if (answer === 'timeout') return deny('consent_timeout');
    if (answer === 'cancelled') return deny('cancelled');
    if (answer === 'failed') return deny('consent_required');
    const record = assistantConsentRecordSchema.safeParse(answer);
    if (!record.success) return deny('consent_required');
    if (record.data.decision !== 'allow-once' && record.data.callId === call.callId)
      return deny(ASSISTANT_CONSENT_DENIAL_REASONS[record.data.decision]);
    return assistantConsentAllows(record.data, call, tool) && record.data.planDigest === planDigest
      ? pass
      : deny('consent_required');
  };

  /**
   * What the model may see of a value, on every tier: digests as handles, the floor, then the
   * tier redactor. `undefined` when the value is not plain JSON or the redactor fails.
   */
  const forModel = (value: unknown): AssistantJsonValue | undefined => {
    try {
      let shown = assistantToolResultFloor(shortenDigests(value, handles));
      if (turn.redactor !== undefined) shown = turn.redactor.redact(shown, turn.tier).value;
      canonicalAssistantJson(shown);
      return shown;
    } catch {
      return undefined;
    }
  };

  /**
   * A refusal as the model may see it: its message, hint, remediation text and details pass
   * the same steps as a result. On a remote tier, a refusal whose text still holds a 64-hex
   * run keeps only its reason and a fixed message.
   */
  const present = (denial: AssistantToolDenial): AssistantToolDenial => {
    const text: AssistantJsonObject = {};
    if (denial.message !== undefined) text.message = denial.message;
    if (denial.hint !== undefined) text.hint = denial.hint;
    if (denial.remediation?.message !== undefined) text.remediation = denial.remediation.message;
    if (denial.details !== undefined) text.details = denial.details;
    if (Object.keys(text).length === 0) return denial;
    const shown = forModel(text);
    const usable =
      shown !== undefined &&
      shown !== null &&
      typeof shown === 'object' &&
      !Array.isArray(shown) &&
      !(isRemoteTier(turn.tier) && holdsTxid(shown));
    const out: AssistantToolDenial = { ...denial };
    delete out.message;
    delete out.hint;
    delete out.details;
    if (out.remediation !== undefined) {
      out.remediation = { ...out.remediation };
      delete out.remediation.message;
    }
    if (!usable) {
      if (denial.message !== undefined || denial.hint !== undefined || denial.details !== undefined)
        out.message = 'The tool refused the call; its text was withheld from this provider.';
      return out;
    }
    const plainText = (value: AssistantJsonValue | undefined, max: number) =>
      typeof value === 'string' ? refusalText(value, max) : undefined;
    const message = plainText(shown.message, 1_000);
    if (message !== undefined) out.message = message;
    const hint = plainText(shown.hint, MAX_FAILURE_HINT_CHARS);
    if (hint !== undefined) out.hint = hint;
    const remediation = plainText(shown.remediation, 1_000);
    if (remediation !== undefined && out.remediation !== undefined)
      out.remediation.message = remediation;
    const details = shown.details;
    if (
      details !== undefined &&
      details !== null &&
      typeof details === 'object' &&
      !Array.isArray(details)
    )
      out.details = details;
    return out;
  };

  const fromError = (
    call: AssistantToolCall,
    tool: AssistantToolDefinition,
    error: unknown,
  ): { denial: AssistantToolDenial; outcome: AssistantFailureOutcome } => {
    if (turn.signal?.aborted) {
      const denial = assistantToolDenied(call, tool.name, 'cancelled');
      return { denial, outcome: { kind: 'denied', result: denial } };
    }
    if (!(error instanceof AssistantToolError)) {
      const denial: AssistantToolDenial = {
        ...assistantToolDenied(call, tool.name, 'tool_error'),
        message: 'The tool failed unexpectedly.',
      };
      return { denial, outcome: { kind: 'error', code: 'tool_error', detailsShown: false } };
    }
    const code = assistantFailureCode(error.code);
    const denial: AssistantToolDenial = {
      ok: false,
      callId: call.callId,
      tool: tool.name,
      reason: code,
    };
    const message = refusalText(error.message, 1_000);
    if (message !== undefined) denial.message = message;
    const hint = refusalText(error.hint, MAX_FAILURE_HINT_CHARS);
    if (hint !== undefined) denial.hint = hint;
    const remediation =
      error.remediation ??
      (code === 'plan_stale'
        ? {
            action: 'replan',
            userOnly: false,
            message:
              'The workspace changed after the plan. Plan again, show the user the new effect, and apply only after a new consent.',
          }
        : undefined);
    if (remediation !== undefined) {
      const floored = { ...remediation };
      const text = refusalText(floored.message, 1_000);
      if (text === undefined) delete floored.message;
      else floored.message = text;
      const target = floored.tool === undefined ? undefined : registry.get(floored.tool);
      if (target === undefined) delete floored.tool;
      else floored.tool = assistantToolWireName(target.name);
      if (ASSISTANT_TOOL_CODE_PATTERN.test(floored.action)) denial.remediation = floored;
    }
    let details: AssistantJsonObject | undefined;
    try {
      const floored =
        error.details === undefined ? undefined : assistantToolResultFloor(error.details);
      details =
        floored !== undefined &&
        floored !== null &&
        typeof floored === 'object' &&
        !Array.isArray(floored)
          ? floored
          : undefined;
    } catch {
      details = undefined;
    }
    if (details !== undefined && ASSISTANT_TOOL_ERROR_DETAIL_CODES.includes(code)) {
      // Shown details are id-level, as the record keeps them: no labels or other free text.
      const idLevel = assistantIdLevelDetails(details, call.arguments);
      if (idLevel.details !== undefined) {
        if (canonicalAssistantJson(idLevel.details).length <= MAX_TOOL_ERROR_DETAILS_CHARS)
          denial.details = idLevel.details;
        else denial.detailsTruncated = true;
      } else if (idLevel.truncated) denial.detailsTruncated = true;
    }
    const shown = present(denial);
    const detailsShown = shown.details !== undefined;
    return {
      denial: shown,
      outcome: {
        kind: 'error',
        code,
        ...(shown.hint === undefined ? {} : { hint: shown.hint }),
        // A record keeps what was shown, or else the floored details (reduced by the store).
        ...(detailsShown ? { details: shown.details } : details === undefined ? {} : { details }),
        detailsShown,
      },
    };
  };

  const observe = (
    call: AssistantToolCall,
    tool: AssistantToolDefinition | undefined,
    outcome: AssistantFailureOutcome,
  ): string | undefined =>
    turn.failures?.record({
      ...(tool === undefined ? {} : { tool }),
      arguments: call?.arguments,
      surface: turn.surface,
      scope: turn.scope,
      outcome,
      time: now(),
    });

  /** Every refusal is presented here; presenting twice changes nothing. */
  const refused = (
    call: AssistantToolCall,
    tool: AssistantToolDefinition | undefined,
    denial: AssistantToolDenial,
    outcome?: AssistantFailureOutcome,
  ): AssistantToolDenial => {
    const shown = present(denial);
    const traceId = observe(call, tool, outcome ?? { kind: 'denied', result: shown });
    return traceId === undefined ? shown : { ...shown, traceId };
  };

  const finish = (
    call: AssistantToolCall,
    tool: AssistantToolDefinition,
    output: AssistantToolRunOutput,
  ): AssistantToolResult => {
    for (const plan of output.plans ?? []) handles.plan(plan);
    for (const digest of output.digests ?? []) handles.digest(digest);
    let data: AssistantJsonValue | undefined;
    try {
      data = forModel(tool.project(output.result, turn.tier));
    } catch {
      // A projection that throws is a result that cannot be read.
      data = undefined;
    }
    // A write that ran still reports that it ran; only its result is held back.
    const withheld = data === undefined || (isRemoteTier(turn.tier) && holdsTxid(data));
    if (withheld && tool.kind === 'read')
      return refused(call, tool, {
        ...assistantToolDenied(call, tool.name, 'tool_error'),
        message:
          data === undefined
            ? 'The tool result could not be read.'
            : 'The result was withheld from this provider.',
      });
    if (output.planFailure !== undefined) {
      const { code, details } = output.planFailure;
      const hint = refusalText(output.planFailure.hint, MAX_FAILURE_HINT_CHARS);
      observe(call, tool, {
        kind: 'plan',
        code: assistantFailureCode(code),
        ...(hint === undefined ? {} : { hint }),
        ...(details === undefined ? {} : { details }),
      });
    }
    const undo = tool.kind === 'write' && tool.reversible ? output.undo : undefined;
    return {
      ok: true,
      callId: call.callId,
      tool: tool.name,
      data: withheld || data === undefined ? null : data,
      ...(undo === undefined ? {} : { undo }),
    };
  };

  /** Maps the handles in a tool's `digestArguments` back to full digests. */
  const resolveDigestArguments = (
    tool: AssistantToolDefinition,
    args: Record<string, unknown>,
  ): { args: Record<string, unknown>; planDigest?: string } => {
    const keys = tool.digestArguments ?? [];
    if (keys.length === 0) return { args };
    const out = { ...args };
    const plans = new Set<string>();
    for (const key of keys) {
      const value = out[key];
      if (value === undefined) continue;
      const known = typeof value === 'string' ? handles.resolve(value) : undefined;
      if (known === undefined)
        throw pathError(`${tool.name}.${key}`, ' names no plan or digest shown in this chat.');
      out[key] = known.digest;
      if (known.plan) plans.add(known.digest);
    }
    if (plans.size > 1) throw pathError(tool.name, ' names more than one plan.');
    const [planDigest] = plans;
    return planDigest === undefined ? { args: out } : { args: out, planDigest };
  };

  return {
    async execute(call) {
      const parsed = parseGate(call);
      if (!parsed.ok)
        return refused(
          call,
          typeof call?.name === 'string' ? registry.get(call.name) : undefined,
          parsed.denial,
        );
      seen.add(call.callId);
      const tool = registry.get(call.name);
      if (tool === undefined || !classAllows(tool))
        return refused(
          call,
          tool,
          assistantToolDenied(call, tool?.name ?? ASSISTANT_UNKNOWN_TOOL, 'tool_not_allowed'),
        );
      if (!tool.tiers.includes(turn.tier))
        return refused(call, tool, assistantToolDenied(call, tool.name, 'tier_restricted'));
      const offered =
        advertised === undefined
          ? turn.surface === 'direct'
          : advertised.has(assistantToolWireName(tool.name));
      if (!offered)
        return refused(call, tool, assistantToolDenied(call, tool.name, 'tool_not_advertised'));
      let args: Record<string, unknown>;
      let effective: AssistantToolCall;
      let planDigest: string | undefined;
      try {
        args = validateAssistantToolArguments(tool, call.arguments);
        const resolved = resolveDigestArguments(tool, args);
        args = resolved.args;
        planDigest = resolved.planDigest;
        canonicalAssistantJson(args);
        effective = {
          callId: call.callId,
          name: call.name,
          arguments: args as AssistantJsonObject,
        };
      } catch (error) {
        const denial: AssistantToolDenial = {
          ...assistantToolDenied(call, tool.name, 'validation'),
          ...(error instanceof AssistantToolArgumentError
            ? { message: refusalText(error.message, 1_000) ?? 'Tool arguments are invalid.' }
            : { message: 'Tool arguments are invalid.' }),
        };
        const details = error instanceof AssistantToolArgumentError ? error.details : undefined;
        return refused(call, tool, denial, {
          kind: 'error',
          code: 'validation',
          ...(details === undefined ? {} : { details }),
          detailsShown: false,
        });
      }
      if (tool.kind === 'write' && !turn.mayProposeChanges)
        return refused(call, tool, assistantToolDenied(call, tool.name, 'read_only'));
      if (turn.signal?.aborted)
        return refused(call, tool, assistantToolDenied(call, tool.name, 'cancelled'));
      const consent = await consentGate(effective, tool, args, planDigest);
      if (!consent.ok) return refused(call, tool, consent.denial);
      if (turn.signal?.aborted)
        return refused(call, tool, assistantToolDenied(call, tool.name, 'cancelled'));
      let output: AssistantToolRunOutput;
      try {
        output = await registry.run(tool, args, {
          callId: call.callId,
          tier: turn.tier,
          surface: turn.surface,
          ...(turn.signal === undefined ? {} : { signal: turn.signal }),
        });
      } catch (error) {
        const { denial, outcome } = fromError(call, tool, error);
        return refused(call, tool, denial, outcome);
      }
      return finish(call, tool, output);
    },
  };
}
