import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  MAX_FAILURE_ARGUMENT_KEYS,
  MAX_FAILURE_HINT_CHARS,
  MAX_FAILURE_RECORDS,
  assistantToolFailureSchema,
  defineAssistantTool,
  type AssistantToolDefinition,
} from './contracts';
import {
  assistantFailureForModel,
  assistantFailureViewer,
  assistantPublicToolName,
  assistantRecentFailures,
  createAssistantToolFailureStore,
  type AssistantFailureInput,
  type AssistantFailureScope,
} from './failures';

// Ported from the tests of Kassiber's `crates/ai/src/failures.rs`.

const read = defineAssistantTool({
  name: 'transactions.list',
  area: 'transactions',
  description: 'Lists transactions.',
  parameters: z.strictObject({ limit: z.number().int().optional() }),
  kind: 'read',
  egresses: false,
  reversible: false,
  onceOnly: false,
  tiers: ['local', 'tee', 'cloud'],
  summary: 'List transactions',
  project: () => null,
});

const localOnly = defineAssistantTool({
  ...read,
  name: 'analysis.cluster_scan',
  area: 'analysis',
  tiers: ['local'],
});

const scope = (turn?: string, session?: string, workspaceId = 'w1'): AssistantFailureScope => ({
  workspaceId,
  ...(turn === undefined ? {} : { turn }),
  ...(session === undefined ? {} : { session }),
});

const failure = (overrides: Partial<AssistantFailureInput> = {}): AssistantFailureInput => ({
  tool: read,
  arguments: { operations: [{ op: 'pair' }] },
  surface: 'chat',
  scope: scope('turn-1'),
  outcome: { kind: 'error', code: 'quantity_unresolved', hint: 'h', detailsShown: false },
  ...overrides,
});

const traces = (
  store: ReturnType<typeof createAssistantToolFailureStore>,
  workspaceId: string,
  viewer: Parameters<ReturnType<typeof createAssistantToolFailureStore>['visible']>[1],
) => store.visible(workspaceId, viewer).map((record) => record.traceId);

describe('assistant tool failure records', () => {
  it('keeps argument key paths and never their values', () => {
    const store = createAssistantToolFailureStore();
    store.record(
      failure({
        arguments: {
          operations: [{ op: 'pair', case_id: 'c-1', fields: { btc: '0.1' } }],
          expected_revision: 7,
          'bogus key!': 'Pw9Leak',
        },
      }),
    );
    const [record] = store.after(0).records;
    expect(record?.argumentKeys).toEqual([
      'operations',
      'operations[].op',
      'operations[].case_id',
      'operations[].fields',
      'operations[].fields.btc',
      'expected_revision',
      '[key]',
    ]);
    const text = JSON.stringify(record);
    for (const value of ['Pw9Leak', 'c-1', '0.1']) expect(text).not.toContain(value);
  });

  it('withholds credential-shaped and free-text keys and bounds the walk', () => {
    const store = createAssistantToolFailureStore();
    store.record(failure({ arguments: { 'api token value': 'x', apiToken: 'y', limit: 3 } }));
    expect(store.after(0).records[0]?.argumentKeys).toEqual(['[key]', 'limit']);
    const wide = Object.fromEntries(
      Array.from({ length: MAX_FAILURE_ARGUMENT_KEYS + 10 }, (_, i) => [`k${i}`, i]),
    );
    store.record(failure({ arguments: wide }));
    expect(store.after(1).records[0]?.argumentKeys).toHaveLength(MAX_FAILURE_ARGUMENT_KEYS);
  });

  it('shows readers only their workspace and their own chat session or turn', () => {
    const store = createAssistantToolFailureStore();
    const a = store.record(failure({ scope: scope('turn-1', 'session-1') }))!;
    const b = store.record(failure({ scope: scope('turn-2', 'session-1') }))!;
    const other = store.record(failure({ scope: scope('turn-3', 'session-2') }))!;
    const elsewhere = store.record(failure({ scope: scope('turn-1', 'session-1', 'w2') }))!;
    const direct = store.record(failure({ surface: 'direct', scope: scope() }))!;
    expect(traces(store, 'w1', { kind: 'chat', session: 'session-1' })).toEqual([b, a]);
    expect(traces(store, 'w1', { kind: 'chat', session: 'session-2' })).toEqual([other]);
    expect(traces(store, 'w2', { kind: 'chat', session: 'session-1' })).toEqual([elsewhere]);
    // A direct caller sees direct calls only, and a chat never sees them.
    expect(traces(store, 'w1', { kind: 'direct' })).toEqual([direct]);
    expect(traces(store, 'w1', { kind: 'chat', turn: 'turn-1' })).toEqual([a]);
    // No open workspace: nothing is anyone's.
    expect(traces(store, '', { kind: 'direct' })).toEqual([]);
  });

  it('lets a new chat collect its first turn when the session gets its id', () => {
    const store = createAssistantToolFailureStore();
    const first = store.record(failure({ scope: scope('turn-1') }))!;
    expect(traces(store, 'w1', { kind: 'chat', session: 'session-1' })).toEqual([]);
    store.bindSession('turn-1', 'session-1');
    const second = store.record(failure({ scope: scope('turn-2', 'session-1') }))!;
    expect(traces(store, 'w1', { kind: 'chat', session: 'session-1' })).toEqual([second, first]);
  });

  it('gives every record its own trace id', () => {
    const store = createAssistantToolFailureStore();
    const first = store.record(failure())!;
    const second = store.record(failure())!;
    expect(first).not.toBe(second);
    expect(first).toMatch(/^tr-[0-9a-f]{16}$/);
  });

  it('keeps only id-level details and never repeats what the caller sent', () => {
    const store = createAssistantToolFailureStore();
    store.record(
      failure({
        arguments: { transaction: 'tx-mine', note: 'free text' },
        outcome: {
          kind: 'error',
          code: 'not_resolvable',
          detailsShown: false,
          details: {
            reason: 'tx-mine',
            status: 'open',
            missing: ['label', 'the label with spaces'],
            label: 'Alice payment',
            amount_sat: 1200,
            fee_sat: 1.5,
            row_count: 3,
            nested: { code: 'deep' },
          },
        },
      }),
    );
    const [record] = store.after(0).records;
    expect(record?.details).toEqual({
      status: 'open',
      missing: ['label'],
      amount_sat: 1200,
      row_count: 3,
    });
    expect(JSON.stringify(record)).not.toContain('tx-mine');
  });

  it('marks details over the bound as truncated and keeps none of them', () => {
    const store = createAssistantToolFailureStore();
    store.record(
      failure({
        outcome: {
          kind: 'error',
          code: 'too_many',
          detailsShown: true,
          details: {
            issues: Array.from({ length: 20 }, (_, i) => `i${i}`.padEnd(96, 'x')),
            validation_reasons: Array.from({ length: 20 }, (_, i) => `v${i}`.padEnd(96, 'y')),
            required: Array.from({ length: 20 }, (_, i) => `r${i}`.padEnd(96, 'z')),
          },
        },
      }),
    );
    const [record] = store.after(0).records;
    expect(record?.details).toBeUndefined();
    expect(record?.detailsTruncated).toBe(true);
  });

  it('bounds the hint and makes it plain text', () => {
    const store = createAssistantToolFailureStore();
    store.record(
      failure({
        outcome: {
          kind: 'error',
          code: 'x',
          hint: `a\u0000b${'c'.repeat(600)}`,
          detailsShown: false,
        },
      }),
    );
    const hint = store.after(0).records[0]?.hint ?? '';
    expect(hint.startsWith('a b')).toBe(true);
    expect([...hint]).toHaveLength(MAX_FAILURE_HINT_CHARS + 1);
    expect(hint.endsWith('…')).toBe(true);
  });

  it('records no decision of the user', () => {
    const store = createAssistantToolFailureStore();
    for (const reason of ['user_denied', 'consent_timeout', 'cancelled']) {
      const trace = store.record(
        failure({
          outcome: { kind: 'denied', result: { ok: false, callId: 'c', tool: read.name, reason } },
        }),
      );
      expect(trace).toBeUndefined();
    }
    expect(store.lastId()).toBe(0);
  });

  it('keeps at most the bound of records, dropping the oldest first', () => {
    const store = createAssistantToolFailureStore();
    for (let i = 0; i < MAX_FAILURE_RECORDS + 5; i += 1) store.record(failure());
    const { records, lastId } = store.after(0);
    expect(records).toHaveLength(MAX_FAILURE_RECORDS);
    expect(records[0]?.id).toBe(6);
    expect(lastId).toBe(MAX_FAILURE_RECORDS + 5);
    store.clear();
    expect(store.after(0).records).toEqual([]);
  });

  it('writes records that pass the failure schema', () => {
    const store = createAssistantToolFailureStore();
    store.record(failure());
    store.record(failure({ tool: undefined, surface: 'auto-read' }));
    store.record(
      failure({
        outcome: { kind: 'plan', code: 'plan_leaves_rows_open', details: { issues: ['r1'] } },
      }),
    );
    store.record(failure({ scope: { workspaceId: 'w1', turn: 'x'.repeat(65) } }));
    for (const record of store.after(0).records)
      expect(assistantToolFailureSchema.safeParse(record).success, JSON.stringify(record)).toBe(
        true,
      );
  });
});

describe('assistant tool failure readback', () => {
  const withDetails = (tool: AssistantToolDefinition, shown: boolean) =>
    failure({
      tool,
      outcome: {
        kind: 'error',
        code: 'ambiguous_reference',
        hint: 'Name one.',
        details: { kind: 'transaction', missing: ['cmp-9'] },
        detailsShown: shown,
      },
    });

  it('shows details only where the failed result did', () => {
    const store = createAssistantToolFailureStore();
    store.record(withDetails(read, false));
    store.record(withDetails(read, true));
    const [shown, hidden] = store.visible('w1', { kind: 'chat', turn: 'turn-1' });
    const hiddenRow = assistantFailureForModel(hidden!, 'local');
    expect(hiddenRow.details).toBeUndefined();
    expect(hiddenRow.detailsWithheld).toBe(true);
    expect(JSON.stringify(assistantFailureForModel(shown!, 'local'))).toContain('cmp-9');
  });

  it('withholds the code, hint and details of a local-only tool from a remote reader', () => {
    const store = createAssistantToolFailureStore();
    store.record(withDetails(localOnly, true));
    const [record] = store.visible('w1', { kind: 'chat', turn: 'turn-1' });
    for (const tier of ['tee', 'cloud'] as const) {
      const row = assistantFailureForModel(record!, tier);
      expect(row).toMatchObject({ code: '[withheld]', hint: null, accessWithheld: true });
      expect(JSON.stringify(row)).not.toContain('cmp-9');
    }
    expect(assistantFailureForModel(record!, 'local')).toMatchObject({
      code: 'ambiguous_reference',
    });
  });

  it('accepts every spelling of a tool name in its filter', () => {
    for (const name of ['transactions.list', 'transactions_list'])
      expect(assistantPublicToolName(name)).toBe('transactions_list');
    const store = createAssistantToolFailureStore();
    const trace = store.record(failure())!;
    store.record(failure({ tool: localOnly }));
    const reader = {
      workspaceId: 'w1',
      viewer: assistantFailureViewer('chat', { turn: 'turn-1' }),
      tier: 'local' as const,
    };
    for (const tool of ['transactions.list', 'transactions_list']) {
      const answer = assistantRecentFailures(store, { tool }, reader);
      expect(answer).toMatchObject({ scope: 'chat_turn', count: 1, omitted: 0 });
    }
    // An empty filter filters; only an omitted one does not.
    expect(assistantRecentFailures(store, { tool: '' }, reader).count).toBe(0);
    expect(assistantRecentFailures(store, {}, reader).count).toBe(2);
    expect(assistantRecentFailures(store, { traceId: trace }, reader).count).toBe(1);
    expect(assistantRecentFailures(store, { limit: 1 }, reader)).toMatchObject({
      count: 1,
      omitted: 1,
    });
    expect(assistantRecentFailures(store, {}, { ...reader, workspaceId: undefined }).count).toBe(0);
  });
});
