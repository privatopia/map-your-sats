import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../../../../../Core/Workspace/createWorkspace';
import {
  addTradeDrafts,
  ledgerTradeIdentities,
} from '../../../../../Core/Workspace/Trades/addTradeDrafts';
import { buildTradeLedger } from '../../../../../Core/Workspace/Trades/ledger';
import { computeLedgerLots } from '../../../../../Core/Workspace/Trades/ledgerLots';
import { createVenueAccount } from '../../../../../Core/Workspace/Trades/tradeEdits';
import { previewTradeImport, selectedDrafts, type TradeImportFormat } from './tradeImportPreview';

const ACCOUNT = '60000000-0000-4000-8000-000000000901';
const format: TradeImportFormat = {
  mapping: {
    date: 'date',
    btc: 'btc',
    kind: 'type',
    fiat: 'eur',
    reference: 'ref',
    kindValues: { buy: 'buy', fee: 'fee' },
    decimal: '.',
  },
} as TradeImportFormat;

describe('trade import preview', () => {
  it("keeps a fee that shares its trade's reference, so FIFO counts it", () => {
    const csv = [
      'date,type,btc,eur,ref',
      '2024-01-01 10:00,buy,1,1000,42',
      '2024-01-02 10:00,fee,-0.01,,42',
      '2024-01-02 10:00,fee,-0.01,,42',
    ].join('\n');
    const preview = previewTradeImport(csv, format, []);
    // A second copy of the fee is still a repeat.
    expect(preview.duplicates).toEqual([false, false, true]);
    let workspace = createVenueAccount(createWorkspace('Fee import', 'testnet4'), {
      id: ACCOUNT,
      name: 'Example venue',
      counterpartyId: '60000000-0000-4000-8000-000000000902',
      colors: { kyc: '#444444', noKyc: '#888888' },
    });
    const drafts = selectedDrafts(preview, (index) => !preview.duplicates[index]);
    workspace = addTradeDrafts(workspace, drafts, { accountId: ACCOUNT }).workspace;
    const { rows } = buildTradeLedger(workspace, undefined);
    const lots = computeLedgerLots(workspace, rows, [], undefined, 'fifo', () => 1000);
    expect(lots.open.reduce((sum, lot) => sum + lot.sats, 0)).toBe(99_000_000);
    expect(lots.notes).toEqual([]);
    // Importing the file again repeats every row.
    expect(previewTradeImport(csv, format, ledgerTradeIdentities(workspace)).duplicates).toEqual([
      true,
      true,
      true,
    ]);
  });
});

describe('an imported buy and a purchase entered for a sale', () => {
  it('warns on the buy of the same amount, still chosen, and names the entered purchase (13)', () => {
    const csv = [
      'date,type,btc,eur,ref',
      '2024-02-01 09:00,buy,0.01,400,B1',
      '2024-02-02 09:00,buy,0.02,800,B2',
    ].join('\n');
    const covering = [{ id: 'entered', sats: 1_000_000, coveredAt: '2024-06-01T10:00:00Z' }];
    const preview = previewTradeImport(csv, format, [], { covering });
    expect(preview.rows.map((row) => [row.status, row.covers])).toEqual([
      ['warning', 'entered'],
      ['ok', undefined],
    ]);
    // Not a duplicate: the buy is still imported unless the user leaves it out.
    expect(preview.duplicates).toEqual([false, false]);
  });

  it('compares references only with trades on the account the rows go to (X2)', () => {
    const csv = ['date,type,btc,eur,ref', '2024-02-01 09:00,buy,0.01,400,B1'].join('\n');
    const existing = [
      {
        source: 'csv',
        kind: 'buy' as const,
        occurredAt: '2024-02-01T09:00:00.000Z',
        sats: 1_000_000,
        externalRef: 'B1',
        scope: 'account:' + ACCOUNT,
      },
    ];
    const to = (scope: string | undefined) =>
      previewTradeImport(csv, format, existing, { scopes: (drafts) => drafts.map(() => scope) })
        .duplicates;
    expect(to('account:' + ACCOUNT)).toEqual([true]);
    expect(to('account:another')).toEqual([false]);
    expect(to(undefined)).toEqual([true]);
  });
});
