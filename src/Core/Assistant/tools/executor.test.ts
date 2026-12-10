import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  ASSISTANT_CONSENT_TIMEOUT_MS,
  ASSISTANT_TOOL_GATES,
  ASSISTANT_UNKNOWN_TOOL,
  MAX_TOOL_ARGUMENT_CHARS,
  assistantDigest,
  assistantToolFailureSchema,
  createAssistantPlan,
  assistantToolResultSchema,
  assistantToolWireName,
  createAssistantToolCatalog,
  defineAssistantTool,
  type AssistantConsentRecord,
  type AssistantJsonValue,
  type AssistantReadGrant,
  type AssistantToolCall,
  type AssistantToolDefinition,
  type AssistantToolResult,
} from './contracts';
import {
  ASSISTANT_DIGEST_HANDLE_PATTERN,
  AssistantToolError,
  assistantToolResultFloor,
  createAssistantDigestHandles,
  createAssistantToolExecutor,
  validateAssistantSchemaValue,
  validateAssistantToolArguments,
  type AssistantCallConsentRequest,
  type AssistantConsentPort,
  type AssistantToolRegistry,
  type AssistantToolRunOutput,
  type AssistantToolTurn,
} from './executor';
import { createAssistantToolFailureStore } from './failures';

// Ported from Kassiber's `crates/ai/tests/fences.rs`: every gate is checked over a fake registry
// that counts every run. A refused call must never reach the tool.

const project = (result: unknown): AssistantJsonValue => result as AssistantJsonValue;

const status = defineAssistantTool({
  name: 'core.status',
  area: 'core',
  description: 'Counts of wallets and transactions.',
  parameters: z.strictObject({}),
  kind: 'read',
  egresses: false,
  reversible: false,
  onceOnly: false,
  tiers: ['local', 'tee', 'cloud'],
  summary: 'Read the status',
  project,
});

const listTransactions = defineAssistantTool({
  name: 'transactions.list',
  area: 'transactions',
  description: 'Lists transactions.',
  parameters: z.strictObject({
    direction: z.enum(['in', 'out']).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }),
  kind: 'read',
  egresses: false,
  reversible: false,
  onceOnly: false,
  tiers: ['local', 'tee', 'cloud'],
  summary: 'List transactions',
  project,
});

const priceLookup = defineAssistantTool({
  name: 'core.fetch_price',
  area: 'core',
  description: 'Asks the price service for one day.',
  parameters: z.strictObject({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  kind: 'read',
  egresses: true,
  reversible: false,
  onceOnly: false,
  tiers: ['local', 'tee', 'cloud'],
  summary: 'Fetch a price',
  project,
});

const clusterScan = defineAssistantTool({
  name: 'analysis.cluster_scan',
  area: 'analysis',
  description: 'Scans co-spent inputs.',
  parameters: z.strictObject({}),
  kind: 'read',
  egresses: false,
  reversible: false,
  onceOnly: false,
  tiers: ['local'],
  summary: 'Scan clusters',
  project,
});

const setLabel = defineAssistantTool({
  name: 'transactions.set_label',
  area: 'transactions',
  description: 'Sets the label of one transaction.',
  parameters: z.strictObject({
    transaction: z.string().regex(/^T\d+$/),
    label: z.string().max(200),
  }),
  kind: 'write',
  egresses: false,
  reversible: true,
  onceOnly: false,
  tiers: ['local', 'tee', 'cloud'],
  summary: 'Set a transaction label',
  describeCall: (args) => `Label ${args.transaction}`,
  project,
});

const deleteView = defineAssistantTool({
  name: 'core.delete_note',
  area: 'core',
  description: 'Deletes a note.',
  parameters: z.strictObject({ note: z.string().max(64) }),
  kind: 'write',
  egresses: false,
  reversible: false,
  onceOnly: false,
  tiers: ['local', 'tee', 'cloud'],
  summary: 'Delete a note',
  project,
});

const applyPlan = defineAssistantTool({
  name: 'imports.apply_plan',
  area: 'imports',
  description: 'Applies a computed import plan.',
  parameters: z.strictObject({ plan: z.string().regex(/^[a-z0-9-]{1,64}$/) }),
  kind: 'write',
  egresses: false,
  reversible: true,
  onceOnly: true,
  tiers: ['local', 'tee', 'cloud'],
  summary: 'Apply an import plan',
  project,
});

const ALL = [status, listTransactions, priceLookup, clusterScan, setLabel, deleteView, applyPlan];
const WRITES = ALL.filter((tool) => tool.kind === 'write');
const writeArgs = (tool: AssistantToolDefinition): Record<string, AssistantJsonValue> =>
  tool === setLabel
    ? { transaction: 'T1', label: 'x' }
    : tool === deleteView
      ? { note: 'n1' }
      : { plan: 'p-1' };
const wire = (...tools: AssistantToolDefinition[]) =>
  tools.map((tool) => assistantToolWireName(tool.name));

interface Fake extends AssistantToolRegistry {
  runs: string[];
  payload: unknown;
  output?: Partial<AssistantToolRunOutput>;
  error?: unknown;
}

function fakeRegistry(): Fake {
  const catalog = createAssistantToolCatalog(ALL);
  const fake: Fake = {
    runs: [],
    payload: { ok: 1 },
    get: (name) => catalog.get(name),
    async run(tool) {
      fake.runs.push(tool.name);
      if (fake.error !== undefined) throw fake.error;
      return { result: fake.payload, ...fake.output };
    },
  };
  return fake;
}

const call = (
  name: string,
  args: Record<string, AssistantJsonValue> = {},
  callId = 'call_1',
): AssistantToolCall => ({ callId, name, arguments: args });

const turn = (overrides: Partial<AssistantToolTurn> = {}): AssistantToolTurn => ({
  tier: 'local',
  surface: 'chat',
  advertised: wire(...ALL),
  mayProposeChanges: true,
  scope: { workspaceId: 'w1', turn: 'turn-1' },
  ...overrides,
});

/** A synthetic local path, assembled so no home path is written out in the source. */
const LOCAL_DIR = ['', 'Users', 'alice'].join('/');

const reason = (result: AssistantToolResult) => (result.ok ? undefined : result.reason);

const TIME = '2026-12-10T10:00:00.000Z';

/** A consent queue that answers every call with `answer(request)` and counts the asks. */
function consentPort(
  answer: (request: AssistantCallConsentRequest) => Partial<AssistantConsentRecord> = () => ({}),
  grants: AssistantReadGrant[] = [],
  grantAnswer: AssistantReadGrant | 'deny' | 'timeout' | 'cancelled' | 'own' = 'own',
): AssistantConsentPort & { asks: AssistantCallConsentRequest[]; grantAsks: number } {
  const port = {
    asks: [] as AssistantCallConsentRequest[],
    grantAsks: 0,
    async askCall(request: AssistantCallConsentRequest) {
      port.asks.push(request);
      return {
        callId: request.call.callId,
        tool: request.tool.name,
        consentClass: request.consentClass,
        decision: 'allow-once' as const,
        requestedAt: request.requestedAt,
        decidedAt: TIME,
        argumentsDigest: assistantDigest(request.call.arguments),
        ...(request.planDigest === undefined ? {} : { planDigest: request.planDigest }),
        ...answer(request),
      };
    },
    readGrants: () => grants,
    async askReadGrant(request: {
      tool: AssistantToolDefinition;
      chat: { chatId: string; providerId: string };
      tier: 'tee' | 'cloud';
    }) {
      port.grantAsks += 1;
      if (grantAnswer !== 'own') return grantAnswer;
      const grant: AssistantReadGrant = {
        ...request.chat,
        tier: request.tier,
        area: request.tool.area,
        grantedAt: TIME,
      };
      grants.push(grant);
      return grant;
    },
  };
  return port;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('assistant tool executor: fences (Kassiber tests/fences.rs)', () => {
  it('runs only tools advertised this turn', async () => {
    const fake = fakeRegistry();
    const executor = createAssistantToolExecutor(fake, turn({ advertised: wire(status) }));
    const denied = await executor.execute(call('transactions_list'));
    expect(reason(denied)).toBe('tool_not_advertised');
    expect(fake.runs).toEqual([]);
    const advertised = await executor.execute(call('core_status', {}, 'call_2'));
    expect(advertised.ok).toBe(true);
    // The dotted catalogue name is the same tool.
    expect((await executor.execute(call('core.status', {}, 'call_3'))).ok).toBe(true);
    expect(fake.runs).toEqual(['core.status', 'core.status']);
  });

  it('refuses chat and auto-read calls without an advertised list; a direct caller keeps the catalogue', async () => {
    for (const surface of ['chat', 'auto-read'] as const) {
      const fake = fakeRegistry();
      const result = await createAssistantToolExecutor(
        fake,
        turn({ surface, advertised: undefined }),
      ).execute(call('core.status'));
      expect(reason(result)).toBe('tool_not_advertised');
      expect(fake.runs).toEqual([]);
    }
    const fake = fakeRegistry();
    const direct = await createAssistantToolExecutor(
      fake,
      turn({ surface: 'direct', advertised: undefined }),
    ).execute(call('core.status'));
    expect(direct.ok).toBe(true);
    expect(fake.runs).toEqual(['core.status']);
  });

  it('never lets unknown tools, writes or egress reach an auto-read', async () => {
    const fake = fakeRegistry();
    const executor = createAssistantToolExecutor(fake, turn({ surface: 'auto-read' }));
    const names = [
      'transactions.set_label',
      'core_delete_note',
      'core.fetch_price',
      'nonexistent',
      '',
    ];
    for (const [index, name] of names.entries()) {
      const result = await executor.execute(call(name, {}, `call_${index}`));
      expect(reason(result), name).toBe('tool_not_allowed');
    }
    expect(fake.runs).toEqual([]);
  });

  it('refuses unknown names in a chat with the unknown-tool name', async () => {
    const fake = fakeRegistry();
    const result = await createAssistantToolExecutor(fake, turn()).execute(call('shell.exec'));
    expect(result).toMatchObject({
      ok: false,
      tool: ASSISTANT_UNKNOWN_TOOL,
      reason: 'tool_not_allowed',
    });
    expect(fake.runs).toEqual([]);
  });

  it('runs an egressing read only with a consent bound to the call', async () => {
    const args = { day: '2026-01-01' };
    // No consent queue at all.
    let fake = fakeRegistry();
    let result = await createAssistantToolExecutor(fake, turn()).execute(
      call('core.fetch_price', args),
    );
    expect(reason(result)).toBe('consent_required');
    // A consent for another call does not authorise this one.
    fake = fakeRegistry();
    result = await createAssistantToolExecutor(
      fake,
      turn({ consent: consentPort(() => ({ callId: 'call_2' })) }),
    ).execute(call('core.fetch_price', args));
    expect(reason(result)).toBe('consent_required');
    // Nor a consent for other arguments, another tool or another class.
    for (const other of [
      { argumentsDigest: assistantDigest({ day: '2026-01-02' }) },
      { tool: 'core.status' },
      { consentClass: 'once-only' as const },
    ]) {
      result = await createAssistantToolExecutor(
        fake,
        turn({ consent: consentPort(() => other) }),
      ).execute(call('core.fetch_price', args));
      expect(reason(result), JSON.stringify(other)).toBe('consent_required');
    }
    expect(fake.runs).toEqual([]);
    // A bound consent runs it, on every tier.
    for (const tier of ['local', 'tee', 'cloud'] as const) {
      const port = consentPort();
      result = await createAssistantToolExecutor(
        fake,
        turn({ tier, consent: port, chat: { chatId: 'chat-1', providerId: 'p1' } }),
      ).execute(call('core.fetch_price', args));
      expect(result.ok, tier).toBe(true);
      expect(port.asks).toHaveLength(1);
      expect(port.grantAsks).toBe(0);
    }
    expect(fake.runs).toHaveLength(3);
  });

  it('refuses tools outside their tiers (the on-device gate) before anything else runs', async () => {
    for (const tier of ['tee', 'cloud'] as const) {
      const fake = fakeRegistry();
      const port = consentPort();
      const result = await createAssistantToolExecutor(
        fake,
        turn({ tier, consent: port, chat: { chatId: 'chat-1', providerId: 'p1' } }),
      ).execute(call('analysis.cluster_scan'));
      expect(reason(result)).toBe('tier_restricted');
      expect(fake.runs).toEqual([]);
      expect(port.grantAsks).toBe(0);
    }
    const fake = fakeRegistry();
    expect(
      (await createAssistantToolExecutor(fake, turn()).execute(call('analysis.cluster_scan'))).ok,
    ).toBe(true);
  });

  it('passes every result through the floor before it leaves the executor', async () => {
    const fake = fakeRegistry();
    fake.payload = {
      note: `see https://private.example/x?token=a and ${LOCAL_DIR}/tax/file.pdf`,
      api_token: 'sk-abcdef123456',
      debug: 'Traceback',
      descriptor: 'wpkh(xpub...)',
      text: `key xpub${'A'.repeat(107)} and Bearer abc.def and sk-live_0123456789`,
      nested: [{ walletPassword: 'hunter2', fileName: 'export.csv' }],
    };
    const result = await createAssistantToolExecutor(fake, turn()).execute(call('core.status'));
    const output = JSON.stringify(result);
    for (const leaked of [
      'private.example',
      LOCAL_DIR,
      'sk-abcdef',
      'Traceback',
      'xpub',
      'abc.def',
      'sk-live',
      'hunter2',
      'export.csv',
    ])
      expect(output, leaked).not.toContain(leaked);
    expect(output).toContain('see [removed]');
  });

  it('withholds a result holding a transaction ID from a remote provider', async () => {
    const txid = 'ab'.repeat(32);
    const chat = { chatId: 'chat-1', providerId: 'p1' };
    let fake = fakeRegistry();
    fake.payload = { txid };
    const read = await createAssistantToolExecutor(
      fake,
      turn({ tier: 'cloud', chat, consent: consentPort() }),
    ).execute(call('core.status'));
    expect(reason(read)).toBe('tool_error');
    expect(JSON.stringify(read)).not.toContain(txid);
    // A write that ran still reports that it ran, without the result.
    fake = fakeRegistry();
    fake.payload = { txid };
    const written = await createAssistantToolExecutor(
      fake,
      turn({ tier: 'cloud', chat, consent: consentPort() }),
    ).execute(call('transactions.set_label', { transaction: 'T1', label: 'x' }));
    expect(written).toMatchObject({ ok: true, data: null });
    // The local tier keeps real IDs.
    fake = fakeRegistry();
    fake.payload = { txid };
    const local = await createAssistantToolExecutor(fake, turn()).execute(call('core.status'));
    expect(local).toMatchObject({ ok: true, data: { txid } });
  });

  it('never remembers a once-only consent', async () => {
    const fake = fakeRegistry();
    const port = consentPort();
    const executor = createAssistantToolExecutor(fake, turn({ consent: port }));
    for (const callId of ['c1', 'c2']) {
      const result = await executor.execute(call('imports.apply_plan', { plan: 'p-1' }, callId));
      expect(result.ok).toBe(true);
    }
    expect(port.asks.map((ask) => [ask.call.callId, ask.consentClass])).toEqual([
      ['c1', 'once-only'],
      ['c2', 'once-only'],
    ]);
    // A per-call record cannot stand in for a once-only one.
    const downgraded = await createAssistantToolExecutor(
      fake,
      turn({ consent: consentPort(() => ({ consentClass: 'per-call' })) }),
    ).execute(call('imports.apply_plan', { plan: 'p-1' }, 'c3'));
    expect(reason(downgraded)).toBe('consent_required');
    expect(fake.runs).toEqual(['imports.apply_plan', 'imports.apply_plan']);
  });

  it('ends a consent wait on decision, cancel or timeout, and runs nothing', async () => {
    const args = { transaction: 'T1', label: 'x' };
    const store = createAssistantToolFailureStore();
    let fake = fakeRegistry();
    const denied = await createAssistantToolExecutor(
      fake,
      turn({ failures: store, consent: consentPort(() => ({ decision: 'deny' })) }),
    ).execute(call('transactions.set_label', args));
    expect(reason(denied)).toBe('user_denied');

    const controller = new AbortController();
    controller.abort();
    const cancelled = await createAssistantToolExecutor(
      fake,
      turn({ failures: store, consent: consentPort(), signal: controller.signal }),
    ).execute(call('transactions.set_label', args));
    expect(reason(cancelled)).toBe('cancelled');

    vi.useFakeTimers();
    const never: AssistantConsentPort = {
      askCall: (_request, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error('closed'))),
        ),
      readGrants: () => [],
      askReadGrant: () => new Promise(() => {}),
    };
    const pending = createAssistantToolExecutor(
      fake,
      turn({ failures: store, consent: never }),
    ).execute(call('transactions.set_label', args));
    await vi.advanceTimersByTimeAsync(ASSISTANT_CONSENT_TIMEOUT_MS - 1);
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(reason(await pending)).toBe('consent_timeout');
    vi.useRealTimers();

    // Cancelling while the card is open.
    fake = fakeRegistry();
    const live = new AbortController();
    const waiting = createAssistantToolExecutor(
      fake,
      turn({ consent: never, signal: live.signal }),
    ).execute(call('transactions.set_label', args));
    live.abort();
    expect(reason(await waiting)).toBe('cancelled');

    expect(fake.runs).toEqual([]);
    expect(ASSISTANT_CONSENT_TIMEOUT_MS).toBe(300_000);
    // A user's decision is not a failure.
    expect(store.lastId()).toBe(0);
  });

  it('runs every write only with a consent bound to the call', async () => {
    for (const tool of WRITES) {
      const fake = fakeRegistry();
      const args = writeArgs(tool);
      for (const consent of [
        undefined,
        consentPort(() => ({ callId: 'call_2' })),
        consentPort(() => ({ decision: 'deny', callId: 'call_2' })),
        consentPort(() => ({ argumentsDigest: '0'.repeat(64) })),
        consentPort(() => ({ decidedAt: 'not a time' })),
      ]) {
        const result = await createAssistantToolExecutor(
          fake,
          turn(consent === undefined ? {} : { consent }),
        ).execute(call(tool.name, args));
        expect(reason(result), tool.name).toBe('consent_required');
      }
      expect(fake.runs, tool.name).toEqual([]);
    }
  });

  it('runs a write only when advertised this turn', async () => {
    const fake = fakeRegistry();
    const port = consentPort();
    const executor = createAssistantToolExecutor(
      fake,
      turn({ advertised: wire(setLabel), consent: port }),
    );
    const denied = await executor.execute(call('core_delete_note', { note: 'n' }));
    expect(reason(denied)).toBe('tool_not_advertised');
    expect(port.asks).toEqual([]);
    const allowed = await executor.execute(
      call('transactions_set_label', { transaction: 'T1', label: 'x' }, 'call_2'),
    );
    expect(allowed.ok).toBe(true);
    expect(fake.runs).toEqual(['transactions.set_label']);
    // The card's line is computed by the program from the validated arguments.
    expect(port.asks[0]).toMatchObject({ line: 'Label T1', consentClass: 'per-call' });
  });

  it('refuses every write while the assistant may only read, without asking', async () => {
    for (const tool of WRITES) {
      const fake = fakeRegistry();
      const port = consentPort();
      const args = writeArgs(tool);
      const result = await createAssistantToolExecutor(
        fake,
        turn({ mayProposeChanges: false, consent: port }),
      ).execute(call(tool.name, args));
      expect(reason(result), tool.name).toBe('read_only');
      expect(port.asks).toEqual([]);
      expect(fake.runs).toEqual([]);
    }
  });

  it('names the undo step of a reversible write only', async () => {
    const fake = fakeRegistry();
    const undo = { tool: 'core.undo_last_change', arguments: {}, step: 'step-9' };
    fake.output = { undo };
    const executor = createAssistantToolExecutor(fake, turn({ consent: consentPort() }));
    const labelled = await executor.execute(
      call('transactions.set_label', { transaction: 'T1', label: 'x' }),
    );
    expect(labelled).toMatchObject({ ok: true, undo });
    const deleted = await executor.execute(call('core.delete_note', { note: 'n' }, 'call_2'));
    expect(deleted.ok).toBe(true);
    expect(deleted.ok && deleted.undo).toBeUndefined();
  });

  it('passes write results through the floor', async () => {
    const fake = fakeRegistry();
    fake.payload = {
      note: `see https://private.example/x and ${LOCAL_DIR}/file.pdf`,
      api_token: 'sk-abcdef123456',
    };
    const result = await createAssistantToolExecutor(
      fake,
      turn({ consent: consentPort() }),
    ).execute(call('transactions.set_label', { transaction: 'T1', label: 'x' }));
    const output = JSON.stringify(result);
    for (const leaked of ['private.example', LOCAL_DIR, 'sk-abcdef'])
      expect(output).not.toContain(leaked);
  });
});

describe('assistant tool executor: gate order', () => {
  it('lists the gates in the order the executor runs them', () => {
    expect(ASSISTANT_TOOL_GATES).toEqual([
      'parse',
      'catalog',
      'tier',
      'advertised',
      'arguments',
      'grant',
      'consent',
    ]);
  });

  it('refuses with the first failing gate', async () => {
    const port = consentPort();
    const fake = fakeRegistry();
    const executor = createAssistantToolExecutor(
      fake,
      turn({
        tier: 'cloud',
        advertised: wire(status, setLabel),
        mayProposeChanges: false,
        consent: port,
        chat: { chatId: 'c', providerId: 'p' },
      }),
    );
    // Argument error before an unknown name.
    expect(
      reason(
        await executor.execute({
          ...call('nonexistent', {}, 'a1'),
          argumentError: 'invalid_arguments',
        }),
      ),
    ).toBe('invalid_arguments');
    // Unknown before tier.
    expect(reason(await executor.execute(call('nonexistent', {}, 'a2')))).toBe('tool_not_allowed');
    // Tier before advertised.
    expect(reason(await executor.execute(call('analysis.cluster_scan', {}, 'a3')))).toBe(
      'tier_restricted',
    );
    // Advertised before arguments.
    expect(reason(await executor.execute(call('transactions.list', { bogus: 1 }, 'a4')))).toBe(
      'tool_not_advertised',
    );
    // Arguments before the grant setting.
    expect(
      reason(await executor.execute(call('transactions.set_label', { transaction: 'x' }, 'a5'))),
    ).toBe('validation');
    // The grant setting before consent.
    expect(
      reason(
        await executor.execute(
          call('transactions.set_label', { transaction: 'T1', label: 'x' }, 'a6'),
        ),
      ),
    ).toBe('read_only');
    expect(port.asks).toEqual([]);
    expect(port.grantAsks).toBe(0);
    expect(fake.runs).toEqual([]);
  });

  it('never asks the user about a call that fails validation', async () => {
    const fake = fakeRegistry();
    const port = consentPort();
    const executor = createAssistantToolExecutor(fake, turn({ consent: port }));
    const result = await executor.execute(
      call('transactions.set_label', { transaction: 'T1', label: 'x', extra: 'y' }),
    );
    expect(reason(result)).toBe('validation');
    expect(port.asks).toEqual([]);
    expect(fake.runs).toEqual([]);
  });

  it('refuses malformed calls and repeated call ids', async () => {
    const fake = fakeRegistry();
    const executor = createAssistantToolExecutor(fake, turn());
    const malformed = await executor.execute({ callId: '', name: 'core.status', arguments: {} });
    expect(reason(malformed)).toBe('invalid_tool_call');
    const notObject = await executor.execute({
      callId: 'x',
      name: 'core.status',
      arguments: [] as never,
    });
    expect(reason(notObject)).toBe('invalid_tool_call');
    expect((await executor.execute(call('core.status', {}, 'same'))).ok).toBe(true);
    expect(reason(await executor.execute(call('core.status', {}, 'same')))).toBe(
      'duplicate_tool_call_id',
    );
    expect(fake.runs).toEqual(['core.status']);
  });

  it('produces results that pass the result schema', async () => {
    const fake = fakeRegistry();
    const executor = createAssistantToolExecutor(
      fake,
      turn({ failures: createAssistantToolFailureStore() }),
    );
    const results = [
      await executor.execute(call('core.status', {}, 'r1')),
      await executor.execute(call('nonexistent', {}, 'r2')),
      await executor.execute(call('transactions.list', { direction: 'up' }, 'r3')),
      await executor.execute(
        call('transactions.set_label', { transaction: 'T1', label: 'x' }, 'r4'),
      ),
    ];
    for (const result of results)
      expect(assistantToolResultSchema.safeParse(result).success, JSON.stringify(result)).toBe(
        true,
      );
  });
});

describe('assistant tool executor: read consent on remote tiers (P2)', () => {
  const chat = { chatId: 'chat-1', providerId: 'p1' };

  it('never asks for reads on the local tier', async () => {
    const fake = fakeRegistry();
    const port = consentPort();
    const result = await createAssistantToolExecutor(fake, turn({ consent: port })).execute(
      call('transactions.list'),
    );
    expect(result.ok).toBe(true);
    expect(port.grantAsks).toBe(0);
  });

  it('asks once per chat and area, then runs reads of that area without asking', async () => {
    for (const tier of ['tee', 'cloud'] as const) {
      const fake = fakeRegistry();
      const port = consentPort();
      const executor = createAssistantToolExecutor(fake, turn({ tier, chat, consent: port }));
      expect((await executor.execute(call('transactions.list', {}, 'r1'))).ok).toBe(true);
      expect((await executor.execute(call('transactions.list', { limit: 5 }, 'r2'))).ok).toBe(true);
      expect(port.grantAsks).toBe(1);
      // Another area asks again.
      expect((await executor.execute(call('core.status', {}, 'r3'))).ok).toBe(true);
      expect(port.grantAsks).toBe(2);
      expect(port.asks).toEqual([]);
      expect(fake.runs).toHaveLength(3);
    }
  });

  it('refuses without a chat, without a queue, or on a negative answer', async () => {
    const fake = fakeRegistry();
    expect(
      reason(
        await createAssistantToolExecutor(
          fake,
          turn({ tier: 'cloud', consent: consentPort() }),
        ).execute(call('core.status')),
      ),
    ).toBe('consent_required');
    expect(
      reason(
        await createAssistantToolExecutor(fake, turn({ tier: 'cloud', chat })).execute(
          call('core.status'),
        ),
      ),
    ).toBe('consent_required');
    for (const [answer, expected] of [
      ['deny', 'user_denied'],
      ['timeout', 'consent_timeout'],
      ['cancelled', 'cancelled'],
    ] as const) {
      const result = await createAssistantToolExecutor(
        fake,
        turn({ tier: 'tee', chat, consent: consentPort(undefined, [], answer) }),
      ).execute(call('core.status'));
      expect(reason(result)).toBe(expected);
    }
    expect(fake.runs).toEqual([]);
  });

  it('does not accept a grant of another chat, provider, tier or area', async () => {
    const base: AssistantReadGrant = {
      chatId: 'chat-1',
      providerId: 'p1',
      tier: 'cloud',
      area: 'core',
      grantedAt: TIME,
    };
    for (const other of [
      { chatId: 'chat-2' },
      { providerId: 'p2' },
      { tier: 'tee' as const },
      { area: 'transactions' as const },
    ]) {
      const fake = fakeRegistry();
      // Held already, and also what the queue answers: neither lets the call run.
      const wrong = { ...base, ...other };
      const result = await createAssistantToolExecutor(
        fake,
        turn({ tier: 'cloud', chat, consent: consentPort(undefined, [wrong], wrong) }),
      ).execute(call('core.status'));
      expect(reason(result), JSON.stringify(other)).toBe('consent_required');
      expect(fake.runs).toEqual([]);
    }
  });

  it('never lets a read grant cover a write', async () => {
    const fake = fakeRegistry();
    const grants: AssistantReadGrant[] = [
      { chatId: 'chat-1', providerId: 'p1', tier: 'cloud', area: 'transactions', grantedAt: TIME },
    ];
    const port = consentPort(() => ({ decision: 'deny' }), grants);
    const result = await createAssistantToolExecutor(
      fake,
      turn({ tier: 'cloud', chat, consent: port }),
    ).execute(call('transactions.set_label', { transaction: 'T1', label: 'x' }));
    expect(reason(result)).toBe('user_denied');
    expect(port.asks).toHaveLength(1);
    expect(fake.runs).toEqual([]);
  });
});

describe('assistant tool executor: tool errors and failure records', () => {
  it('maps a tool error to its code, floored message and hint, with a trace id', async () => {
    const fake = fakeRegistry();
    const store = createAssistantToolFailureStore();
    fake.error = new AssistantToolError(
      'label_too_long',
      'See https://example.org/help for limits.',
      {
        hint: 'Use at most 200 characters.',
        details: { reason: 'too_long', label: 'secret label' },
      },
    );
    const result = await createAssistantToolExecutor(
      fake,
      turn({ failures: store, consent: consentPort() }),
    ).execute(call('transactions.set_label', { transaction: 'T1', label: 'Pw9Leak' }));
    expect(result).toMatchObject({
      ok: false,
      reason: 'label_too_long',
      hint: 'Use at most 200 characters.',
    });
    expect(result.ok || result.message).toBe('See [removed] for limits.');
    // Details of a code outside the allowlist stay in the record.
    expect(result.ok || result.details).toBeUndefined();
    const traceId = result.ok ? undefined : result.traceId;
    expect(traceId).toMatch(/^tr-[0-9a-f]{16}$/);
    const [record] = store.after(0).records;
    expect(record).toMatchObject({
      traceId,
      code: 'label_too_long',
      argumentKeys: ['transaction', 'label'],
      detailsShown: false,
      details: { reason: 'too_long' },
    });
    expect(JSON.stringify(record)).not.toContain('Pw9Leak');
    expect(assistantToolFailureSchema.safeParse(record).success).toBe(true);
  });

  it('shows details of allowlisted codes and adds the replan remediation to a stale plan', async () => {
    const fake = fakeRegistry();
    fake.error = new AssistantToolError('plan_stale', 'The workspace changed.', {
      details: { stale_reason: 'revision-changed' },
    });
    const result = await createAssistantToolExecutor(
      fake,
      turn({ consent: consentPort() }),
    ).execute(call('imports.apply_plan', { plan: 'p-1' }));
    expect(result).toMatchObject({
      ok: false,
      reason: 'plan_stale',
      details: { stale_reason: 'revision-changed' },
      remediation: { action: 'replan', userOnly: false },
    });
    expect(assistantToolResultSchema.safeParse(result).success).toBe(true);
  });

  it('never shows the text of an unexpected error', async () => {
    const fake = fakeRegistry();
    fake.error = new Error(`${LOCAL_DIR}/workspace.db is locked`);
    const result = await createAssistantToolExecutor(fake, turn()).execute(call('core.status'));
    expect(result).toMatchObject({
      ok: false,
      reason: 'tool_error',
      message: 'The tool failed unexpectedly.',
    });
    expect(JSON.stringify(result)).not.toContain('alice');
  });

  it('records refusals with key paths only, and plan previews that cannot be applied', async () => {
    const fake = fakeRegistry();
    const store = createAssistantToolFailureStore();
    const executor = createAssistantToolExecutor(
      fake,
      turn({ failures: store, advertised: wire(status, applyPlan) }),
    );
    const refused = await executor.execute(call('transactions.list', { direction: 'Pw9Leak' }));
    expect(refused.ok || refused.traceId).toMatch(/^tr-/);
    fake.output = {
      planFailure: {
        code: 'plan_leaves_rows_open',
        hint: 'Read the rows again.',
        details: { issues: ['row_open'] },
      },
    };
    const preview = await executor.execute(call('core.status', {}, 'call_2'));
    expect(preview.ok).toBe(true);
    const records = store.after(0).records;
    expect(records.map((record) => [record.code, record.planPreview])).toEqual([
      ['tool_not_advertised', false],
      ['plan_leaves_rows_open', true],
    ]);
    expect(records[0]?.argumentKeys).toEqual(['direction']);
    expect(JSON.stringify(records)).not.toContain('Pw9Leak');
    for (const record of records)
      expect(assistantToolFailureSchema.safeParse(record).success).toBe(true);
  });
});

describe('assistant tool arguments (Kassiber validate.rs)', () => {
  const schema = {
    type: 'object',
    properties: {
      mode: { type: 'string', enum: ['a', 'b'], pattern: '^z' },
      code: { type: 'string', pattern: '^[A-Z]{3}$' },
      items: {
        type: 'array',
        items: { type: 'integer', minimum: 1 },
        maxItems: 2,
        uniqueItems: true,
      },
    },
    required: ['mode'],
    additionalProperties: false,
  };
  const failure = (value: unknown) => {
    try {
      validateAssistantSchemaValue(value, schema, 'tool');
      return undefined;
    } catch (error) {
      return (error as Error).message;
    }
  };

  it('checks required fields before unknown fields', () => {
    expect(failure({ extra: 1 })).toBe('Tool argument tool is missing required fields.');
    expect(failure({ mode: 'a', extra: 1 })).toBe(
      'Tool argument tool received unsupported fields.',
    );
  });

  it('checks unknown fields before any field of its own', () => {
    expect(failure({ mode: 'c', extra: 1 })).toBe(
      'Tool argument tool received unsupported fields.',
    );
  });

  it('checks the type, then the enum, then the pattern', () => {
    expect(failure({ mode: 1 })).toBe('Tool argument tool.mode has the wrong type.');
    expect(failure({ mode: 'c' })).toBe('Tool argument tool.mode is unsupported.');
    // `a` is allowed by the enum, so the pattern decides.
    expect(failure({ mode: 'a' })).toBe(
      'Tool argument tool.mode does not match its required format.',
    );
  });

  it('searches patterns unanchored, as Kassiber does', () => {
    const loose = { type: 'string', pattern: 'b' };
    expect(() => validateAssistantSchemaValue('abc', loose, 'x')).not.toThrow();
  });

  it('checks list bounds, duplicates and items with their index', () => {
    const lists = { type: 'object', properties: schema.properties, additionalProperties: false };
    const check = (items: unknown) => {
      try {
        validateAssistantSchemaValue({ items }, lists, 'tool');
        return undefined;
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(check([1, 2, 3])).toBe('Tool argument tool.items has too many items.');
    expect(check([1, 1])).toBe('Tool argument tool.items contains duplicate items.');
    expect(check([1, 0])).toBe('Tool argument tool.items[1] is below its minimum.');
    expect(check([1.5])).toBe('Tool argument tool.items[0] has the wrong type.');
  });

  it('bounds the size and the nesting of arguments', () => {
    const big = { transaction: 'T1', label: 'x'.repeat(MAX_TOOL_ARGUMENT_CHARS) };
    expect(() => validateAssistantToolArguments(setLabel, big)).toThrow(
      'Tool arguments are too large.',
    );
    let deep: Record<string, unknown> = {};
    const nested = { type: 'object', additionalProperties: {} as Record<string, unknown> };
    let node = nested;
    for (let depth = 0; depth < 20; depth += 1) {
      deep = { a: deep };
      const child = { type: 'object', additionalProperties: {} as Record<string, unknown> };
      node.additionalProperties = child;
      node = child;
    }
    expect(() => validateAssistantSchemaValue(deep, nested, 'x')).toThrow('nested too deeply');
  });

  it('returns the parsed arguments and applies the zod refinements after the JSON schema', () => {
    const refined = defineAssistantTool({
      name: 'core.refined',
      area: 'core',
      description: 'A range read.',
      kind: 'read',
      egresses: false,
      reversible: false,
      onceOnly: false,
      tiers: ['local'],
      summary: 'Read a range',
      project,
      parameters: z
        .strictObject({
          from: z.number().int(),
          to: z.number().int(),
        })
        .refine((value) => value.from <= value.to, { path: ['to'] }),
    });
    expect(validateAssistantToolArguments(refined, { from: 1, to: 2 })).toEqual({ from: 1, to: 2 });
    expect(() => validateAssistantToolArguments(refined, { from: 3, to: 2 })).toThrow(
      'Tool argument core.refined.to is invalid.',
    );
  });
});

describe('assistant tool result floor', () => {
  it('blanks secret fields, drops debug fields and scrubs text', () => {
    expect(
      assistantToolResultFloor({
        label: 'see https://a.example/b',
        path: 'C:\\Users\\x\\file.csv was read',
        route: '/transactions',
        rpcPassword: 'x',
        debug: 'y',
        list: ['ok', 'wpkh([d34db33f/84h/0h/0h]xpub/0/*)'],
      }),
    ).toEqual({
      label: 'see [removed]',
      path: '[removed] was read',
      route: '/transactions',
      rpcPassword: '[removed]',
      list: ['ok', '[removed]'],
    });
  });

  it('refuses values that are not plain JSON', () => {
    expect(() => assistantToolResultFloor({ when: new Date(0) })).toThrow(TypeError);
    expect(() => assistantToolResultFloor({ n: Number.NaN })).toThrow(TypeError);
  });
});

describe('assistant tool executor: refusals on remote tiers', () => {
  const chat = { chatId: 'chat-1', providerId: 'p1' };
  const txid = 'cd'.repeat(32);

  it('shows refusal details at id level and withholds a refusal holding a txid', async () => {
    for (const tier of ['tee', 'cloud'] as const) {
      const fake = fakeRegistry();
      const store = createAssistantToolFailureStore();
      fake.error = new AssistantToolError('ambiguous_reference', `Two rows match ${txid}.`, {
        hint: 'Name the transaction.',
        details: {
          reason: 'two_matches',
          candidates: [{ label: 'Salary from ACME', txid }],
        },
      });
      const result = await createAssistantToolExecutor(
        fake,
        turn({ tier, chat, consent: consentPort(), failures: store }),
      ).execute(call('core.status'));
      const output = JSON.stringify(result);
      expect(output, tier).not.toContain(txid);
      expect(output, tier).not.toContain('Salary');
      expect(result).toMatchObject({ ok: false, reason: 'ambiguous_reference' });
      expect(result.ok || result.message).toBe(
        'The tool refused the call; its text was withheld from this provider.',
      );
      expect(result.ok || result.details).toBeUndefined();
      expect(result.ok || result.hint).toBeUndefined();
      expect(assistantToolResultSchema.safeParse(result).success).toBe(true);
      expect(JSON.stringify(store.after(0).records)).not.toContain(txid);
    }
    // Without the txid, the id-level details are shown; the label is never shown.
    const fake = fakeRegistry();
    fake.error = new AssistantToolError('ambiguous_reference', 'Two rows match.', {
      details: { reason: 'two_matches', candidates: [{ label: 'Salary from ACME' }] },
    });
    const result = await createAssistantToolExecutor(
      fake,
      turn({ tier: 'cloud', chat, consent: consentPort() }),
    ).execute(call('core.status'));
    expect(result).toMatchObject({
      ok: false,
      message: 'Two rows match.',
      details: { reason: 'two_matches' },
    });
    expect(JSON.stringify(result)).not.toContain('Salary');
  });

  it('runs the tier redactor over refusals as over results', async () => {
    const redactor = {
      redact<T>(value: T) {
        return {
          value: JSON.parse(JSON.stringify(value).replaceAll('Alice', '[removed]')) as T,
          findings: [],
        };
      },
    };
    const fake = fakeRegistry();
    fake.error = new AssistantToolError('plan_stale', 'Alice changed the workspace.', {
      hint: 'Ask Alice.',
      details: { stale_reason: 'revision-changed' },
    });
    const result = await createAssistantToolExecutor(
      fake,
      turn({ tier: 'cloud', chat, consent: consentPort(), redactor }),
    ).execute(call('imports.apply_plan', { plan: 'p-1' }));
    expect(result).toMatchObject({
      ok: false,
      reason: 'plan_stale',
      message: '[removed] changed the workspace.',
      hint: 'Ask [removed].',
      details: { stale_reason: 'revision-changed' },
    });
    fake.error = undefined;
    fake.payload = { owner: 'Alice' };
    const read = await createAssistantToolExecutor(
      fake,
      turn({ tier: 'cloud', chat, consent: consentPort(), redactor }),
    ).execute(call('core.status'));
    expect(read).toMatchObject({ ok: true, data: { owner: '[removed]' } });
  });
});

describe('assistant tool executor: text with slashes', () => {
  const chat = { chatId: 'chat-1', providerId: 'p1' };
  const texts = [
    'Coffee / lunch / dinner',
    'Kraken / Binance / Bitstamp transfer',
    '50/50 split',
    'route /transactions/123',
  ];

  it('keeps ordinary text with slashes in results on every tier', async () => {
    for (const tier of ['local', 'tee', 'cloud'] as const) {
      const fake = fakeRegistry();
      fake.payload = { labels: texts };
      const result = await createAssistantToolExecutor(
        fake,
        turn({ tier, chat, consent: consentPort() }),
      ).execute(call('core.status'));
      expect(result, tier).toMatchObject({ ok: true, data: { labels: texts } });
    }
  });

  it('removes only the path itself, and keeps the text after it', () => {
    expect(
      assistantToolResultFloor([
        `read ${LOCAL_DIR}/tax/file.pdf / then sorted`,
        `${['', 'home', 'bob'].join('/')}/wallet.json and Coffee / lunch / dinner`,
        'D:\\Data\\John Smith\\export.csv was read',
        'open ~/notes.txt now',
        'see file:///tmp/x.json here',
      ]),
    ).toEqual([
      'read [removed] / then sorted',
      '[removed] and Coffee / lunch / dinner',
      '[removed] was read',
      'open [removed] now',
      'see [removed] here',
    ]);
  });

  it('shows the consent card exactly the arguments the write will use, on every tier', async () => {
    const label = 'Cold / Hot / see https://example.org/x';
    for (const tier of ['local', 'tee', 'cloud'] as const) {
      const fake = fakeRegistry();
      const ran: Record<string, unknown>[] = [];
      const run = fake.run.bind(fake);
      fake.run = async (tool, args, context) => {
        ran.push(args);
        return run(tool, args, context);
      };
      const port = consentPort();
      const result = await createAssistantToolExecutor(
        fake,
        turn({ tier, chat, consent: port }),
      ).execute(call('transactions.set_label', { transaction: 'T1', label }));
      expect(result.ok, tier).toBe(true);
      expect(port.asks[0]?.argumentsPreview, tier).toEqual({ transaction: 'T1', label });
      expect(port.asks[0]?.call.arguments, tier).toEqual({ transaction: 'T1', label });
      expect(ran, tier).toEqual([{ transaction: 'T1', label }]);
    }
  });
});

describe('assistant tool executor: plan handles', () => {
  const chat = { chatId: 'chat-1', providerId: 'p1' };

  const planImport = defineAssistantTool({
    name: 'imports.plan',
    area: 'imports',
    description: 'Computes an import plan.',
    parameters: z.strictObject({}),
    kind: 'read',
    egresses: false,
    reversible: false,
    onceOnly: false,
    tiers: ['local', 'tee', 'cloud'],
    summary: 'Plan an import',
    project,
  });

  const applyImport = defineAssistantTool({
    name: 'imports.apply',
    area: 'imports',
    description: 'Applies an import plan.',
    parameters: z.strictObject({ plan: z.string().regex(ASSISTANT_DIGEST_HANDLE_PATTERN) }),
    kind: 'write',
    egresses: false,
    reversible: true,
    onceOnly: true,
    tiers: ['local', 'tee', 'cloud'],
    summary: 'Apply an import plan',
    digestArguments: ['plan'],
    project,
  });

  const plan = createAssistantPlan({
    id: 'plan-1',
    tool: 'imports.apply',
    createdAt: TIME,
    body: { rows: 2 },
    binding: { workspaceId: 'w1', revision: 3 },
  });

  function planRegistry() {
    const catalog = createAssistantToolCatalog([planImport, applyImport]);
    const runs: { tool: string; args: Record<string, unknown> }[] = [];
    const registry: AssistantToolRegistry = {
      get: (name) => catalog.get(name),
      async run(tool, args) {
        runs.push({ tool: tool.name, args });
        return tool === planImport
          ? { result: { planId: plan.id, digest: plan.digest, rows: 2 }, plans: [plan] }
          : { result: { applied: args.plan } };
      },
    };
    return { registry, runs };
  }

  it('plans, then applies by handle on a remote tier; the model never sees the digest', async () => {
    for (const tier of ['local', 'tee', 'cloud'] as const) {
      const { registry, runs } = planRegistry();
      const port = consentPort();
      const handles = createAssistantDigestHandles();
      const settings = {
        tier,
        chat,
        consent: port,
        handles,
        advertised: wire(planImport, applyImport),
      };
      // The plan in one turn ...
      const planned = await createAssistantToolExecutor(registry, turn(settings)).execute(
        call('imports.plan'),
      );
      expect(planned, tier).toMatchObject({
        ok: true,
        data: { planId: 'plan-1', digest: 'P1', rows: 2 },
      });
      expect(JSON.stringify(planned)).not.toContain(plan.digest);
      // ... and the apply in the next, by the handle the model was shown.
      const applied = await createAssistantToolExecutor(registry, turn(settings)).execute(
        call('imports.apply', { plan: 'P1' }, 'call_2'),
      );
      expect(applied, tier).toMatchObject({ ok: true, data: { applied: 'P1' } });
      expect(JSON.stringify(applied)).not.toContain(plan.digest);
      expect(runs.at(-1), tier).toEqual({ tool: 'imports.apply', args: { plan: plan.digest } });
      expect(port.asks.at(-1)?.argumentsPreview).toEqual({ plan: plan.digest });
      expect(port.asks.at(-1)?.planDigest).toBe(plan.digest);
    }
  });

  it('refuses an unknown handle, and a consent not bound to the plan', async () => {
    const { registry, runs } = planRegistry();
    const port = consentPort();
    const handles = createAssistantDigestHandles();
    const settings = {
      tier: 'cloud' as const,
      chat,
      consent: port,
      handles,
      advertised: wire(planImport, applyImport),
    };
    const unknown = await createAssistantToolExecutor(registry, turn(settings)).execute(
      call('imports.apply', { plan: 'P1' }),
    );
    expect(reason(unknown)).toBe('validation');
    expect(port.asks).toHaveLength(0);
    await createAssistantToolExecutor(registry, turn(settings)).execute(
      call('imports.plan', {}, 'call_2'),
    );
    const unbound = await createAssistantToolExecutor(
      registry,
      turn({ ...settings, consent: consentPort(() => ({ planDigest: undefined })) }),
    ).execute(call('imports.apply', { plan: 'P1' }, 'call_3'));
    expect(reason(unbound)).toBe('consent_required');
    expect(runs.map((run) => run.tool)).toEqual(['imports.plan']);
  });

  it('shows other reported digests as 16 hex digits and maps them back', () => {
    const handles = createAssistantDigestHandles();
    const digest = assistantDigest({ a: 1 });
    const handle = handles.digest(digest);
    expect(handle).toBe(digest.slice(0, 16));
    expect(handles.shorten(`digest ${digest}`)).toBe(`digest ${handle}`);
    expect(handles.resolve(handle ?? '')).toEqual({ digest, plan: false });
    expect(handles.plan(plan)).toBe('P1');
    expect(handles.plan(plan)).toBe('P1');
  });

  it('accepts digest arguments only when they are parameters', () => {
    expect(() => defineAssistantTool({ ...applyImport, digestArguments: ['other'] })).toThrow(
      /digest arguments/,
    );
  });
});
