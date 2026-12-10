import { describe, expect, it } from 'vitest';
import { MAPPED_COLUMN_FIELDS } from '../Workspace/Trades/import/mapped';
import {
  ASSISTANT_MAPPED_FIELDS,
  ASSISTANT_PLACEHOLDER_PATTERN,
  assistantContextPacketSchema,
  assistantPacketCategories,
  type AssistantContextPacket,
} from './contextPacket';
import type { AssistantTier } from './vocabulary';

const TXID = 'ab'.repeat(32);

const transaction = (overrides: Record<string, unknown> = {}) => ({
  ref: 'T1',
  kind: 'inflow',
  time: '2026-03-14',
  confirmed: true,
  feeRate: 2.5,
  inputs: [{ owner: 'outside', amount: 150_000, scriptType: 'p2wpkh', addressRef: 'A2' }],
  outputs: [
    { ref: 'T1:0', owner: 'wallet', amount: 100_000, scriptType: 'p2wpkh', addressRef: 'A1' },
  ],
  ...overrides,
});

const labelPacket = (
  tier: AssistantTier,
  overrides: Record<string, unknown> = {},
  transactionOverrides: Record<string, unknown> = {},
) => ({
  version: 1,
  tier,
  precision: { amounts: 'rounded', times: 'day' },
  context: {
    feature: 'label-suggestion',
    question: 'inflow-sender',
    transaction: transaction(transactionOverrides),
    related: [],
    counterparties: [{ ref: 'C1', rampKind: 'exchange' }],
  },
  ...overrides,
});

const importPacket = (tier: AssistantTier, rows?: string[][]) => ({
  version: 1,
  tier,
  context: {
    feature: 'import-mapping',
    columns: [
      { header: 'Date', samples: ['2026-01-02', '2026-01-03'] },
      { header: 'Type', samples: ['Kauf'] },
      { header: 'Menge' },
    ],
    kindValues: ['Kauf', 'Verkauf'],
    mapped: [{ field: 'date', header: 'Date' }],
    ...(rows ? { rows } : {}),
  },
});

const parse = (packet: unknown) => assistantContextPacketSchema.safeParse(packet);

describe('assistant context packet', () => {
  it('accepts a remote packet built from placeholders and derives its categories', () => {
    const result = parse(labelPacket('cloud'));
    expect(result.success).toBe(true);
    expect(assistantPacketCategories(result.data as AssistantContextPacket)).toEqual([
      'transaction-structure',
      'placeholders',
      'amounts-rounded',
      'times-rounded',
    ]);
  });

  it('keeps real txids and addresses on the local tier', () => {
    for (const tier of ['tee', 'cloud'] as const) {
      expect(parse(labelPacket(tier, {}, { txid: TXID })).success).toBe(false);
      expect(
        parse(
          labelPacket(
            tier,
            {},
            { outputs: [{ ref: 'T1:0', owner: 'wallet', address: 'bc1qsyntheticaddress' }] },
          ),
        ).success,
      ).toBe(false);
    }
    const local = parse(labelPacket('local', {}, { txid: TXID }));
    expect(local.success).toBe(true);
    expect(assistantPacketCategories(local.data as AssistantContextPacket)).toContain('txids');
  });

  it('keeps full CSV rows on the local tier', () => {
    const rows = [['2026-01-02', 'Kauf', '0.1']];
    expect(parse(importPacket('tee', rows)).success).toBe(false);
    expect(parse(importPacket('cloud', rows)).success).toBe(false);
    const local = parse(importPacket('local', rows));
    expect(local.success).toBe(true);
    expect(assistantPacketCategories(local.data as AssistantContextPacket)).toEqual([
      'csv-headers',
      'csv-samples',
      'csv-rows',
    ]);
    const remote = parse(importPacket('cloud'));
    expect(assistantPacketCategories(remote.data as AssistantContextPacket)).toEqual([
      'csv-headers',
      'csv-samples',
    ]);
  });

  it('reports labels, names and the user question as categories', () => {
    const result = parse(
      labelPacket(
        'tee',
        { question: 'Who could have sent this?' },
        { note: 'Synthetic note', tags: ['savings'] },
      ),
    );
    expect(result.success).toBe(true);
    const categories = assistantPacketCategories(result.data as AssistantContextPacket);
    expect(categories).toContain('labels');
    expect(categories).toContain('user-question');

    const named = labelPacket('tee');
    named.context.counterparties = [{ ref: 'C1', name: 'Synthetic Exchange' } as never];
    expect(assistantPacketCategories(parse(named).data as AssistantContextPacket)).toContain(
      'labels',
    );
  });

  it('requires a precision with transactions and times that match it', () => {
    const { precision: _precision, ...withoutPrecision } = labelPacket('local');
    expect(parse(withoutPrecision).success).toBe(false);
    expect(
      parse(labelPacket('local', { precision: { amounts: 'exact', times: 'exact' } })).success,
    ).toBe(false);
    expect(
      parse(
        labelPacket(
          'local',
          { precision: { amounts: 'exact', times: 'exact' } },
          { time: '2026-03-14T10:00:00Z' },
        ),
      ).success,
    ).toBe(true);
    expect(
      parse(
        labelPacket(
          'cloud',
          { precision: { amounts: 'rounded', times: 'month' } },
          { time: '2026-03' },
        ),
      ).success,
    ).toBe(true);
  });

  it('describes export formats without any workspace data', () => {
    const result = parse({
      version: 1,
      tier: 'cloud',
      question: 'Which file does my tax tool need?',
      context: {
        feature: 'export-help',
        formats: [
          {
            id: 'kassiber',
            name: 'Kassiber',
            description: 'CSV for Kassiber.',
            contents: ['Buys and sells'],
          },
        ],
      },
    });
    expect(result.success).toBe(true);
    expect(assistantPacketCategories(result.data as AssistantContextPacket)).toEqual([
      'export-formats',
      'user-question',
    ]);
  });

  it('drops fields the contract does not know', () => {
    const result = parse(labelPacket('local', {}, { descriptor: 'synthetic', xpub: 'synthetic' }));
    expect(result.success).toBe(true);
    expect(JSON.stringify(result.data)).not.toContain('synthetic');
  });

  it('accepts only well-formed placeholders', () => {
    for (const ref of ['T1', 'T12:3', 'A9', 'C100'])
      expect(ASSISTANT_PLACEHOLDER_PATTERN.test(ref)).toBe(true);
    for (const ref of ['T0', 'X1', 'T1:', 't1', 'T1:0:1', 'A1:0', `T1 ${TXID}`])
      expect(ASSISTANT_PLACEHOLDER_PATTERN.test(ref)).toBe(false);
  });

  it('lists every field of the generic CSV importer', () => {
    expect([...ASSISTANT_MAPPED_FIELDS]).toEqual(MAPPED_COLUMN_FIELDS.map(({ field }) => field));
  });
});
