import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AssistantReceipt } from '../audit';
import {
  ASSISTANT_GATE_DENIAL_REASONS,
  ASSISTANT_TOOL_DENIAL_REASONS,
  ASSISTANT_TOOL_GATES,
  ASSISTANT_UNKNOWN_TOOL,
  AssistantToolContractError,
  MAX_ARGUMENT_KEY_NODES,
  MAX_FAILURE_ARGUMENT_KEYS,
  MAX_TOOL_ERROR_DETAILS_CHARS,
  assistantArgumentKeys,
  assistantChatTurnSchema,
  assistantConsentAllows,
  addAssistantReadGrant,
  addAssistantTurnToRunningReceipt,
  assistantConsentClass,
  assistantReadGrantAllows,
  assistantReadGrantSchema,
  emptyAssistantChatRunningReceipt,
  assistantConsentRecordSchema,
  assistantDigest,
  assistantPlanSchema,
  assistantPlanStaleness,
  assistantToolCallSchema,
  assistantToolDenied,
  assistantToolFailureSchema,
  assistantToolFunction,
  assistantToolReceipt,
  assistantToolReceiptSchema,
  assistantToolResultSchema,
  assistantTraceId,
  canonicalAssistantJson,
  createAssistantPlan,
  createAssistantToolCatalog,
  defineAssistantTool,
  emptyAssistantToolUsage,
  recordAssistantToolUsage,
  type AssistantConsentRecord,
  type AssistantToolCall,
  type AssistantToolDefinition,
  type AssistantToolFailure,
} from './contracts';

const labelArgs = z.strictObject({
  transaction: z.string().regex(/^T\d+$/),
  label: z.string().max(200),
});

const setLabel = defineAssistantTool({
  name: 'transactions.set_label',
  area: 'transactions',
  description: 'Set the label of one transaction.',
  parameters: labelArgs,
  kind: 'write',
  egresses: false,
  reversible: true,
  onceOnly: false,
  tiers: ['local', 'tee', 'cloud'],
  summary: 'Set a transaction label',
  describeCall: (args) => `Label ${args.transaction}`,
  project: (result: { changed: boolean }) => ({ changed: result.changed }),
});

const summaryTool = defineAssistantTool({
  name: 'workspace.summary',
  area: 'core',
  description: 'Counts of wallets, transactions and open questions.',
  parameters: z.strictObject({}),
  kind: 'read',
  egresses: false,
  reversible: false,
  onceOnly: false,
  tiers: ['local', 'tee', 'cloud'],
  summary: 'Read the workspace summary',
  project: (result: { wallets: number }) => ({ wallets: result.wallets }),
});

const applyImport = defineAssistantTool({
  name: 'imports.apply_import',
  area: 'imports',
  description: 'Apply a reviewed import plan.',
  parameters: z.strictObject({ plan: z.string(), digest: z.string() }),
  kind: 'write',
  egresses: false,
  reversible: true,
  onceOnly: true,
  tiers: ['local'],
  summary: 'Apply an import',
  project: () => null,
});

const base = {
  name: 'wallets.list',
  area: 'wallets',
  description: 'List wallets.',
  parameters: z.strictObject({}),
  kind: 'read',
  egresses: false,
  reversible: false,
  onceOnly: false,
  tiers: ['local'],
  summary: 'List wallets',
  project: () => null,
} satisfies AssistantToolDefinition;

const call = (
  args: Record<string, string>,
  callId = 'call_1',
): Pick<AssistantToolCall, 'callId' | 'name' | 'arguments'> => ({
  callId,
  name: 'transactions_set_label',
  arguments: args,
});

describe('tool definitions', () => {
  it('rejects catalogue mistakes when the catalogue is built', () => {
    const bad: Partial<AssistantToolDefinition>[] = [
      { name: 'Wallets.List' },
      { name: `wallets.${'x'.repeat(70)}` },
      { description: '' },
      { description: 'Line‮flipped' },
      { summary: 'x'.repeat(201) },
      { reversible: true },
      { onceOnly: true },
      { tiers: [] },
      { tiers: ['local', 'local'] },
      { parameters: z.object({ open: z.string() }) },
      { parameters: z.string() as never },
    ];
    for (const change of bad)
      expect(() => defineAssistantTool({ ...base, ...change })).toThrow(AssistantToolContractError);
    expect(() => defineAssistantTool(base)).not.toThrow();
  });

  it('allows once-only consent for a read that leaves the machine', () => {
    expect(() => defineAssistantTool({ ...base, egresses: true, onceOnly: true })).not.toThrow();
  });

  it('offers the provider a strict JSON schema under the wire name', () => {
    const offered = assistantToolFunction(setLabel);
    expect(offered.type).toBe('function');
    expect(offered.function.name).toBe('transactions_set_label');
    expect(offered.function.parameters).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['transaction', 'label'],
    });
    expect(offered.function.parameters).not.toHaveProperty('$schema');
  });

  it('finds tools by name and wire name and refuses clashes', () => {
    const catalog = createAssistantToolCatalog([setLabel, summaryTool]);
    expect(catalog.get('transactions.set_label')).toBe(setLabel);
    expect(catalog.get('transactions_set_label')).toBe(setLabel);
    expect(catalog.get('workspace_summary')).toBe(summaryTool);
    expect(catalog.get('transactions.delete')).toBeUndefined();
    expect(catalog.tools.map((tool) => tool.name)).toEqual([
      'transactions.set_label',
      'workspace.summary',
    ]);
    expect(() => createAssistantToolCatalog([setLabel, setLabel])).toThrow(
      AssistantToolContractError,
    );
    const clash = defineAssistantTool({ ...base, name: 'transactions_set_label' });
    expect(() => createAssistantToolCatalog([setLabel, clash])).toThrow(AssistantToolContractError);
  });

  it('derives the consent class from kind, egress, once-only and tier', () => {
    expect(assistantConsentClass(summaryTool, 'local')).toBe('none');
    expect(assistantConsentClass(summaryTool, 'tee')).toBe('chat-area');
    expect(assistantConsentClass(summaryTool, 'cloud')).toBe('chat-area');
    for (const tier of ['local', 'tee', 'cloud'] as const) {
      expect(assistantConsentClass(setLabel, tier)).toBe('per-call');
      expect(assistantConsentClass(applyImport, tier)).toBe('once-only');
      expect(assistantConsentClass(defineAssistantTool({ ...base, egresses: true }), tier)).toBe(
        'per-call',
      );
    }
  });

  it('maps every gate to known denial reasons', () => {
    const covered = ASSISTANT_TOOL_GATES.flatMap((gate) => ASSISTANT_GATE_DENIAL_REASONS[gate]);
    for (const reason of covered) expect(ASSISTANT_TOOL_DENIAL_REASONS).toContain(reason);
  });
});

describe('canonical JSON and digests', () => {
  it('sorts keys at every level and ignores insertion order', () => {
    expect(canonicalAssistantJson({ b: [true, null, 'x'], a: 1 })).toBe(
      '{"a":1,"b":[true,null,"x"]}',
    );
    expect(assistantDigest({ b: [true, null, 'x'], a: 1 })).toBe(
      assistantDigest({ a: 1, b: [true, null, 'x'] }),
    );
    expect(assistantDigest({})).toBe(
      '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
    );
    expect(assistantDigest({ a: 1, b: [true, null, 'x'] })).toBe(
      'eca8cfb31ab74533e1eb2f4c74d2d55dfe3c79ac704787e54be8647ea7777eb1',
    );
  });

  it('leaves out undefined members and refuses what is not JSON', () => {
    expect(canonicalAssistantJson({ a: undefined, b: 2 })).toBe('{"b":2}');
    for (const value of [
      Number.NaN,
      Infinity,
      [undefined],
      10n,
      new Date(0),
      new Map(),
      () => 1,
      undefined,
    ])
      expect(() => canonicalAssistantJson(value)).toThrow(TypeError);
    let deep: unknown = 1;
    for (let index = 0; index < 100; index += 1) deep = [deep];
    expect(() => canonicalAssistantJson(deep)).toThrow(TypeError);
  });
});

describe('calls and results', () => {
  it('bounds a call and keeps unknown names for the catalogue gate', () => {
    expect(
      assistantToolCallSchema.safeParse({ callId: 'call_0', name: 'nope', arguments: {} }).success,
    ).toBe(true);
    expect(
      assistantToolCallSchema.safeParse({ callId: '', name: 'x', arguments: {} }).success,
    ).toBe(false);
    expect(
      assistantToolCallSchema.safeParse({ callId: 'a b', name: 'x', arguments: {} }).success,
    ).toBe(false);
    expect(
      assistantToolCallSchema.safeParse({ callId: 'c', name: 'x', arguments: [] }).success,
    ).toBe(false);
  });

  it('accepts a success and a bounded refusal, and nothing in between', () => {
    expect(
      assistantToolResultSchema.safeParse({
        ok: true,
        callId: 'call_1',
        tool: 'transactions.set_label',
        data: { changed: true },
        undo: { tool: 'core.undo_last_change', arguments: { step: 's1' }, step: 's1' },
      }).success,
    ).toBe(true);
    expect(
      assistantToolResultSchema.safeParse(
        assistantToolDenied({ callId: 'call_2' }, ASSISTANT_UNKNOWN_TOOL, 'tool_not_allowed'),
      ).success,
    ).toBe(true);
    expect(
      assistantToolResultSchema.safeParse({
        ok: false,
        callId: 'call_3',
        tool: 'imports.apply_import',
        reason: 'plan_stale',
        remediation: { action: 'replan', tool: 'imports_plan_import', userOnly: false },
        traceId: assistantTraceId('turn-1', 1),
      }).success,
    ).toBe(true);
    const failures = [
      { ok: true, callId: 'c', tool: 'transactions.set_label', data: {}, reason: 'x' },
      { ok: false, callId: 'c', tool: 'x.y', reason: 'Not A Code' },
      { ok: false, callId: 'c', tool: 'x.y', reason: 'x', traceId: 'abc' },
      {
        ok: false,
        callId: 'c',
        tool: 'x.y',
        reason: 'x',
        details: { rule: 'r'.repeat(MAX_TOOL_ERROR_DETAILS_CHARS) },
      },
    ];
    for (const result of failures)
      expect(assistantToolResultSchema.safeParse(result).success).toBe(false);
  });
});

describe('consent', () => {
  const allowed = (args: Record<string, string>): AssistantConsentRecord => ({
    callId: 'call_1',
    tool: 'transactions.set_label',
    consentClass: 'per-call',
    decision: 'allow-once',
    requestedAt: '2026-12-10T12:00:00Z',
    decidedAt: '2026-12-10T12:00:05Z',
    argumentsDigest: assistantDigest(args),
  });
  const args = { transaction: 'T1', label: 'Rent' };

  it('allows only the exact call the user saw', () => {
    const record = allowed(args);
    expect(assistantConsentRecordSchema.safeParse(record).success).toBe(true);
    expect(assistantConsentAllows(record, call(args), setLabel)).toBe(true);
    expect(assistantConsentAllows(record, call({ ...args, label: 'Salary' }), setLabel)).toBe(
      false,
    );
    expect(assistantConsentAllows(record, call(args, 'call_2'), setLabel)).toBe(false);
    expect(assistantConsentAllows(record, call(args), applyImport)).toBe(false);
    for (const decision of ['deny', 'timeout', 'cancelled'] as const)
      expect(assistantConsentAllows({ ...record, decision }, call(args), setLabel)).toBe(false);
  });

  it('never records a consent for a tool that needs none', () => {
    expect(
      assistantConsentRecordSchema.safeParse({ ...allowed(args), consentClass: 'none' }).success,
    ).toBe(false);
  });
});

describe('read grants per chat and area', () => {
  const chat = { chatId: 'chat-1', providerId: 'cloud-1', tier: 'cloud' as const };
  const grant = {
    chatId: 'chat-1',
    providerId: 'cloud-1',
    tier: 'cloud' as const,
    area: 'core' as const,
    grantedAt: '2026-12-10T12:00:00Z',
  };
  const transactionsRead = defineAssistantTool({
    ...base,
    name: 'transactions.list',
    area: 'transactions',
  });

  it('lets a remote read run only under a grant for its chat, provider, tier and area', () => {
    expect(assistantReadGrantSchema.safeParse(grant).success).toBe(true);
    expect(assistantReadGrantAllows([grant], chat, summaryTool)).toBe(true);
    expect(assistantReadGrantAllows([], chat, summaryTool)).toBe(false);
    expect(assistantReadGrantAllows([grant], chat, transactionsRead)).toBe(false);
    expect(assistantReadGrantAllows([grant], { ...chat, chatId: 'chat-2' }, summaryTool)).toBe(
      false,
    );
    expect(assistantReadGrantAllows([grant], { ...chat, providerId: 'cloud-2' }, summaryTool)).toBe(
      false,
    );
    expect(assistantReadGrantAllows([grant], { ...chat, tier: 'tee' }, summaryTool)).toBe(false);
  });

  it('never covers writes, egress or the local tier, and is never granted for local', () => {
    const coreWrite = defineAssistantTool({ ...setLabel, area: 'core' });
    const coreEgress = defineAssistantTool({ ...base, area: 'core', egresses: true });
    expect(assistantReadGrantAllows([grant], chat, coreWrite)).toBe(false);
    expect(assistantReadGrantAllows([grant], chat, coreEgress)).toBe(false);
    expect(assistantReadGrantAllows([grant], { ...chat, tier: 'local' }, summaryTool)).toBe(false);
    expect(assistantReadGrantSchema.safeParse({ ...grant, tier: 'local' }).success).toBe(false);
  });

  it('keeps a running receipt across turns', () => {
    let running = emptyAssistantChatRunningReceipt('chat-1');
    running = addAssistantReadGrant(running, grant);
    running = addAssistantReadGrant(running, { ...grant, grantedAt: '2026-12-10T12:05:00Z' });
    expect(running.grants).toHaveLength(1);
    expect(() => addAssistantReadGrant(running, { ...grant, chatId: 'chat-2' })).toThrow(
      AssistantToolContractError,
    );
    const turn = (tool: string, categories: AssistantReceipt['categories']) =>
      assistantToolReceipt(
        {
          providerName: 'Cloud',
          tier: 'cloud',
          model: 'm',
          attestation: 'none',
          categories,
          notices: [],
          bytesSent: 1000,
        },
        recordAssistantToolUsage(emptyAssistantToolUsage([]), {
          ok: true,
          callId: 'c',
          tool,
          data: {},
        }),
        { requests: 2, saved: false },
      );
    running = addAssistantTurnToRunningReceipt(
      running,
      turn('workspace.summary', ['placeholders']),
    );
    running = addAssistantTurnToRunningReceipt(
      running,
      turn('workspace.summary', ['transaction-structure', 'placeholders']),
    );
    expect(running).toMatchObject({
      turns: 2,
      requests: 4,
      bytesSent: 2000,
      categories: ['transaction-structure', 'placeholders'],
      toolsRun: ['workspace.summary'],
    });
  });
});

describe('plans', () => {
  const binding = { workspaceId: 'ws-1', revision: 7, sourceSha256: 'a'.repeat(64) };
  const body = { rows: 12, duplicates: 1, target: 'W1' };
  const plan = createAssistantPlan({
    id: 'plan-1',
    tool: 'imports.apply_import',
    createdAt: '2026-12-10T12:00:00Z',
    body,
    binding,
  });
  const current = { tool: plan.tool, body, binding };

  it('holds while the workspace is unchanged', () => {
    expect(assistantPlanSchema.safeParse(plan).success).toBe(true);
    expect(assistantPlanStaleness(plan, current)).toBeNull();
    expect(
      assistantPlanStaleness(plan, { ...current, body: { target: 'W1', duplicates: 1, rows: 12 } }),
    ).toBeNull();
  });

  it('refuses each kind of drift', () => {
    expect(assistantPlanStaleness({ ...plan, body: { ...body, rows: 13 } }, current)).toBe(
      'plan-altered',
    );
    expect(assistantPlanSchema.safeParse({ ...plan, body: { ...body, rows: 13 } }).success).toBe(
      false,
    );
    expect(assistantPlanStaleness(plan, { ...current, tool: 'imports.other' })).toBe(
      'tool-changed',
    );
    expect(
      assistantPlanStaleness(plan, { ...current, binding: { ...binding, workspaceId: 'ws-2' } }),
    ).toBe('workspace-changed');
    expect(assistantPlanStaleness(plan, { ...current, binding: { ...binding, revision: 8 } })).toBe(
      'revision-changed',
    );
    expect(
      assistantPlanStaleness(plan, {
        ...current,
        binding: { ...binding, sourceSha256: 'b'.repeat(64) },
      }),
    ).toBe('source-changed');
    expect(assistantPlanStaleness(plan, { ...current, body: { ...body, duplicates: 2 } })).toBe(
      'effect-changed',
    );
  });
});

describe('receipt and chat turn', () => {
  const receipt: AssistantReceipt = {
    providerName: 'Local model',
    tier: 'local',
    model: 'small-model',
    attestation: 'none',
    categories: ['placeholders'],
    notices: [],
    bytesSent: 4200,
  };

  it('counts offered, attempted, run and denied tools as Kassiber does', () => {
    let usage = emptyAssistantToolUsage(['workspace_summary', 'transactions_set_label']);
    usage = recordAssistantToolUsage(usage, {
      ok: true,
      callId: 'c1',
      tool: 'workspace.summary',
      data: {},
    });
    usage = recordAssistantToolUsage(usage, {
      ok: true,
      callId: 'c2',
      tool: 'workspace.summary',
      data: {},
    });
    usage = recordAssistantToolUsage(
      usage,
      assistantToolDenied({ callId: 'c3' }, 'transactions.set_label', 'user_denied'),
    );
    const extended = assistantToolReceipt(receipt, usage, {
      requests: 3,
      saved: false,
      screen: 'provenance',
    });
    expect(extended).toMatchObject({
      toolsOffered: 2,
      toolsAttempted: 3,
      toolsRun: ['workspace.summary'],
      toolsDenied: [{ tool: 'transactions.set_label', reason: 'user_denied' }],
      requests: 3,
      saved: false,
      screen: 'provenance',
      bytesSent: 4200,
    });
    expect(assistantToolReceiptSchema.safeParse(extended).success).toBe(true);
    expect(
      assistantChatTurnSchema.safeParse({
        id: 'turn-1',
        time: '2026-12-10T12:00:00Z',
        question: 'Where did T1 come from?',
        answer: 'From a wallet outside this workspace.',
        finishReason: 'stop',
        receipt: extended,
      }).success,
    ).toBe(true);
  });

  it('keeps no tool results in a chat turn', () => {
    const turn = {
      id: 'turn-1',
      time: '2026-12-10T12:00:00Z',
      question: 'q',
      answer: 'a',
      finishReason: 'stop',
      receipt: assistantToolReceipt(receipt, emptyAssistantToolUsage(), {
        requests: 1,
        saved: true,
      }),
    };
    expect(assistantChatTurnSchema.safeParse(turn).success).toBe(true);
    expect(
      assistantChatTurnSchema.safeParse({ ...turn, toolResults: [{ data: 'x' }] }).success,
    ).toBe(false);
  });
});

describe('failure records', () => {
  it('keeps argument key paths and never their values', () => {
    const keys = assistantArgumentKeys({
      operations: [{ op: 'pair', case_id: 'c-1', fields: { btc: '0.1' } }],
      expected_input_version: 7,
      'bogus key!': 'Pw9Leak',
    });
    expect(keys).toEqual([
      'operations',
      'operations[].op',
      'operations[].case_id',
      'operations[].fields',
      'operations[].fields.btc',
      'expected_input_version',
      '[key]',
    ]);
    const joined = keys.join(' ');
    for (const value of ['Pw9Leak', 'c-1', '0.1']) expect(joined).not.toContain(value);
  });

  it('withholds secret-looking keys and stops at its bounds', () => {
    expect(assistantArgumentKeys({ api_key: 'v', limit: 1 })).toEqual(['[key]', 'limit']);
    expect(assistantArgumentKeys({ a: { b: { c: { d: 1 } } } })).toEqual(['a', 'a.b', 'a.b.c']);
    const wide = Object.fromEntries(
      Array.from({ length: 10_000 }, (_, index) => [`k${index}`, index]),
    );
    expect(assistantArgumentKeys(wide)).toHaveLength(MAX_FAILURE_ARGUMENT_KEYS);
    const long = { list: Array.from({ length: MAX_ARGUMENT_KEY_NODES * 2 }, () => ({ x: 1 })) };
    expect(assistantArgumentKeys(long)).toEqual(['list', 'list[].x']);
  });

  it('makes trace ids from the turn and record id only', () => {
    expect(assistantTraceId('turn-1', 1)).toBe('tr-d9547b5545549a7d');
    expect(assistantTraceId(undefined, 0)).toBe('tr-d98372186c3d6247');
    expect(assistantTraceId('turn-1', 2)).not.toBe(assistantTraceId('turn-1', 1));
  });

  it('validates a record and its bounds', () => {
    const record: AssistantToolFailure = {
      id: 1,
      time: '2026-12-10T12:00:00Z',
      traceId: assistantTraceId('turn-1', 1),
      tool: 'transactions.set_label',
      kind: 'write',
      surface: 'chat',
      argumentKeys: ['transaction', 'label'],
      code: 'validation',
      detailsTruncated: false,
      detailsShown: false,
      localOnly: false,
      planPreview: false,
      scope: { workspaceId: 'ws-1', turn: 'turn-1' },
    };
    expect(assistantToolFailureSchema.safeParse(record).success).toBe(true);
    expect(
      assistantToolFailureSchema.safeParse({ ...record, argumentKeys: ['label=Rent'] }).success,
    ).toBe(false);
    expect(
      assistantToolFailureSchema.safeParse({
        ...record,
        argumentKeys: Array.from({ length: MAX_FAILURE_ARGUMENT_KEYS + 1 }, (_, i) => `k${i}`),
      }).success,
    ).toBe(false);
    expect(
      assistantToolFailureSchema.safeParse({ ...record, tool: ASSISTANT_UNKNOWN_TOOL }).success,
    ).toBe(true);
  });
});
