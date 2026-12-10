/**
 * Contracts of the assistant's tools: the catalogue entry, a call and its result, consent, a
 * plan bound to the workspace state, the record of a chat turn with its privacy receipt, and
 * the failure record. Ported from Kassiber (`crates/ai`, see `../VENDOR.md`); this file holds
 * types, schemas, bounds and the pure helpers every later tool file shares. It runs nothing,
 * sends nothing and imports nothing from Workspace, so the workspace document can store chat
 * turns without an import cycle.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { z } from 'zod';
import type { AssistantReceipt } from '../audit';
import { isSecretKeyName } from '../redaction';
import {
  ASSISTANT_ATTESTATION_STEPS,
  ASSISTANT_DATA_CATEGORIES,
  ASSISTANT_NOTICES,
  ASSISTANT_TIERS,
  isRemoteTier,
  type AssistantDataCategory,
  type AssistantTier,
} from '../vocabulary';

// ---------------------------------------------------------------------------------------------
// Bounds (Kassiber's values unless noted)
// ---------------------------------------------------------------------------------------------

/** Largest argument document accepted, in characters of its compact JSON (`validate.rs`). */
export const MAX_TOOL_ARGUMENT_CHARS = 65_536;
/** Deepest schema nesting the argument validator descends (`validate.rs`). */
export const MAX_TOOL_SCHEMA_DEPTH = 16;
/** How long a call waits for the user's consent before it is refused (`consent.rs`). */
export const ASSISTANT_CONSENT_TIMEOUT_MS = 300_000;
/** Tool areas one `load_tools` call may add (`catalog.json`). */
export const MAX_LOAD_TOOL_AREAS = 4;
/** Default and largest number of tool rounds in one turn (`chat/args.rs`). */
export const DEFAULT_TOOL_LOOP_ROUNDS = 8;
export const MAX_TOOL_LOOP_ROUNDS = 32;
/** Bound on the details a refused call shows the model, as compact JSON (`executor.rs`). */
export const MAX_TOOL_ERROR_DETAILS_CHARS = 12_000;
/** Title of a saved chat (`catalog.json`). */
export const MAX_CHAT_TITLE_LENGTH = 80;
/** Failure store and record bounds (`failures.rs`). */
export const MAX_FAILURE_RECORDS = 256;
export const MAX_FAILURE_ARGUMENT_KEYS = 48;
export const MAX_FAILURE_DETAILS_CHARS = 4_000;
export const MAX_FAILURE_HINT_CHARS = 500;
export const MAX_ARGUMENT_KEY_DEPTH = 3;
export const MAX_ARGUMENT_KEY_NODES = 4_096;
/** Not in Kassiber: bounds of the text a chat turn keeps. */
export const MAX_CHAT_QUESTION_LENGTH = 8_000;
export const MAX_CHAT_ANSWER_LENGTH = 100_000;
/** Not in Kassiber: bounds of a tool definition's own text. */
export const MAX_TOOL_DESCRIPTION_LENGTH = 2_000;
export const MAX_TOOL_SUMMARY_LENGTH = 200;
/** Not in Kassiber: depth bound of the canonical JSON encoder. */
export const MAX_CANONICAL_JSON_DEPTH = 64;

// ---------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------

/**
 * Tool areas: each turn offers the core area plus the areas the question needs, and
 * `load_tools` adds more. The rows of the Map Your Sats catalogue.
 */
export const ASSISTANT_TOOL_AREAS = [
  'core',
  'transactions',
  'wallets',
  'provenance',
  'links',
  'accounts',
  'trades',
  'imports',
  'analysis',
  'liquid-lightning',
] as const;
export type AssistantToolArea = (typeof ASSISTANT_TOOL_AREAS)[number];

/** Kassiber's `kind_class`: does the tool change the workspace? */
export const ASSISTANT_TOOL_KINDS = ['read', 'write'] as const;
export type AssistantToolKind = (typeof ASSISTANT_TOOL_KINDS)[number];

/** Who ran a call. Kassiber's MCP surface has no counterpart in the browser. */
export const ASSISTANT_TOOL_SURFACES = [
  /** A call the model made in a chat turn. */
  'chat',
  /** A read the router planned itself before the model answered. */
  'auto-read',
  /** A direct caller, such as a test. */
  'direct',
] as const;
export type AssistantToolSurface = (typeof ASSISTANT_TOOL_SURFACES)[number];

/**
 * The executor's gates, in the order they run (Kassiber's `executor.rs` and `mutate.rs`). A
 * call that fails a gate is refused with that gate's reason and never reaches the next one.
 * Consent comes after the argument check, so the user is never asked about a call that would
 * fail validation.
 * - `parse`: the provider's call carried a usable name and argument object.
 * - `catalog`: the name is a catalogued tool.
 * - `tier`: the tool may run for the current provider's tier (Kassiber's on-device gate).
 * - `advertised`: the tool was offered to the model in this turn.
 * - `arguments`: the arguments pass the tool's schema and size bound.
 * - `grant`: a write needs the "may propose changes" setting.
 * - `consent`: a write or egress was allowed by the user for exactly this call.
 */
export const ASSISTANT_TOOL_GATES = [
  'parse',
  'catalog',
  'tier',
  'advertised',
  'arguments',
  'grant',
  'consent',
] as const;
export type AssistantToolGate = (typeof ASSISTANT_TOOL_GATES)[number];

/**
 * Reasons a call is refused before or instead of running. A tool's own errors use their own
 * codes in the same format (`ASSISTANT_TOOL_CODE_PATTERN`).
 */
export const ASSISTANT_TOOL_DENIAL_REASONS = [
  'invalid_tool_call',
  'invalid_arguments',
  'duplicate_tool_call_id',
  'tool_not_allowed',
  'tier_restricted',
  'tool_not_advertised',
  'validation',
  'read_only',
  'consent_required',
  'user_denied',
  'consent_timeout',
  'cancelled',
  'plan_stale',
  'tool_error',
] as const;
export type AssistantToolDenialReason = (typeof ASSISTANT_TOOL_DENIAL_REASONS)[number];

/** Which reason each gate refuses with. */
export const ASSISTANT_GATE_DENIAL_REASONS: Readonly<
  Record<AssistantToolGate, readonly AssistantToolDenialReason[]>
> = {
  parse: ['invalid_tool_call', 'invalid_arguments', 'duplicate_tool_call_id'],
  catalog: ['tool_not_allowed'],
  tier: ['tier_restricted'],
  advertised: ['tool_not_advertised'],
  arguments: ['validation'],
  grant: ['read_only'],
  consent: ['consent_required', 'user_denied', 'consent_timeout', 'cancelled'],
};

/** Error and denial codes: lower snake case. */
export const ASSISTANT_TOOL_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/** Catalogue names: dotted lower snake case segments, such as `transactions.set_label`. */
export const ASSISTANT_TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/;
/** Function names the provider accepts (OpenAI's rule). */
export const ASSISTANT_TOOL_WIRE_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

/** Kassiber's `provider_name`: the name the model sees, with dots made underscores. */
export const assistantToolWireName = (name: string): string => name.replaceAll('.', '_');

// ---------------------------------------------------------------------------------------------
// JSON values, canonical encoding and digests
// ---------------------------------------------------------------------------------------------

export type AssistantJsonValue =
  string | number | boolean | null | AssistantJsonValue[] | { [key: string]: AssistantJsonValue };

export type AssistantJsonObject = { [key: string]: AssistantJsonValue };

export const assistantJsonValueSchema = z.json() as z.ZodType<AssistantJsonValue>;
const jsonObjectSchema = z.record(z.string(), assistantJsonValueSchema);

/**
 * The canonical JSON of a value: object keys sorted, no whitespace, `undefined` object members
 * left out as `JSON.stringify` does (Kassiber: `json.dumps(sort_keys=True, separators=(",",
 * ":"))`). Throws on anything that is not plain JSON: non-finite numbers, `undefined` in
 * arrays, bigints, functions, class instances and nesting deeper than
 * `MAX_CANONICAL_JSON_DEPTH`.
 */
export function canonicalAssistantJson(value: unknown): string {
  return encode(value, 0);
}

function encode(value: unknown, depth: number): string {
  if (depth > MAX_CANONICAL_JSON_DEPTH) throw new TypeError('Value is nested too deeply.');
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'string':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError('Value holds a non-finite number.');
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) {
        return `[${value
          .map((item) => {
            if (item === undefined) throw new TypeError('Array holds an undefined item.');
            return encode(item, depth + 1);
          })
          .join(',')}]`;
      }
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null)
        throw new TypeError('Value holds a non-plain object.');
      const record = value as Record<string, unknown>;
      const members = Object.keys(record)
        .sort()
        .filter((key) => record[key] !== undefined)
        .map((key) => `${JSON.stringify(key)}:${encode(record[key], depth + 1)}`);
      return `{${members.join(',')}}`;
    }
    default:
      throw new TypeError('Value is not JSON.');
  }
}

/** SHA-256 of the canonical JSON, as 64 lower-case hex digits. */
export function assistantDigest(value: unknown): string {
  return bytesToHex(sha256(utf8ToBytes(canonicalAssistantJson(value))));
}

export const ASSISTANT_DIGEST_PATTERN = /^[0-9a-f]{64}$/;

// ---------------------------------------------------------------------------------------------
// Plain text
// ---------------------------------------------------------------------------------------------

/**
 * Whether text has no control characters (other than tab and newline) and no bidirectional
 * formatting characters. Same rule as `isPlainAssistantText` in `../suggestions.ts`, repeated
 * here because that file imports Workspace modules and this one must not.
 */
export function isPlainToolText(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      (code < 0x20 && code !== 0x09 && code !== 0x0a) ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0x200e ||
      code === 0x200f ||
      code === 0x061c
    )
      return false;
  }
  return true;
}

const plain = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine(isPlainToolText, 'Contains characters that cannot be shown as plain text.');
const code = z.string().regex(ASSISTANT_TOOL_CODE_PATTERN);
const toolName = z.string().regex(ASSISTANT_TOOL_NAME_PATTERN).max(64);
const isoTime = z.iso.datetime({ offset: true });
const digest = z.string().regex(ASSISTANT_DIGEST_PATTERN);
const recordId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

// ---------------------------------------------------------------------------------------------
// Tool definition and catalogue
// ---------------------------------------------------------------------------------------------

/**
 * One catalogue entry (Kassiber's `ToolEntry`), with the area and per-tier projection added.
 * `A` is the argument object after validation, `R` the tool's raw result.
 *
 * The projection is the only way a result reaches the model, on every tier: it keeps fields by
 * name, so a field added to `R` later stays out until a projection lists it. For `tee` and
 * `cloud` it applies the tier table (placeholders instead of txids and addresses, rounding,
 * no free text where the tier forbids it). The executor still passes its output through the
 * secret floor.
 */
export interface AssistantToolDefinition<
  A extends Record<string, unknown> = Record<string, unknown>,
  R = unknown,
> {
  /** Catalogue name, such as `transactions.set_label`. */
  readonly name: string;
  readonly area: AssistantToolArea;
  /** What the model reads; plain text. */
  readonly description: string;
  /** A strict object schema: unknown arguments are refused, never dropped. */
  readonly parameters: z.ZodType<A>;
  readonly kind: AssistantToolKind;
  /** Whether the tool itself contacts a network service (not the provider). */
  readonly egresses: boolean;
  /** Whether the change is one step the user can undo. Writes only. */
  readonly reversible: boolean;
  /**
   * A consent that must never be remembered, even if a later setting allows "for this chat"
   * (Kassiber's `ONCE_ONLY_CONSENT`): each plan-bound apply is its own decision.
   */
  readonly onceOnly: boolean;
  /** Tiers whose providers may be offered this tool. */
  readonly tiers: readonly AssistantTier[];
  /** Fixed line for the consent card and tool card, such as "Set a transaction label". */
  readonly summary: string;
  /** A line for one call, computed by the program from its arguments, never by the model. */
  describeCall?(args: A): string;
  /**
   * Top-level string arguments that name a plan or a digest. The model never sees a 64-hex
   * digest: it sends the short handle it was shown (`P1`, or 16 hex digits), and the executor
   * maps it back to the full digest after validation, so the tool receives the digest.
   */
  readonly digestArguments?: readonly string[];
  /** What the model sees of a result on this tier. */
  project(result: R, tier: AssistantTier): AssistantJsonValue;
}

export class AssistantToolContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssistantToolContractError';
  }
}

/** Kassiber's `requires_consent`: the tool writes or contacts a network service. */
export const assistantToolRequiresConsent = (tool: AssistantToolDefinition): boolean =>
  tool.kind === 'write' || tool.egresses;

/** The JSON schema the provider receives for the arguments; `$schema` is left out. */
export function assistantToolParametersSchema(
  tool: Pick<AssistantToolDefinition, 'parameters'>,
): AssistantJsonObject {
  const { $schema: _schema, ...schema } = z.toJSONSchema(tool.parameters, {
    io: 'input',
  }) as Record<string, AssistantJsonValue>;
  return schema;
}

/** A tool as Chat Completions offers it (Kassiber's `to_responses_tool`, other format). */
export interface AssistantToolFunction {
  type: 'function';
  function: { name: string; description: string; parameters: AssistantJsonObject };
}

export function assistantToolFunction(tool: AssistantToolDefinition): AssistantToolFunction {
  return {
    type: 'function',
    function: {
      name: assistantToolWireName(tool.name),
      description: tool.description,
      parameters: assistantToolParametersSchema(tool),
    },
  };
}

/**
 * Checks a definition's invariants and returns it frozen. Throws `AssistantToolContractError`
 * for a catalogue mistake; this runs when the catalogue is built, never on model input.
 */
export function defineAssistantTool<A extends Record<string, unknown>, R>(
  tool: AssistantToolDefinition<A, R>,
): AssistantToolDefinition<A, R> {
  const fail = (message: string): never => {
    throw new AssistantToolContractError(`${tool.name}: ${message}`);
  };
  if (!ASSISTANT_TOOL_NAME_PATTERN.test(tool.name)) fail('name is not a catalogue name');
  if (!ASSISTANT_TOOL_WIRE_NAME_PATTERN.test(assistantToolWireName(tool.name)))
    fail('wire name is too long');
  if (!ASSISTANT_TOOL_AREAS.includes(tool.area)) fail('unknown area');
  if (!ASSISTANT_TOOL_KINDS.includes(tool.kind)) fail('unknown kind');
  if (!plain(MAX_TOOL_DESCRIPTION_LENGTH).safeParse(tool.description).success)
    fail('description is empty, too long or not plain text');
  if (!plain(MAX_TOOL_SUMMARY_LENGTH).safeParse(tool.summary).success)
    fail('summary is empty, too long or not plain text');
  if (tool.reversible && tool.kind !== 'write') fail('only a write can be reversible');
  if (tool.onceOnly && !assistantToolRequiresConsent(tool))
    fail('once-only consent needs a write or an egress');
  if (
    tool.tiers.length === 0 ||
    new Set(tool.tiers).size !== tool.tiers.length ||
    tool.tiers.some((tier) => !ASSISTANT_TIERS.includes(tier))
  )
    fail('tiers must be a non-empty set of known tiers');
  let parameters: AssistantJsonObject | undefined;
  try {
    parameters = assistantToolParametersSchema(tool);
  } catch {
    fail('parameters cannot be expressed as JSON schema');
  }
  if (parameters?.type !== 'object' || parameters.additionalProperties !== false)
    fail('parameters must be a strict object schema');
  const properties = parameters?.properties;
  if (
    tool.digestArguments?.some(
      (key) =>
        properties === null ||
        typeof properties !== 'object' ||
        Array.isArray(properties) ||
        !Object.hasOwn(properties, key),
    )
  )
    fail('digest arguments must be parameters');
  return Object.freeze({
    ...tool,
    tiers: Object.freeze([...tool.tiers]),
    ...(tool.digestArguments === undefined
      ? {}
      : { digestArguments: Object.freeze([...tool.digestArguments]) }),
  });
}

/** Kassiber's `TOOL_CATALOG` with `TOOL_BY_NAME`: ordered, and found by name or wire name. */
export interface AssistantToolCatalog {
  readonly tools: readonly AssistantToolDefinition[];
  get(name: string): AssistantToolDefinition | undefined;
}

/** Builds a catalogue. Throws when two tools share a name or a wire name. */
export function createAssistantToolCatalog(
  tools: readonly AssistantToolDefinition[],
): AssistantToolCatalog {
  const byName = new Map<string, AssistantToolDefinition>();
  for (const tool of tools) {
    for (const name of new Set([tool.name, assistantToolWireName(tool.name)])) {
      if (byName.has(name))
        throw new AssistantToolContractError(`${tool.name}: name ${name} is taken`);
      byName.set(name, tool);
    }
  }
  const ordered = Object.freeze([...tools]);
  return { tools: ordered, get: (name) => byName.get(name) };
}

// ---------------------------------------------------------------------------------------------
// Calls and results
// ---------------------------------------------------------------------------------------------

/** Why a provider's call could not be read (Kassiber's `argument_error`). */
export const ASSISTANT_TOOL_CALL_ERRORS = ['invalid_tool_call', 'invalid_arguments'] as const;
export type AssistantToolCallError = (typeof ASSISTANT_TOOL_CALL_ERRORS)[number];

/**
 * One call (Kassiber's `ParsedCall`). `name` and `arguments` come from the model and are
 * untrusted until the executor's gates pass. A call the provider gave no id gets `call_<index>`.
 */
export interface AssistantToolCall {
  callId: string;
  name: string;
  arguments: AssistantJsonObject;
  argumentError?: AssistantToolCallError;
}

export const assistantToolCallSchema: z.ZodType<AssistantToolCall> = z.strictObject({
  callId: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[\x21-\x7e]+$/),
  name: z.string().max(128),
  arguments: jsonObjectSchema,
  argumentError: z.enum(ASSISTANT_TOOL_CALL_ERRORS).optional(),
});

/**
 * The call that takes a change back (Kassiber's undo hint, adapted): every write is one step
 * on the session's undo stack, and the hint names that step for `core.undo_last_change`.
 */
export interface AssistantUndoHint {
  tool: string;
  arguments: AssistantJsonObject;
  /** The undo step the write created. */
  step: string;
}

/** What the model or the user can do about a refusal (Kassiber's `remediation`). */
export interface AssistantRemediation {
  /** Such as `replan`, `reread`, `ask_user`. */
  action: string;
  /** Wire name of the tool to call next, if any. */
  tool?: string;
  /** Only the user can do it, in the app; the model must not try. */
  userOnly: boolean;
  message?: string;
}

/** A call that ran. `data` is the projection for the turn's tier, never the raw result. */
export interface AssistantToolSuccess {
  ok: true;
  callId: string;
  /** Catalogue name. */
  tool: string;
  data: AssistantJsonValue;
  undo?: AssistantUndoHint;
}

/**
 * A call that was refused or failed (Kassiber's `_tool_result_denied` and
 * `_tool_result_from_app_error`). Details are id-level only and shown for allowlisted codes.
 */
export interface AssistantToolDenial {
  ok: false;
  callId: string;
  /** Catalogue name, or `ASSISTANT_UNKNOWN_TOOL`. */
  tool: string;
  /** An `AssistantToolDenialReason` or a tool's own error code. */
  reason: string;
  message?: string;
  hint?: string;
  remediation?: AssistantRemediation;
  details?: AssistantJsonObject;
  detailsTruncated?: true;
  /** The failure record's trace id, so the user and support can find it. */
  traceId?: string;
}

export type AssistantToolResult = AssistantToolSuccess | AssistantToolDenial;

/** The name a record uses for a tool the catalogue does not have. */
export const ASSISTANT_UNKNOWN_TOOL = '[unknown]';

export const ASSISTANT_TRACE_ID_PATTERN = /^tr-[0-9a-f]{16}$/;

const remediationSchema: z.ZodType<AssistantRemediation> = z.strictObject({
  action: code,
  tool: z.string().regex(ASSISTANT_TOOL_WIRE_NAME_PATTERN).optional(),
  userOnly: z.boolean(),
  message: plain(1_000).optional(),
});

const undoSchema: z.ZodType<AssistantUndoHint> = z.strictObject({
  tool: toolName,
  arguments: jsonObjectSchema,
  step: recordId,
});

const resultTool = z.union([toolName, z.literal(ASSISTANT_UNKNOWN_TOOL)]);

export const assistantToolResultSchema: z.ZodType<AssistantToolResult> = z.discriminatedUnion(
  'ok',
  [
    z.strictObject({
      ok: z.literal(true),
      callId: z.string().min(1).max(128),
      tool: toolName,
      data: assistantJsonValueSchema,
      undo: undoSchema.optional(),
    }),
    z.strictObject({
      ok: z.literal(false),
      callId: z.string().min(1).max(128),
      tool: resultTool,
      reason: code,
      message: plain(1_000).optional(),
      hint: plain(MAX_FAILURE_HINT_CHARS).optional(),
      remediation: remediationSchema.optional(),
      details: jsonObjectSchema
        .refine(
          (details) => canonicalAssistantJson(details).length <= MAX_TOOL_ERROR_DETAILS_CHARS,
          'Details are too large.',
        )
        .optional(),
      detailsTruncated: z.literal(true).optional(),
      traceId: z.string().regex(ASSISTANT_TRACE_ID_PATTERN).optional(),
    }),
  ],
);

/** A refusal with only its reason, as the gates return it. */
export const assistantToolDenied = (
  call: Pick<AssistantToolCall, 'callId'>,
  tool: string,
  reason: AssistantToolDenialReason,
): AssistantToolDenial => ({ ok: false, callId: call.callId, tool, reason });

// ---------------------------------------------------------------------------------------------
// Consent
// ---------------------------------------------------------------------------------------------

/**
 * How a call is consented (Timo's decision P2, 10 Dec 2026). Kassiber's `auto` and
 * `full_access` modes and its "allow for this chat" for writes are not ported.
 * - `none`: a read on the local tier; nothing leaves the machine.
 * - `chat-area`: a read on `tee` or `cloud`. Its result goes to the provider, so the user
 *   allows reads once per chat, provider and area (`AssistantReadGrant`), and the chat's
 *   running receipt (`AssistantChatRunningReceipt`) shows what was sent under the grant.
 * - `per-call`: a write, or a tool that itself contacts a network service; asked every call.
 * - `once-only`: a per-call consent that no grant or later setting may ever remember.
 */
export const ASSISTANT_CONSENT_CLASSES = ['none', 'chat-area', 'per-call', 'once-only'] as const;
export type AssistantConsentClass = (typeof ASSISTANT_CONSENT_CLASSES)[number];

/** The class of a call to this tool on this tier. */
export function assistantConsentClass(
  tool: AssistantToolDefinition,
  tier: AssistantTier,
): AssistantConsentClass {
  if (assistantToolRequiresConsent(tool)) return tool.onceOnly ? 'once-only' : 'per-call';
  return isRemoteTier(tier) ? 'chat-area' : 'none';
}

/** What the user decided, or why no decision came. */
export const ASSISTANT_CONSENT_DECISIONS = ['allow-once', 'deny', 'timeout', 'cancelled'] as const;
export type AssistantConsentDecision = (typeof ASSISTANT_CONSENT_DECISIONS)[number];

/** The refusal each negative decision produces. */
export const ASSISTANT_CONSENT_DENIAL_REASONS: Readonly<
  Record<Exclude<AssistantConsentDecision, 'allow-once'>, AssistantToolDenialReason>
> = { deny: 'user_denied', timeout: 'consent_timeout', cancelled: 'cancelled' };

/** The classes a single call's consent record can have. */
export type AssistantCallConsentClass = Extract<AssistantConsentClass, 'per-call' | 'once-only'>;

/**
 * The audited record of one per-call consent decision. It binds the decision to the call id, the tool
 * and the digest of the exact arguments shown, and for a plan-bound apply to the plan digest,
 * so nothing but the call the user saw can run on it.
 */
export interface AssistantConsentRecord {
  callId: string;
  tool: string;
  consentClass: AssistantCallConsentClass;
  decision: AssistantConsentDecision;
  /** When the consent card was shown. */
  requestedAt: string;
  decidedAt: string;
  argumentsDigest: string;
  planDigest?: string;
}

export const assistantConsentRecordSchema: z.ZodType<AssistantConsentRecord> = z.strictObject({
  callId: z.string().min(1).max(128),
  tool: toolName,
  consentClass: z.enum(['per-call', 'once-only']),
  decision: z.enum(ASSISTANT_CONSENT_DECISIONS),
  requestedAt: isoTime,
  decidedAt: isoTime,
  argumentsDigest: digest,
  planDigest: digest.optional(),
});

/** Whether this consent allows this exact call to run (Kassiber's `consented`, hardened). */
export function assistantConsentAllows(
  record: AssistantConsentRecord,
  call: Pick<AssistantToolCall, 'callId' | 'name' | 'arguments'>,
  tool: AssistantToolDefinition,
): boolean {
  return (
    record.decision === 'allow-once' &&
    record.callId === call.callId &&
    record.tool === tool.name &&
    assistantToolRequiresConsent(tool) &&
    record.consentClass === (tool.onceOnly ? 'once-only' : 'per-call') &&
    record.argumentsDigest === assistantDigest(call.arguments)
  );
}

/**
 * The user's allowance for reads of one area in one chat on a remote tier (`chat-area`). It is
 * bound to the chat, the provider and its tier: a new chat, another provider or a changed tier
 * asks again. It never covers a write or an egress. Withdrawing it ends it for the chat.
 */
export interface AssistantReadGrant {
  chatId: string;
  providerId: string;
  tier: Exclude<AssistantTier, 'local'>;
  area: AssistantToolArea;
  grantedAt: string;
}

export const assistantReadGrantSchema: z.ZodType<AssistantReadGrant> = z.strictObject({
  chatId: recordId,
  providerId: z.string().min(1).max(64),
  tier: z.enum(['tee', 'cloud']),
  area: z.enum(ASSISTANT_TOOL_AREAS),
  grantedAt: isoTime,
});

/** Whether a grant of this chat lets this call run without asking. */
export function assistantReadGrantAllows(
  grants: readonly AssistantReadGrant[],
  chat: { chatId: string; providerId: string; tier: AssistantTier },
  tool: AssistantToolDefinition,
): boolean {
  return (
    assistantConsentClass(tool, chat.tier) === 'chat-area' &&
    grants.some(
      (grant) =>
        grant.chatId === chat.chatId &&
        grant.providerId === chat.providerId &&
        grant.tier === chat.tier &&
        grant.area === tool.area,
    )
  );
}

/**
 * What one chat has sent so far under its grants, shown beside the chat while grants are
 * active and updated after every turn: the areas allowed, turns, requests, bytes, data
 * categories and tools run.
 */
export interface AssistantChatRunningReceipt {
  chatId: string;
  grants: AssistantReadGrant[];
  turns: number;
  requests: number;
  bytesSent: number;
  categories: AssistantDataCategory[];
  toolsRun: string[];
}

export const emptyAssistantChatRunningReceipt = (chatId: string): AssistantChatRunningReceipt => ({
  chatId,
  grants: [],
  turns: 0,
  requests: 0,
  bytesSent: 0,
  categories: [],
  toolsRun: [],
});

/** Adds a grant, replacing an earlier one for the same provider, tier and area. */
export function addAssistantReadGrant(
  running: AssistantChatRunningReceipt,
  grant: AssistantReadGrant,
): AssistantChatRunningReceipt {
  if (grant.chatId !== running.chatId)
    throw new AssistantToolContractError('A grant belongs to its own chat.');
  const others = running.grants.filter(
    (kept) =>
      kept.providerId !== grant.providerId || kept.tier !== grant.tier || kept.area !== grant.area,
  );
  return { ...running, grants: [...others, grant] };
}

/** Adds one finished turn's receipt. */
export function addAssistantTurnToRunningReceipt(
  running: AssistantChatRunningReceipt,
  receipt: AssistantToolReceipt,
): AssistantChatRunningReceipt {
  const categories = new Set([...running.categories, ...receipt.categories]);
  return {
    ...running,
    turns: running.turns + 1,
    requests: running.requests + receipt.requests,
    bytesSent: running.bytesSent + receipt.bytesSent,
    categories: ASSISTANT_DATA_CATEGORIES.filter((category) => categories.has(category)),
    toolsRun: [...new Set([...running.toolsRun, ...receipt.toolsRun])].slice(
      0,
      MAX_RECEIPT_TOOL_ENTRIES,
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// Plans bound to the workspace state
// ---------------------------------------------------------------------------------------------

/**
 * The workspace state a plan was computed against (Kassiber binds `input_version` and the
 * file's SHA-256). Stays on this device: the model sees a plan's id and the short handle of its
 * digest (`digestArguments`), never this.
 */
export interface AssistantPlanBinding {
  workspaceId: string;
  /** The session revision of the open workspace; every edit raises it. */
  revision: number;
  /** SHA-256 of the file or draft the plan reads, when it reads one. */
  sourceSha256?: string;
}

/**
 * What a write will do, computed by the program before consent (Kassiber's plan, then
 * apply). `body` is what the plan card shows. `digest` covers tool, body and binding.
 */
export interface AssistantPlan {
  id: string;
  /** The apply tool this plan is for. */
  tool: string;
  createdAt: string;
  body: AssistantJsonValue;
  binding: AssistantPlanBinding;
  digest: string;
}

const bindingSchema: z.ZodType<AssistantPlanBinding> = z.strictObject({
  workspaceId: z.string().min(1).max(128),
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  sourceSha256: digest.optional(),
});

export const assistantPlanSchema: z.ZodType<AssistantPlan> = z
  .strictObject({
    id: recordId,
    tool: toolName,
    createdAt: isoTime,
    body: assistantJsonValueSchema,
    binding: bindingSchema,
    digest,
  })
  .refine((plan) => plan.digest === assistantPlanDigest(plan), {
    path: ['digest'],
    message: 'The digest does not match the plan.',
  });

/** Digest of a plan: tool, body and binding in canonical JSON. */
export function assistantPlanDigest(plan: Pick<AssistantPlan, 'tool' | 'body' | 'binding'>) {
  return assistantDigest({ tool: plan.tool, body: plan.body, binding: plan.binding });
}

export function createAssistantPlan(plan: Omit<AssistantPlan, 'digest'>): AssistantPlan {
  return { ...plan, digest: assistantPlanDigest(plan) };
}

/** Why a plan may no longer be applied; each maps to the `plan_stale` refusal. */
export const ASSISTANT_PLAN_STALE_REASONS = [
  'plan-altered',
  'tool-changed',
  'workspace-changed',
  'revision-changed',
  'source-changed',
  'effect-changed',
] as const;
export type AssistantPlanStaleReason = (typeof ASSISTANT_PLAN_STALE_REASONS)[number];

/**
 * Kassiber's apply check: an apply recomputes the plan from the current workspace and refuses
 * unless it still describes the workspace exactly. Returns `null` when the plan holds.
 * `current` is the plan as the apply tool computes it now.
 */
export function assistantPlanStaleness(
  plan: AssistantPlan,
  current: Pick<AssistantPlan, 'tool' | 'body' | 'binding'>,
): AssistantPlanStaleReason | null {
  if (plan.digest !== assistantPlanDigest(plan)) return 'plan-altered';
  if (plan.tool !== current.tool) return 'tool-changed';
  if (plan.binding.workspaceId !== current.binding.workspaceId) return 'workspace-changed';
  if (plan.binding.revision !== current.binding.revision) return 'revision-changed';
  if (plan.binding.sourceSha256 !== current.binding.sourceSha256) return 'source-changed';
  if (plan.digest !== assistantPlanDigest(current)) return 'effect-changed';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Privacy receipt and chat turn
// ---------------------------------------------------------------------------------------------

/** Tool use within one turn, accumulated as calls finish (Kassiber's runtime state). */
export interface AssistantToolUsage {
  /** Wire names offered to the model in the last round. */
  offered: readonly string[];
  /** Every attempt, repeats included. */
  attempted: readonly string[];
  /** Calls that ran, repeats included. */
  run: readonly string[];
  denied: readonly AssistantToolDenialEntry[];
}

export interface AssistantToolDenialEntry {
  tool: string;
  reason: string;
}

export const emptyAssistantToolUsage = (offered: readonly string[] = []): AssistantToolUsage => ({
  offered,
  attempted: [],
  run: [],
  denied: [],
});

/** Kassiber's `_record_ai_tool_usage`: counts an attempt, then a run or a denial. */
export function recordAssistantToolUsage(
  usage: AssistantToolUsage,
  result: AssistantToolResult,
): AssistantToolUsage {
  const attempted = [...usage.attempted, result.tool];
  if (result.ok) return { ...usage, attempted, run: [...usage.run, result.tool] };
  return {
    ...usage,
    attempted,
    denied: [...usage.denied, { tool: result.tool, reason: result.reason || 'tool_error' }],
  };
}

/**
 * A0's receipt extended with tool use (Kassiber's `privacy_receipt`). `bytesSent` and
 * `requests` count every request of the turn, all rounds included.
 */
export interface AssistantToolReceipt extends AssistantReceipt {
  /** The open workbench the request described, if any. */
  screen?: string;
  toolsOffered: number;
  toolsAttempted: number;
  /** Tools that ran, each once, in first-run order. */
  toolsRun: string[];
  toolsDenied: AssistantToolDenialEntry[];
  /** Requests sent to the provider in this turn. */
  requests: number;
  /** Whether the turn is kept in a saved chat. */
  saved: boolean;
}

export const MAX_RECEIPT_TOOL_ENTRIES = 256;

export function assistantToolReceipt(
  base: AssistantReceipt,
  usage: AssistantToolUsage,
  turn: { requests: number; saved: boolean; screen?: string },
): AssistantToolReceipt {
  return {
    ...base,
    ...(turn.screen === undefined ? {} : { screen: turn.screen }),
    toolsOffered: usage.offered.length,
    toolsAttempted: usage.attempted.length,
    toolsRun: [...new Set(usage.run)].slice(0, MAX_RECEIPT_TOOL_ENTRIES),
    toolsDenied: usage.denied.slice(0, MAX_RECEIPT_TOOL_ENTRIES),
    requests: turn.requests,
    saved: turn.saved,
  };
}

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const assistantToolReceiptSchema: z.ZodType<AssistantToolReceipt> = z.strictObject({
  providerName: z.string().trim().min(1).max(80),
  tier: z.enum(ASSISTANT_TIERS),
  model: z.string().trim().min(1).max(200),
  attestation: z.enum(ASSISTANT_ATTESTATION_STEPS),
  categories: z.array(z.enum(ASSISTANT_DATA_CATEGORIES)).max(ASSISTANT_DATA_CATEGORIES.length),
  notices: z.array(z.enum(ASSISTANT_NOTICES)).max(ASSISTANT_NOTICES.length),
  bytesSent: count,
  screen: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,63}$/)
    .optional(),
  toolsOffered: count,
  toolsAttempted: count,
  toolsRun: z.array(resultTool).max(MAX_RECEIPT_TOOL_ENTRIES),
  toolsDenied: z
    .array(z.strictObject({ tool: resultTool, reason: code }))
    .max(MAX_RECEIPT_TOOL_ENTRIES),
  requests: count,
  saved: z.boolean(),
});

/** How a turn ended (Kassiber's finish reasons, with failure added). */
export const ASSISTANT_FINISH_REASONS = [
  'stop',
  /** The provider's token limit. */
  'length',
  'content_filter',
  /** The tool loop reached its round limit. */
  'tool_loop_limit',
  'cancelled',
  'failed',
] as const;
export type AssistantFinishReason = (typeof ASSISTANT_FINISH_REASONS)[number];

/** Finish reasons that cut the answer short; the UI says so. */
export const ASSISTANT_CUT_OFF_FINISH_REASONS: readonly AssistantFinishReason[] = [
  'length',
  'content_filter',
];

/**
 * One question and answer of a chat as it is kept (Kassiber's `Exchange`). Tool results are
 * never kept, only the receipt naming which tools ran.
 */
export interface AssistantChatTurn {
  id: string;
  time: string;
  question: string;
  answer: string;
  finishReason: AssistantFinishReason;
  receipt: AssistantToolReceipt;
}

export const assistantChatTurnSchema: z.ZodType<AssistantChatTurn> = z.strictObject({
  id: recordId,
  time: isoTime,
  question: z.string().min(1).max(MAX_CHAT_QUESTION_LENGTH),
  answer: z.string().max(MAX_CHAT_ANSWER_LENGTH),
  finishReason: z.enum(ASSISTANT_FINISH_REASONS),
  receipt: assistantToolReceiptSchema,
});

// ---------------------------------------------------------------------------------------------
// Failure records
// ---------------------------------------------------------------------------------------------

/**
 * One failed call or unappliable plan preview (Kassiber's `Failure`). It keeps the argument
 * key paths, never a value and never the prompt. `scope` binds it to its workspace and chat; it
 * is compared, never shown or sent.
 */
export interface AssistantToolFailure {
  id: number;
  time: string;
  traceId: string;
  /** Catalogue name, or `ASSISTANT_UNKNOWN_TOOL`. */
  tool: string;
  kind?: AssistantToolKind;
  surface: AssistantToolSurface;
  argumentKeys: string[];
  code: string;
  hint?: string;
  /** Id-level details only; see `assistantArgumentKeys` for what never enters. */
  details?: AssistantJsonObject;
  detailsTruncated: boolean;
  /** Whether the failed result itself showed the model its details. */
  detailsShown: boolean;
  /** The tool is offered only on the local tier; a remote reader gets no code, hint or details. */
  localOnly: boolean;
  /** A plan preview that answered but cannot be applied. */
  planPreview: boolean;
  scope: { workspaceId: string; turn?: string; session?: string };
}

const ARGUMENT_KEY_PATH =
  /^(?:[A-Za-z0-9_-]{1,64}|\[key\]|\[\])(?:\.(?:[A-Za-z0-9_-]{1,64}|\[key\])|\[\])*$/;

export const assistantToolFailureSchema: z.ZodType<AssistantToolFailure> = z.strictObject({
  id: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  time: isoTime,
  traceId: z.string().regex(ASSISTANT_TRACE_ID_PATTERN),
  tool: resultTool,
  kind: z.enum(ASSISTANT_TOOL_KINDS).optional(),
  surface: z.enum(ASSISTANT_TOOL_SURFACES),
  argumentKeys: z
    .array(z.string().max(256).regex(ARGUMENT_KEY_PATH))
    .max(MAX_FAILURE_ARGUMENT_KEYS),
  code,
  hint: plain(MAX_FAILURE_HINT_CHARS + 1).optional(),
  details: jsonObjectSchema
    .refine(
      (details) => canonicalAssistantJson(details).length <= MAX_FAILURE_DETAILS_CHARS,
      'Details are too large.',
    )
    .optional(),
  detailsTruncated: z.boolean(),
  detailsShown: z.boolean(),
  localOnly: z.boolean(),
  planPreview: z.boolean(),
  scope: z.strictObject({
    workspaceId: z.string().min(1).max(128),
    turn: z.string().min(1).max(64).optional(),
    session: z.string().min(1).max(64).optional(),
  }),
});

/**
 * A key as a record may show it: an identifier the secret floor leaves alone; anything else (a
 * model-invented key can be any text, or a credential) becomes `[key]`.
 */
function safeKey(key: string): string {
  return /^[A-Za-z0-9_-]{1,64}$/.test(key) && !isSecretKeyName(key) ? key : '[key]';
}

/**
 * Kassiber's `argument_keys`: the key paths of the arguments, never their values, such as
 * `operations[].op`. Follows three levels of objects; list items share their list's path.
 * Stops at `MAX_FAILURE_ARGUMENT_KEYS` paths or `MAX_ARGUMENT_KEY_NODES` visited nodes.
 */
export function assistantArgumentKeys(args: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let nodes = 0;
  const full = () => out.length >= MAX_FAILURE_ARGUMENT_KEYS || nodes >= MAX_ARGUMENT_KEY_NODES;
  const walk = (value: unknown, prefix: string, depth: number): void => {
    if (depth >= MAX_ARGUMENT_KEY_DEPTH) return;
    if (Array.isArray(value)) {
      const path = `${prefix}[]`;
      for (const item of value) {
        if (full()) return;
        nodes += 1;
        walk(item, path, depth);
      }
      return;
    }
    if (value === null || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (full()) return;
      nodes += 1;
      const path = prefix ? `${prefix}.${safeKey(key)}` : safeKey(key);
      if (!seen.has(path)) {
        seen.add(path);
        out.push(path);
      }
      walk(item, path, depth + 1);
    }
  };
  walk(args, '', 0);
  return out;
}

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = (1n << 64n) - 1n;

/** 64-bit FNV-1a over the UTF-8 of each part, each followed by a NUL. */
function fnv64(parts: readonly string[]): bigint {
  let hash = FNV_OFFSET;
  for (const part of parts) {
    for (const byte of [...utf8ToBytes(part), 0]) {
      hash ^= BigInt(byte);
      hash = (hash * FNV_PRIME) & MASK_64;
    }
  }
  return hash;
}

/**
 * Kassiber's trace id: unique per record (its id is part of it), reproducible for the same
 * turn and record id, and free of any provider call id or request id.
 */
export function assistantTraceId(turn: string | undefined, id: number): string {
  return `tr-${fnv64([turn ?? '', String(id)])
    .toString(16)
    .padStart(16, '0')}`;
}
