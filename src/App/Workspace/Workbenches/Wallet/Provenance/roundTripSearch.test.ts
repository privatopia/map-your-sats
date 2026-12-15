import { describe, expect, it } from 'vitest';
import type { BridgeLink } from '../../../../../Core/Workspace/Annotations/bridges';
import type { LightningRecords } from '../../../../../Core/Workspace/Lightning/lightningRecords';
import type {
  OutputProvenance,
  ProvenanceResult,
  TransactionProvenance,
} from '../../../../../Core/Workspace/Provenance/provenance';
import { roundTripTotals, searchInflowCandidates, searchQuery } from './roundTripSearch';

const txid = (n: number) => n.toString(16).padStart(2, '0').repeat(32);
const A = '31000000-0000-4000-8000-000000000001';

const inflow = (n: number, outputs: number[]): TransactionProvenance =>
  ({
    transactionId: txid(n),
    kind: 'inflow',
    mempool: false,
    ownInputIds: [],
    ownOutputIds: outputs.map((_, i) => `out:${txid(n)}:${i}`),
    externalOutputs: [],
  }) as unknown as TransactionProvenance;
const outflow = (n: number, sats: number): TransactionProvenance =>
  ({
    transactionId: txid(n),
    kind: 'outflow',
    mempool: false,
    ownInputIds: [`out:${txid(n - 1)}:0`],
    ownOutputIds: [],
    externalOutputs: [
      { outputId: `out:${txid(n)}:0`, valueSats: sats, payable: true, recipientIds: [] },
    ],
  }) as unknown as TransactionProvenance;

function result(transactions: TransactionProvenance[], values: Record<string, number>) {
  return {
    transactions: new Map(transactions.map((tx) => [tx.transactionId, tx])),
    outputs: new Map(
      Object.entries(values).map(([id, valueSats]) => [id, { valueSats } as OutputProvenance]),
    ),
  } as Pick<ProvenanceResult, 'transactions' | 'outputs'>;
}
const confirmed = (time: number) => ({
  status: { kind: 'confirmed' as const, blockHeight: 1, blocktime: time },
});

describe('search for incoming payments of a round trip', () => {
  const r = result([inflow(1, [1]), inflow(2, [1]), outflow(3, 5)], {
    [`out:${txid(1)}:0`]: 50_000,
    [`out:${txid(2)}:0`]: 1_000_000,
  });
  const statuses = { [txid(1)]: confirmed(1_700_000_000), [txid(2)]: confirmed(1_710_000_000) };

  it('lists inflows newest first, by date range, amount, txid prefix or label', () => {
    expect(searchInflowCandidates(r, statuses, {}).map((found) => found.transactionId)).toEqual([
      txid(2),
      txid(1),
    ]);
    expect(
      searchInflowCandidates(r, statuses, { until: 1_705_000_000 }).map((f) => f.transactionId),
    ).toEqual([txid(1)]);
    expect(
      searchInflowCandidates(r, statuses, { minSats: 100_000 }).map((f) => f.transactionId),
    ).toEqual([txid(2)]);
    expect(
      searchInflowCandidates(r, statuses, { text: txid(1).slice(0, 12) }).map(
        (f) => f.transactionId,
      ),
    ).toEqual([txid(1)]);
    expect(
      searchInflowCandidates(
        r,
        statuses,
        { text: 'xmr' },
        { labelOf: (id) => (id === `tx:${txid(2)}` ? 'Back from XMR' : undefined) },
      ).map((f) => f.transactionId),
    ).toEqual([txid(2)]);
  });

  it('marks inflows already in a link', () => {
    const bridges = [
      { id: 'l', inflowTransactionIds: [txid(1)], outflowOutputIds: [] },
    ] as unknown as BridgeLink[];
    const found = searchInflowCandidates(r, statuses, {}, { bridges });
    expect(found.find((f) => f.transactionId === txid(1))?.linked).toBe(true);
    expect(found.find((f) => f.transactionId === txid(2))?.linked).toBe(false);
  });

  it('turns typed dates into whole UTC days', () => {
    expect(searchQuery({ from: '2024-03-01', until: '2024-03-01', text: ' ab ' })).toEqual({
      from: Date.parse('2024-03-01T00:00:00Z') / 1000,
      until: Date.parse('2024-03-01T23:59:59Z') / 1000,
      text: 'ab',
    });
    expect(searchQuery({ from: '', until: '', text: '' })).toEqual({});
  });
});

describe('what a round trip sent and returned', () => {
  const lightning: LightningRecords = {
    ledgers: [
      {
        counterpartyId: A,
        entries: [
          { id: 'p', time: '2024-03-01T00:00:00Z', msat: -30_000_000, feeMsat: 0, kind: 'payment' },
          { id: 'r', time: '2024-03-20T00:00:00Z', msat: 9_000_000, feeMsat: 0, kind: 'receipt' },
        ],
      },
    ],
  };

  it('adds outputs, inflows and Lightning entries, with the difference in percent', () => {
    const r = result([outflow(3, 20_000), inflow(4, [1])], { [`out:${txid(4)}:0`]: 40_000 });
    const link = {
      outflowOutputIds: [`out:${txid(3)}:0`],
      inflowTransactionIds: [txid(4)],
      outflowEntries: [{ counterpartyId: A, entryId: 'p' }],
      inflowEntries: [{ counterpartyId: A, entryId: 'r' }],
    } as unknown as BridgeLink;
    const totals = roundTripTotals(link, r, lightning);
    expect(totals).toMatchObject({
      sentSats: 50_000,
      returnedSats: 49_000,
      differenceSats: -1_000,
    });
    expect(totals.differencePercent).toBeCloseTo(-2);
  });

  it('leaves a sum out when a member is not loaded', () => {
    const link = {
      outflowOutputIds: [`out:${txid(9)}:0`],
      inflowTransactionIds: [],
      inflowEntries: [{ counterpartyId: A, entryId: 'r' }],
    } as unknown as BridgeLink;
    const totals = roundTripTotals(link, result([], {}), lightning);
    expect(totals.sentSats).toBeUndefined();
    expect(totals.returnedSats).toBe(9_000);
    expect(totals.differenceSats).toBeUndefined();
  });
});
