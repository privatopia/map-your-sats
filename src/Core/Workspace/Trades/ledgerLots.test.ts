import { expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import type { ProvenanceResult } from '../Provenance/provenance';
import { buildTradeLedger, paidSats } from './ledger';
import { computeLedgerLots, ledgerLotEvents } from './ledgerLots';
import { saveTrade } from './tradeEdits';

it.each([undefined, 0, 100])(
  'uses the documented gross credit basis of %s in moving average',
  (basis) => {
    const workspace = saveTrade(createWorkspace('Credit fixture', 'testnet4'), {
      id: '50000000-0000-4000-8000-000000000001',
      kind: 'rebate-credit',
      occurredAt: '2024-05-10',
      sats: 90_000,
      creditBasisEur: basis,
      feeAmount: 10_000,
      feeCurrency: 'BTC',
    });
    const { rows } = buildTradeLedger(workspace, undefined);
    const result = computeLedgerLots(workspace, rows, [], undefined, 'moving-average');
    expect(result.open).toHaveLength(1);
    expect(result.open[0].sats).toBe(90_000);
    expect(result.open[0].cost).toBe(basis === undefined ? undefined : basis * 0.9);
    expect(result.fees).toHaveLength(1);
    expect(result.fees[0].cost).toBe(basis === undefined ? undefined : basis * 0.1);
  },
);

it('leaves a confidential payment of unknown amount out instead of disposing zero', () => {
  const txid = 'ab'.repeat(32);
  const workspace = createWorkspace('Hidden payment', 'mainnet');
  workspace.chainData.transactions[txid] = {
    txid,
    vin: [],
    vout: [],
    status: { kind: 'confirmed', blockHeight: 800_000, blocktime: 1_700_000_000 },
  };
  const output = (vout: number, valueSats: number, valueUnknown?: true) => ({
    outputId: `out:${txid}:${vout}`,
    vout,
    valueSats,
    payable: true,
    recipientIds: [],
    ...(valueUnknown ? { valueUnknown } : {}),
  });
  const provenanceWith = (externalOutputs: ReturnType<typeof output>[]) =>
    ({
      transactions: new Map([[txid, { transactionId: txid, kind: 'outflow', externalOutputs }]]),
      outputs: new Map(),
      bridges: new Map(),
    }) as unknown as ProvenanceResult;
  const known = provenanceWith([output(0, 40_000), output(1, 10_000)]);
  expect(paidSats(known.transactions.get(txid)!)).toBe(50_000);
  expect(ledgerLotEvents(workspace, [], [], known).events).toEqual([
    expect.objectContaining({ kind: 'dispose', id: `tx:${txid}`, sats: 50_000 }),
  ]);
  const hidden = provenanceWith([output(0, 40_000), output(1, 0, true)]);
  expect(paidSats(hidden.transactions.get(txid)!)).toBeUndefined();
  expect(ledgerLotEvents(workspace, [], [], hidden).events).toEqual([]);
});
