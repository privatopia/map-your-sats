/**
 * Records of failed tool calls and of plan previews that cannot be applied, kept in memory for
 * the open app session only (Kassiber's `failures.rs`, see `../VENDOR.md`). A record keeps the
 * tool's name, the argument key paths (never a value, never the prompt), the code, a bounded
 * hint and id-level details. Readback shows a reader only the records of its workspace and its
 * own chat, and details only where the failed result itself showed them to the model.
 *
 * The executor (`executor.ts`) is the only writer: it passes hints and details through the
 * result floor before they arrive here. Nothing here touches storage or the network.
 */
import { isRemoteTier, type AssistantTier } from '../vocabulary';
import {
  ASSISTANT_UNKNOWN_TOOL,
  MAX_FAILURE_DETAILS_CHARS,
  MAX_FAILURE_HINT_CHARS,
  MAX_FAILURE_RECORDS,
  MAX_ARGUMENT_KEY_NODES,
  ASSISTANT_TOOL_CODE_PATTERN,
  assistantArgumentKeys,
  assistantToolWireName,
  assistantTraceId,
  canonicalAssistantJson,
  isPlainToolText,
  type AssistantJsonObject,
  type AssistantJsonValue,
  type AssistantToolDefinition,
  type AssistantToolDenial,
  type AssistantToolFailure,
  type AssistantToolSurface,
} from './contracts';

/** List items a record's details keep (`MAX_DETAIL_ITEMS`). */
export const MAX_FAILURE_DETAIL_ITEMS = 20;
/** Nesting of details a record follows. */
const MAX_DETAIL_DEPTH = 3;
/** Longest identifier string a record's details keep. */
const MAX_DETAIL_IDENTIFIER = 96;
/** Records one readback returns when the reader gives no limit. */
export const DEFAULT_RECENT_FAILURES = 10;

/**
 * Detail keys a record may keep (Kassiber's `DETAIL_KEYS`, reduced to what Map Your Sats tools
 * report): codes, rules, states, and the ids the model itself can name. Numbers whose key ends
 * in `_count`, `_sat` or `_msat` are kept too. Everything else (echoed argument values, labels,
 * references, free text) is dropped.
 */
export const ASSISTANT_FAILURE_DETAIL_KEYS: readonly string[] = [
  'code',
  'current_revision',
  'expected_revision',
  'issue',
  'issues',
  'kind',
  'missing',
  'reason',
  'required',
  'rule',
  'sample_truncated',
  'stale_reason',
  'state',
  'status',
  'type',
  'validation_reasons',
];

/** Codes that are the user's decision, not a failure; they leave no record. */
export const ASSISTANT_NOT_FAILURES: readonly string[] = [
  'user_denied',
  'consent_timeout',
  'cancelled',
];

/** What a call failed with, as the executor saw it. */
export type AssistantFailureOutcome =
  /** The tool raised. `detailsShown`: the result showed the model these details. */
  | {
      kind: 'error';
      code: string;
      hint?: string;
      details?: AssistantJsonObject;
      detailsShown: boolean;
    }
  /** A gate or the tool refused, and this was the result the model got. */
  | { kind: 'denied'; result: AssistantToolDenial }
  /** A plan preview that answered but cannot be applied; its rows come from the workspace. */
  | { kind: 'plan'; code: string; hint?: string; details?: AssistantJsonObject };

/** Where a failure happened: compared on readback, never shown. */
export interface AssistantFailureScope {
  workspaceId: string;
  /** The chat turn's own id; never reused. */
  turn?: string;
  /** The saved chat, once it has an id. */
  session?: string;
}

export interface AssistantFailureInput {
  /** The catalogued tool, or `undefined` for a name the catalogue does not have. */
  tool?: AssistantToolDefinition;
  /** The call's arguments as the model sent them; only their key paths are kept. */
  arguments: unknown;
  surface: AssistantToolSurface;
  scope: AssistantFailureScope;
  outcome: AssistantFailureOutcome;
  time?: Date;
}

/**
 * Which records a reader may see besides its workspace: a chat sees its own session (or, before
 * the session has an id, its own turn); a direct caller sees other direct calls.
 */
export type AssistantFailureViewer =
  { kind: 'chat'; turn?: string; session?: string } | { kind: 'direct' };

export interface AssistantToolFailureStore {
  /** Records one failure and returns its trace id, or `undefined` for a user's decision. */
  record(input: AssistantFailureInput): string | undefined;
  /** Records newer than `afterId`, oldest first, and the last id issued. */
  after(afterId: number): { records: AssistantToolFailure[]; lastId: number };
  lastId(): number;
  /** A new chat gets its session id after its first turn: that turn's records join it. */
  bindSession(turn: string, session: string): void;
  /** This workspace's records the viewer may see, newest first. */
  visible(workspaceId: string, viewer: AssistantFailureViewer): AssistantToolFailure[];
  /** Forgets every record, as locking or closing the workspace does. */
  clear(): void;
}

/** Whether text is an identifier: ASCII letters, digits, `_` and `-` (plus `extra`). */
function identifier(text: string, max: number, extra = ''): boolean {
  if (text.length === 0 || text.length > max) return false;
  for (const char of text) {
    if (!/[A-Za-z0-9_-]/.test(char) && !extra.includes(char)) return false;
  }
  return true;
}

/** Text bounded to `max` characters with an ellipsis, control characters made spaces. */
function bounded(text: string, max: number): string {
  let plain = '';
  for (const char of text) plain += isPlainToolText(char) ? char : ' ';
  const chars = [...plain];
  return chars.length <= max ? plain : `${chars.slice(0, max).join('')}…`;
}

/** The string values of the arguments, bounded like the key walk; details must not repeat them. */
function argumentValues(args: unknown): Set<string> {
  const out = new Set<string>();
  let nodes = 0;
  const walk = (value: unknown): void => {
    if (nodes >= MAX_ARGUMENT_KEY_NODES) return;
    nodes += 1;
    if (typeof value === 'string') out.add(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(args);
  return out;
}

const NUMERIC_DETAIL_SUFFIXES = ['_count', '_sat', '_msat'];

/**
 * The id-level part of a detail value (Kassiber's `id_level`): numbers, booleans and identifier
 * strings, in lists and in objects of allowed keys, at most three levels. A string the caller
 * itself sent is dropped.
 */
function idLevel(
  value: AssistantJsonValue,
  depth: number,
  echoes: Set<string>,
): AssistantJsonValue | undefined {
  if (depth > MAX_DETAIL_DEPTH) return undefined;
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isInteger(value) ? value : undefined;
  if (typeof value === 'string')
    return identifier(value, MAX_DETAIL_IDENTIFIER, '.:') && !echoes.has(value) ? value : undefined;
  if (Array.isArray(value)) {
    const kept: AssistantJsonValue[] = [];
    for (const item of value) {
      if (kept.length >= MAX_FAILURE_DETAIL_ITEMS) break;
      const safe = idLevel(item, depth + 1, echoes);
      if (safe !== undefined) kept.push(safe);
    }
    return kept;
  }
  const kept: AssistantJsonObject = {};
  for (const [key, item] of Object.entries(value)) {
    if (NUMERIC_DETAIL_SUFFIXES.some((suffix) => key.endsWith(suffix))) {
      if (typeof item === 'number' && Number.isInteger(item)) kept[key] = item;
      continue;
    }
    if (!ASSISTANT_FAILURE_DETAIL_KEYS.includes(key)) continue;
    const safe = idLevel(item, depth + 1, echoes);
    if (safe !== undefined) kept[key] = safe;
  }
  return kept;
}

/** Details as a record keeps them: id-level fields only, then the size bound. */
function safeDetails(
  details: AssistantJsonObject | undefined,
  echoes: Set<string>,
): { details?: AssistantJsonObject; truncated: boolean } {
  if (details === undefined) return { truncated: false };
  let kept: AssistantJsonValue | undefined;
  try {
    kept = idLevel(details, 0, echoes);
  } catch {
    return { truncated: false };
  }
  if (kept === undefined || kept === null || typeof kept !== 'object' || Array.isArray(kept))
    return { truncated: false };
  if (Object.keys(kept).length === 0) return { truncated: false };
  if (canonicalAssistantJson(kept).length > MAX_FAILURE_DETAILS_CHARS) return { truncated: true };
  return { details: kept, truncated: false };
}

/**
 * Details reduced the way a record keeps them (id-level fields, no echo of the caller's own
 * argument values, the size bound), so a refusal shows the model no more than its record keeps.
 */
export function assistantIdLevelDetails(
  details: AssistantJsonObject | undefined,
  args: unknown,
): { details?: AssistantJsonObject; truncated: boolean } {
  return safeDetails(details, argumentValues(args));
}

const safeCode = (code: string): string =>
  ASSISTANT_TOOL_CODE_PATTERN.test(code) ? code : 'tool_error';

/** A scope value as a record may keep it (`assistantToolFailureSchema` bounds). */
const scopeId = (value: string | undefined): string | undefined =>
  value !== undefined && value.length > 0 && value.length <= 64 ? value : undefined;

/** Whether the tool is offered only on the local tier. */
export const assistantToolIsLocalOnly = (tool: AssistantToolDefinition): boolean =>
  !tool.tiers.some(isRemoteTier);

function sees(viewer: AssistantFailureViewer, record: AssistantToolFailure): boolean {
  if (viewer.kind === 'direct') return record.surface === 'direct';
  if (record.surface !== 'chat' && record.surface !== 'auto-read') return false;
  return (
    (viewer.session !== undefined && record.scope.session === viewer.session) ||
    (viewer.turn !== undefined && record.scope.turn === viewer.turn)
  );
}

/** A bounded in-memory store. One per app session; it ends when the app closes. */
export function createAssistantToolFailureStore(): AssistantToolFailureStore {
  let records: AssistantToolFailure[] = [];
  let nextId = 0;
  return {
    record(input) {
      const { outcome, tool } = input;
      const raw =
        outcome.kind === 'denied'
          ? {
              code: outcome.result.reason,
              hint: outcome.result.hint,
              details: outcome.result.details,
              shown: outcome.result.details !== undefined,
            }
          : {
              code: outcome.code,
              hint: outcome.hint,
              details: outcome.details,
              shown: outcome.kind === 'plan' || outcome.detailsShown,
            };
      const code = safeCode(raw.code || 'tool_error');
      if (ASSISTANT_NOT_FAILURES.includes(code)) return undefined;
      const planPreview = outcome.kind === 'plan';
      // An error's details must not repeat what the caller sent; a plan's rows come from the
      // workspace itself.
      const echoes = planPreview ? new Set<string>() : argumentValues(input.arguments);
      const { details, truncated } = safeDetails(raw.details, echoes);
      const argumentKeys = assistantArgumentKeys(input.arguments);
      const hint =
        raw.hint !== undefined && raw.hint.length > 0
          ? bounded(raw.hint, MAX_FAILURE_HINT_CHARS)
          : undefined;
      nextId += 1;
      const id = nextId;
      const turn = scopeId(input.scope.turn);
      const session = scopeId(input.scope.session);
      const traceId = assistantTraceId(turn, id);
      const record: AssistantToolFailure = {
        id,
        time: (input.time ?? new Date()).toISOString(),
        traceId,
        tool: tool?.name ?? ASSISTANT_UNKNOWN_TOOL,
        ...(tool === undefined ? {} : { kind: tool.kind }),
        surface: input.surface,
        argumentKeys,
        code,
        ...(hint === undefined || hint.trim().length === 0 ? {} : { hint }),
        ...(details === undefined ? {} : { details }),
        detailsTruncated: truncated,
        detailsShown: raw.shown,
        localOnly: tool !== undefined && assistantToolIsLocalOnly(tool),
        planPreview,
        scope: {
          workspaceId: input.scope.workspaceId,
          ...(turn === undefined ? {} : { turn }),
          ...(session === undefined ? {} : { session }),
        },
      };
      records.push(record);
      if (records.length > MAX_FAILURE_RECORDS) records = records.slice(-MAX_FAILURE_RECORDS);
      return traceId;
    },
    after(afterId) {
      return {
        records: records.filter((record) => record.id > afterId).map((record) => ({ ...record })),
        lastId: nextId,
      };
    },
    lastId: () => nextId,
    bindSession(turn, session) {
      const bound = scopeId(session);
      if (bound === undefined) return;
      records = records.map((record) =>
        record.scope.turn === turn && record.scope.session === undefined
          ? { ...record, scope: { ...record.scope, session: bound } }
          : record,
      );
    },
    visible(workspaceId, viewer) {
      if (workspaceId.length === 0) return [];
      return records
        .filter((record) => record.scope.workspaceId === workspaceId && sees(viewer, record))
        .reverse()
        .map((record) => ({ ...record }));
    },
    clear() {
      records = [];
    },
  };
}

/** The viewer of a call on this surface with this scope. */
export function assistantFailureViewer(
  surface: AssistantToolSurface,
  scope: Pick<AssistantFailureScope, 'turn' | 'session'>,
): AssistantFailureViewer {
  if (surface === 'direct') return { kind: 'direct' };
  return {
    kind: 'chat',
    ...(scope.turn === undefined ? {} : { turn: scope.turn }),
    ...(scope.session === undefined ? {} : { session: scope.session }),
  };
}

/**
 * A tool name in every spelling a caller may use (`transactions.set_label` or
 * `transactions_set_label`), reduced to one (Kassiber's `public_tool_name`).
 */
export const assistantPublicToolName = (name: string): string => assistantToolWireName(name);

/**
 * The model's view of one record (Kassiber's `for_ai`). Details are shown only where the failed
 * result showed them. A record of a local-only tool shows a remote reader no code, hint or
 * details.
 */
export function assistantFailureForModel(
  record: AssistantToolFailure,
  tier: AssistantTier,
): AssistantJsonObject {
  const withheld = record.localOnly && isRemoteTier(tier);
  const row: AssistantJsonObject = {
    traceId: record.traceId,
    time: record.time,
    tool: record.tool === ASSISTANT_UNKNOWN_TOOL ? record.tool : assistantToolWireName(record.tool),
    surface: record.surface,
    argumentKeys: [...record.argumentKeys],
    code: withheld ? '[withheld]' : record.code,
    hint: !withheld && record.hint !== undefined ? record.hint : null,
    planPreview: record.planPreview,
  };
  if (withheld) row.accessWithheld = true;
  else if (record.detailsShown) {
    if (record.details !== undefined) row.details = record.details;
    if (record.detailsTruncated) row.detailsTruncated = true;
  } else if (record.details !== undefined || record.detailsTruncated) row.detailsWithheld = true;
  return row;
}

/** What a reader asks of the readback (the arguments of a recent-failures read tool). */
export interface AssistantRecentFailuresQuery {
  tool?: string;
  traceId?: string;
  limit?: number;
}

/** Who reads: the open workspace, the reader's surface and scope, and the provider's tier. */
export interface AssistantFailureReader {
  workspaceId: string | undefined;
  viewer: AssistantFailureViewer;
  tier: AssistantTier;
}

/**
 * Kassiber's `read_recent`: this reader's records for the open workspace, newest first. The
 * scope comes from the turn the read runs in, never from the model's arguments. A given
 * filter, even an empty one, filters; only an omitted one does not.
 */
export function assistantRecentFailures(
  store: AssistantToolFailureStore,
  query: AssistantRecentFailuresQuery,
  reader: AssistantFailureReader,
): AssistantJsonObject {
  const records =
    reader.workspaceId === undefined ? [] : store.visible(reader.workspaceId, reader.viewer);
  const wantedTool = query.tool === undefined ? undefined : assistantPublicToolName(query.tool);
  const matching = records.filter(
    (record) =>
      (wantedTool === undefined ||
        (wantedTool.length > 0 && assistantPublicToolName(record.tool) === wantedTool)) &&
      (query.traceId === undefined || record.traceId === query.traceId),
  );
  const limit =
    query.limit !== undefined && Number.isInteger(query.limit) && query.limit >= 0
      ? query.limit
      : DEFAULT_RECENT_FAILURES;
  const shown = matching
    .slice(0, limit)
    .map((record) => assistantFailureForModel(record, reader.tier));
  return {
    scope:
      reader.viewer.kind === 'direct'
        ? 'direct'
        : reader.viewer.session === undefined
          ? 'chat_turn'
          : 'chat_session',
    count: shown.length,
    omitted: matching.length - shown.length,
    failures: shown,
    note: 'Records of this app session only; they end when the app closes or the workspace locks.',
  };
}

/** For the executor: a code as a record and a result may carry it. */
export const assistantFailureCode = safeCode;

/** For the executor: a hint bounded as a record keeps it. */
export const assistantBoundedText = bounded;
