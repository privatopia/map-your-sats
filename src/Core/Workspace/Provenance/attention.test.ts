import { describe, expect, it } from 'vitest';
import { adjacentQuestion, attentionLabel, isInflowReason, provenanceAttention } from './attention';
import type {
  InflowWorkItem,
  OutflowWorkItem,
  ProvenanceBridge,
  ProvenanceResult,
  ProvenanceSource,
} from './provenance';

const id = (n: number) => n.toString(16).padStart(64, '0');

function inflow(n: number, change: Partial<InflowWorkItem> = {}): InflowWorkItem {
  return {
    transactionId: id(n),
    walletIds: ['w'],
    ownOutputIds: [`out:${id(n)}:0`],
    valueSats: 1000,
    missingSender: false,
    outputsMissingSender: [],
    missingClassification: false,
    subjects: [],
    ...change,
  };
}

function outflow(n: number): OutflowWorkItem {
  return {
    transactionId: id(n),
    walletIds: ['w'],
    outputIds: [`out:${id(n)}:1`],
    valueSats: 1000,
    collaborative: false,
    subjects: [],
  };
}

function bridge(n: number, change: Partial<ProvenanceBridge>): ProvenanceBridge {
  return {
    transactionId: id(n),
    kind: 'own-account',
    counterpartyIds: [],
    fundingTransactionIds: [],
    fundingOutputIds: [],
    incomplete: false,
    emptyPoolIds: [],
    ...change,
  };
}

/** A result with only the parts attention reads; `order` is the processing (time) order. */
function result(parts: {
  order: number[];
  inflows?: InflowWorkItem[];
  outflows?: OutflowWorkItem[];
  bridges?: ProvenanceBridge[];
  contamination?: number[];
  disclosure?: { n: number; counterpartyIds: string[] }[];
  sources?: ProvenanceSource[];
}): ProvenanceResult {
  return {
    transactions: new Map(parts.order.map((n) => [id(n), { transactionId: id(n) }])),
    sources: new Map((parts.sources ?? []).map((source) => [source.id, source])),
    bridges: new Map((parts.bridges ?? []).map((entry) => [entry.transactionId, entry])),
    worklists: { inflows: parts.inflows ?? [], outflows: parts.outflows ?? [] },
    contaminationEvents: (parts.contamination ?? []).map((n) => ({ transactionId: id(n) })),
    disclosureEvents: (parts.disclosure ?? []).map(({ n, counterpartyIds }) => ({
      transactionId: id(n),
      counterpartyIds,
    })),
  } as unknown as ProvenanceResult;
}

const party = (counterpartyId: string, name: string): ProvenanceSource => ({
  id: `party:${counterpartyId}`,
  kind: 'counterparty',
  name,
  counterpartyId,
  tags: [],
  reachedRecipientIds: [],
  depositedOwnAccountIds: [],
  unassignedOutflowCount: 0,
});

describe('provenance attention', () => {
  it('asks for what each worklist row is missing and warns about events', () => {
    const attention = provenanceAttention(
      result({
        order: [1, 2, 3, 4, 5, 6, 7],
        inflows: [
          inflow(1, { missingSender: true, missingClassification: true }),
          inflow(2, { missingClassification: true }),
          inflow(3, { missingClassification: true }),
          inflow(4, { missingClassification: true }),
        ],
        outflows: [outflow(5)],
        bridges: [
          bridge(3, { emptyPoolIds: ['phoenix'], counterpartyIds: ['phoenix'] }),
          bridge(4, { kind: 'link', incomplete: true }),
        ],
        contamination: [6, 5],
        disclosure: [{ n: 7, counterpartyIds: ['kraken'] }],
        sources: [party('phoenix', 'Phoenix'), party('kraken', 'Kraken')],
      }),
    );
    const reasons = (n: number) =>
      attention.byTransaction.get(id(n))?.map((item) => [item.kind, item.reason]);
    expect(reasons(1)).toEqual([['question', 'inflow-sender']]);
    expect(reasons(2)).toEqual([['question', 'inflow-class']]);
    expect(reasons(3)).toEqual([['question', 'empty-pool']]);
    expect(attention.byTransaction.get(id(3))![0]!.label).toContain('Phoenix');
    expect(reasons(4)).toEqual([['question', 'unresolved-link']]);
    // A transaction can need information and carry a warning; the question comes first.
    expect(reasons(5)).toEqual([
      ['question', 'outflow-recipient'],
      ['warning', 'contamination'],
    ]);
    expect(reasons(6)).toEqual([['warning', 'contamination']]);
    expect(reasons(7)).toEqual([['warning', 'disclosure']]);
    expect(attention.byTransaction.get(id(7))![0]!.label).toContain('Kraken');
    // A caller can hide the counterparty names, for example in privacy mode.
    const hidden = (n: number) =>
      attentionLabel(attention.byTransaction.get(id(n))![0]!, () => '#');
    expect(hidden(3)).not.toContain('Phoenix');
    expect(hidden(7)).not.toContain('Kraken');
    expect(hidden(1)).toBe(attention.byTransaction.get(id(1))![0]!.label);
    expect(attention.questions).toEqual([1, 2, 3, 4, 5].map(id));
    expect(attention.byTransaction.get(id(5))!.every((item) => item.label)).toBe(true);
    expect(isInflowReason('empty-pool')).toBe(true);
    expect(isInflowReason('outflow-recipient')).toBe(false);
  });

  it('leaves labelled transactions out', () => {
    const attention = provenanceAttention(result({ order: [1, 2], inflows: [], outflows: [] }));
    expect(attention.byTransaction.size).toBe(0);
    expect(attention.questions).toEqual([]);
  });

  it('lists questions in time order, not worklist order', () => {
    const attention = provenanceAttention(
      result({
        order: [3, 1, 2],
        inflows: [inflow(1, { missingSender: true })],
        outflows: [outflow(3)],
      }),
    );
    expect(attention.questions).toEqual([id(3), id(1)]);
  });

  it('steps through questions in time order and wraps around', () => {
    const snapshot = result({
      order: [1, 2, 3, 4],
      inflows: [inflow(1, { missingSender: true }), inflow(3, { missingSender: true })],
      outflows: [outflow(4)],
    });
    expect(adjacentQuestion(snapshot, undefined, 1)).toBe(id(1));
    expect(adjacentQuestion(snapshot, undefined, -1)).toBe(id(4));
    expect(adjacentQuestion(snapshot, id(1), 1)).toBe(id(3));
    expect(adjacentQuestion(snapshot, id(4), 1)).toBe(id(1));
    expect(adjacentQuestion(snapshot, id(1), -1)).toBe(id(4));
    // A transaction that was just labelled continues from its place in time.
    expect(adjacentQuestion(snapshot, id(2), 1)).toBe(id(3));
    expect(adjacentQuestion(snapshot, id(2), -1)).toBe(id(1));
    expect(adjacentQuestion(result({ order: [1] }), id(1), 1)).toBeUndefined();
  });
});
