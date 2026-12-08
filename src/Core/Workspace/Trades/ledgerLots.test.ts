import { expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { buildTradeLedger } from './ledger';
import { computeLedgerLots } from './ledgerLots';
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
