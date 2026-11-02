import { describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { WorkspaceStore } from '../Session/WorkspaceStore';
import { planEntityRemoval, removeWorkspaceEntity } from '../entityRemoval';
import { validateWorkspace } from '../workspace';
import {
  fiatPrices,
  fiatPricePerBtc,
  parseFeeAmount,
  parseFiatAmount,
  sha256Hex,
  sha256HexOfFile,
  parsePremiumPercent,
} from './fiat';
import {
  addFiatEvidence,
  removeFiatEvidence,
  setTransactionFiat,
  transactionFiat,
  transactionFiatRecords,
} from '../Trades/transactionTrade';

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
    expect(transactionFiat(removeWorkspaceEntity(workspace, `tx:${txid}`), txid)).toBeUndefined();
  });
});

describe('ramp details on fiat records', () => {
  it('records fee, method, trade date and reference beside the amount', () => {
    const workspace = createWorkspace('Ramp details', 'mainnet');
    const recorded = setTransactionFiat(workspace, txid, {
      amount: 1000,
      feeAmount: 2.5,
      method: 'sepa',
      tradeDate: '2024-02-29',
      externalRef: 'OQCLML-BW3P3-BUCMWZ',
    });
    expect(transactionFiat(recorded, txid)).toEqual({
      currency: 'EUR',
      amount: 1000,
      feeAmount: 2.5,
      feeCurrency: 'EUR',
      method: 'sepa',
      tradeDate: '2024-02-29',
      externalRef: 'OQCLML-BW3P3-BUCMWZ',
    });
    const btcFee = setTransactionFiat(recorded, txid, { feeAmount: 0.00015, feeCurrency: 'BTC' });
    expect(transactionFiat(btcFee, txid)).toMatchObject({ feeAmount: 0.00015, feeCurrency: 'BTC' });
    const noFee = setTransactionFiat(btcFee, txid, { feeAmount: undefined });
    expect(transactionFiat(noFee, txid)).not.toHaveProperty('feeCurrency');
    // A record holding only a method is still a record.
    const methodOnly = setTransactionFiat(workspace, txid, { method: 'cash' });
    expect(transactionFiat(methodOnly, txid)).toEqual({ currency: 'EUR', method: 'cash' });
    expect(transactionFiatRecords(validateWorkspace(btcFee, false))).toEqual(
      transactionFiatRecords(btcFee),
    );
  });

  it('rejects impossible dates, fee precision and unknown methods', () => {
    const workspace = createWorkspace('Ramp details', 'mainnet');
    expect(() => setTransactionFiat(workspace, txid, { tradeDate: '2023-02-29' })).toThrow();
    expect(() => setTransactionFiat(workspace, txid, { tradeDate: '29.02.2024' })).toThrow();
    expect(() => setTransactionFiat(workspace, txid, { feeAmount: 0.001 })).toThrow();
    expect(() =>
      setTransactionFiat(workspace, txid, { feeAmount: 0.000000001, feeCurrency: 'BTC' }),
    ).toThrow();
    expect(() =>
      setTransactionFiat(workspace, txid, { method: 'wire' as unknown as 'sepa' }),
    ).toThrow();
    expect(parseFeeAmount('1,5', 'EUR')).toBe(1.5);
    expect(parseFeeAmount('0.00012', 'BTC')).toBe(0.00012);
    expect(() => parseFeeAmount('0.001', 'EUR')).toThrow();
  });

  it('saves every amount and fee the input accepts, including large values', () => {
    const workspace = createWorkspace('Large amounts', 'mainnet');
    for (const text of [
      '295714984.22',
      '999999999999.99',
      '1000000000000',
      '0.07',
      '1 234 567.89',
    ]) {
      const amount = parseFiatAmount(text)!;
      const fee = parseFeeAmount(text, 'EUR')!;
      const recorded = setTransactionFiat(workspace, txid, { amount, feeAmount: fee });
      expect(transactionFiat(recorded, txid)).toMatchObject({ amount, feeAmount: fee });
      expect(transactionFiatRecords(validateWorkspace(recorded, false))).toEqual(
        transactionFiatRecords(recorded),
      );
    }
    for (const text of ['20999999.99999999', '123456.12345678', '0.00000001']) {
      const fee = parseFeeAmount(text, 'BTC')!;
      const recorded = setTransactionFiat(workspace, txid, { feeAmount: fee, feeCurrency: 'BTC' });
      expect(transactionFiat(recorded, txid)).toMatchObject({ feeAmount: fee });
    }
    expect(() => setTransactionFiat(workspace, txid, { amount: 295714984.225 })).toThrow();
    expect(() =>
      setTransactionFiat(workspace, txid, { feeAmount: 123456.123456789, feeCurrency: 'BTC' }),
    ).toThrow();
  });

  it('fingerprints evidence files in chunks and refuses oversized files before reading', async () => {
    const bytes = new Uint8Array(1000).map((_, index) => index % 251);
    const file = new Blob([bytes]);
    expect(await sha256HexOfFile(file, 64)).toBe(await sha256Hex(bytes));
    expect(await sha256HexOfFile(new Blob([]))).toBe(await sha256Hex(new Uint8Array()));
    const huge = new Blob(['x']);
    Object.defineProperty(huge, 'size', { value: 2_000_000_000 });
    const slice = vi.spyOn(huge, 'slice');
    await expect(sha256HexOfFile(huge)).rejects.toThrow('The file is larger than 1 GB.');
    expect(slice).not.toHaveBeenCalled();
  });

  it('keeps evidence as name, local hash and note, one entry per file', async () => {
    const hash = await sha256Hex(new TextEncoder().encode('abc'));
    expect(hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const workspace = createWorkspace('Evidence', 'mainnet');
    let next = addFiatEvidence(workspace, txid, { name: 'kraken-trade.pdf', sha256: hash });
    next = addFiatEvidence(next, txid, { name: 'renamed.pdf', sha256: hash, note: 'Invoice' });
    expect(transactionFiat(next, txid)?.evidence).toEqual([
      { name: 'renamed.pdf', sha256: hash, note: 'Invoice' },
    ]);
    expect(() => addFiatEvidence(next, txid, { name: 'x', sha256: 'not-a-hash' })).toThrow();
    expect(removeFiatEvidence(next, txid, hash).annotations).toEqual(workspace.annotations);
  });

  it('derives price, net price and market price the same way for buys and sells', () => {
    const record = {
      currency: 'EUR' as const,
      amount: 1000,
      premiumPercent: 5,
      feeAmount: 10,
      feeCurrency: 'EUR' as const,
    };
    const buy = fiatPrices(record, 2_000_000, 'paid');
    expect(buy.price).toBe(50_000);
    expect(buy.netPrice).toBe(50_500);
    expect(buy.marketPrice).toBeCloseTo(47_619.05, 2);
    const sell = fiatPrices({ ...record, premiumPercent: -2 }, 2_000_000, 'received');
    expect(sell.price).toBe(50_000);
    expect(sell.netPrice).toBe(49_500);
    expect(sell.marketPrice).toBeCloseTo(51_020.41, 2);
    // A bitcoin fee never changes the fiat price; unknown stays unknown.
    expect(
      fiatPrices({ ...record, feeCurrency: 'BTC' }, 2_000_000, 'paid').netPrice,
    ).toBeUndefined();
    expect(fiatPrices({ currency: 'EUR', premiumPercent: 3 }, 2_000_000, 'paid')).toEqual({});
  });
});
