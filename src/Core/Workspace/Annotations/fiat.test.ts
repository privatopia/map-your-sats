import { describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { WorkspaceStore } from '../Session/WorkspaceStore';
import { planEntityRemoval, removeWorkspaceEntity } from '../entityRemoval';
import {
  fiatPricePerBtc,
  parseFiatAmount,
  parsePremiumPercent,
  setTransactionFiat,
  transactionFiat,
} from './fiat';

const txid = 'e'.repeat(64);

describe('fiat input', () => {
  it('reads amounts with at most two decimals, treating empty as not recorded', () => {
    expect(parseFiatAmount('')).toBeUndefined();
    expect(parseFiatAmount('  ')).toBeUndefined();
    expect(parseFiatAmount('0')).toBe(0);
    expect(parseFiatAmount('1250')).toBe(1250);
    expect(parseFiatAmount('1250,5')).toBe(1250.5);
    expect(parseFiatAmount('1 250.75')).toBe(1250.75);
    for (const bad of ['-1', '1.234', 'abc', '1e3', '1.2.3', 'Infinity', '€5'])
      expect(() => parseFiatAmount(bad)).toThrow();
  });

  it('reads premiums between -100 and 1000 percent', () => {
    expect(parsePremiumPercent('')).toBeUndefined();
    expect(parsePremiumPercent('0')).toBe(0);
    expect(parsePremiumPercent('6')).toBe(6);
    expect(parsePremiumPercent('-2,5 %')).toBe(-2.5);
    for (const bad of ['-101', '1000.5', 'x', '--1'])
      expect(() => parsePremiumPercent(bad)).toThrow();
  });
});

describe('transaction fiat records', () => {
  it('records, merges and clears fields, removing an empty record', () => {
    const workspace = createWorkspace('Fiat', 'mainnet');
    const paid = setTransactionFiat(workspace, txid, { amount: 500 });
    expect(transactionFiat(paid, txid)).toEqual({ currency: 'EUR', amount: 500 });
    const premium = setTransactionFiat(paid, txid, { premiumPercent: 4 });
    expect(transactionFiat(premium, txid)).toEqual({
      currency: 'EUR',
      amount: 500,
      premiumPercent: 4,
    });
    expect(setTransactionFiat(premium, txid, { premiumPercent: 4 })).toBe(premium);
    const noAmount = setTransactionFiat(premium, txid, { amount: undefined });
    expect(transactionFiat(noAmount, txid)).toEqual({ currency: 'EUR', premiumPercent: 4 });
    const cleared = setTransactionFiat(noAmount, txid, { premiumPercent: undefined });
    expect(cleared.annotations).toEqual(workspace.annotations);
    expect(setTransactionFiat(workspace, txid, { amount: undefined })).toBe(workspace);
  });

  it('rejects invalid values and non-transaction subjects', () => {
    const workspace = createWorkspace('Fiat', 'mainnet');
    expect(() => setTransactionFiat(workspace, txid, { amount: -5 })).toThrow();
    expect(() => setTransactionFiat(workspace, txid, { amount: 0.001 })).toThrow();
    expect(() => setTransactionFiat(workspace, txid, { premiumPercent: 2000 })).toThrow();
    expect(() => setTransactionFiat(workspace, 'not-a-txid', { amount: 1 })).toThrow();
  });

  it('derives a price per BTC only from a recorded amount and a positive BTC amount', () => {
    expect(fiatPricePerBtc(500, 1_000_000)).toBe(50_000);
    expect(fiatPricePerBtc(0, 1_000_000)).toBe(0);
    expect(fiatPricePerBtc(undefined, 1_000_000)).toBeUndefined();
    expect(fiatPricePerBtc(500, 0)).toBeUndefined();
    expect(fiatPricePerBtc(500, undefined)).toBeUndefined();
  });

  it('is undone and redone like other annotation edits', () => {
    const persistence = {
      initialError: '',
      list: () => [],
      assertCurrent: () => {},
      save: vi.fn(async () => []),
      load: vi.fn(),
      remove: vi.fn(),
      readFile: vi.fn(),
      exportFile: vi.fn(),
    };
    const store = new WorkspaceStore(persistence);
    const workspace = createWorkspace('Fiat history', 'mainnet');
    store.open(workspace, 'public test password');
    const session = () => store.getUnlocked(workspace.id)!;
    session().edit((current) => setTransactionFiat(current, txid, { amount: 820.4 }));
    expect(transactionFiat(session().data, txid)?.amount).toBe(820.4);
    session().undo();
    expect(transactionFiat(session().data, txid)).toBeUndefined();
    session().redo();
    expect(transactionFiat(session().data, txid)?.amount).toBe(820.4);
  });

  it('counts as an annotation when its transaction is removed, and goes with it', () => {
    const workspace = setTransactionFiat(createWorkspace('Fiat removal', 'mainnet'), txid, {
      amount: 10,
    });
    workspace.chainData.transactions[txid] = {
      txid,
      vin: [{ coinbase: '00' }],
      vout: [{ n: 0, value: 1, scriptPubKey: { hex: '0014' + '11'.repeat(20) } }],
    };
    workspace.view.graphNodeIds = [`tx:${txid}`];
    expect(planEntityRemoval(workspace, `tx:${txid}`)).toMatchObject({
      annotationCount: 1,
      requiresConfirmation: true,
    });
    expect(removeWorkspaceEntity(workspace, `tx:${txid}`).annotations.fiat).toEqual({});
  });
});
