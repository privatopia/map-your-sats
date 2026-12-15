import { describe, expect, it } from 'vitest';
import { linkInflowToOutflows, unlinkInflow, type BridgeLink } from '../Annotations/bridges';
import { removeCounterparty } from '../Counterparties/counterparties';
import { createWorkspace } from '../createWorkspace';
import { importLightningEntries, removeLightningLedger } from '../Lightning/ledger';
import { confirmLightningTransfer } from '../Lightning/transfers';
import { saveRoundTrip } from '../Annotations/roundTrips';
import type { LightningEntry } from '../Lightning/lightningRecords';
import type { ProvenanceResult } from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { assetSwapLegKey, assetSwapSuggestions, confirmAssetSwapTrades } from './assetSwapTrades';
import { withCurrentTaxSources } from './currentTaxSources';
import { buildTradeLedger, type PriceAt } from './ledger';
import {
  confirmLightningPaymentSale,
  isUnderLightningThreshold,
  lightningPaymentSuggestions,
  lightningPaymentsOutsideFifo,
} from './lightningPaymentTrades';
import { unlinkRemovedLiquidTrades } from './liquidSwapTrades';
import { countsForTax } from './pooledFifo';
import { linkTradeToTransaction, tradesAfterTransactionRemoval, unlinkTrade } from './tradeEdits';
import { exportFifoYear, exportLedgerCsv, tradeNames } from './tradeExports';
import {
  ASSET_SWAP_SOURCE,
  BANK_MATCH_SOURCE,
  LIGHTNING_PAYMENT_SOURCE,
  TAX_CONFIRMED_SOURCE,
  withTradeRecords,
  type FiatPayment,
  type Trade,
} from './tradeRecords';
import {
  bankMatchTrade,
  countTradeForTax,
  stopCountingTradeForTax,
  taxConfirmationBlock,
  withBankMatchTrade,
} from './taxSources';

const id = (n: number) => `72000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const hash = (char: string) => char.repeat(64);
const LN = id(1);
const MERCHANT = id(2);
const SELLER = id(3);
const LINK = id(4);
const PAYMENT = id(5);
const TRADE = id(6);
const TX = hash('a');
const OUT_TX = hash('b');
const IN_TX = hash('c');
/** A flat market price: 100,000 EUR per BTC, so 1,000 sats are EUR 1. */
const priceAt: PriceAt = () => 100_000;

function base(): Workspace {
  return createWorkspace('Tax hooks', 'mainnet');
}

function withTrades(workspace: Workspace, entries: Trade[], fiatPayments?: FiatPayment[]) {
  return withTradeRecords(workspace, { entries, ...(fiatPayments && { fiatPayments }) });
}

const entry = (
  entryId: string,
  sats: number,
  time: string,
  kind: LightningEntry['kind'] = sats < 0 ? 'payment' : 'receipt',
  feeSats = 0,
): LightningEntry => ({
  id: entryId,
  time,
  msat: sats * 1000,
  feeMsat: feeSats * 1000,
  kind,
});

/** A Lightning account with payments of EUR 0.50, 5 and 200 and one receipt (synthetic). */
function lightningWorkspace(): Workspace {
  const workspace = base();
  workspace.counterparties = {
    definitions: [
      { id: LN, rampKind: 'own-account', boxKind: 'lightning' },
      { id: MERCHANT, rampKind: 'merchant' },
    ],
    links: [],
  };
  workspace.lightning = {
    ledgers: [
      {
        counterpartyId: LN,
        entries: [
          entry('small', -500, '2025-03-01T10:00:00.000Z'),
          entry('medium', -5_000, '2025-03-02T10:00:00.000Z', 'payment', 10),
          entry('large', -200_000, '2025-03-03T10:00:00.000Z', 'payment', 100),
          entry('gift', -50_000, '2025-12-31T23:30:00.000Z', 'payment', 0),
          entry('in', 300_000, '2025-02-01T10:00:00.000Z'),
        ],
      },
    ],
    settings: { ignoreBelowEur: 1 },
  };
  return workspace;
}

/** The workspace with these Bitcoin transactions loaded (synthetic, confirmed). */
function loaded(workspace: Workspace, ...txids: string[]): Workspace {
  const transactions = { ...workspace.chainData.transactions };
  for (const txid of txids)
    transactions[txid] = {
      txid,
      vin: [],
      vout: [],
      status: { kind: 'confirmed', blockHeight: 800_000, blocktime: 1_700_000_000 },
    };
  return { ...workspace, chainData: { ...workspace.chainData, transactions } };
}

describe('countsForTax and the version 11 sources', () => {
  it('admits a buy or sale with each new source and leaves the same trade by hand out', () => {
    const trades: Trade[] = [
      { id: id(11), kind: 'buy', txid: hash('1'), sats: 1000, source: BANK_MATCH_SOURCE },
      { id: id(12), kind: 'buy', txid: hash('2'), sats: 1000, source: TAX_CONFIRMED_SOURCE },
      {
        id: id(13),
        kind: 'sell',
        sats: 1000,
        occurredAt: '2025-03-03T10:00:00.000Z',
        lightningEntry: { counterpartyId: LN, entryId: 'large' },
        source: LIGHTNING_PAYMENT_SOURCE,
      },
      {
        id: id(14),
        kind: 'buy',
        txid: hash('3'),
        sats: 1000,
        bridgeId: LINK,
        source: ASSET_SWAP_SOURCE,
      },
      { id: id(15), kind: 'buy', txid: hash('4'), sats: 1000 },
      { id: id(16), txid: hash('5'), fiatAmount: 10, fiatCurrency: 'EUR' },
    ];
    const workspace = loaded(
      withTrades(lightningWorkspace(), trades),
      hash('1'),
      hash('2'),
      hash('3'),
    );
    const rows = new Map(buildTradeLedger(workspace, undefined).rows.map((row) => [row.id, row]));
    expect([11, 12, 13, 14].map((n) => countsForTax(rows.get(id(n))!))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(countsForTax(rows.get(id(15))!)).toBe(false);
    expect(countsForTax(rows.get(id(16))!)).toBe(false);
    // A Lightning entry is the trade's link.
    expect(rows.get(id(13))!.issues).not.toContain('link');
    expect(rows.get(id(13))!.issues).not.toContain('transaction-not-loaded');
    expect(rows.get(id(13))!.link).toBe('transaction');
  });

  it('leaves out a linked source whose transaction or Lightning entry is not there', () => {
    const trades: Trade[] = [
      { id: id(11), kind: 'buy', txid: hash('1'), sats: 1000, source: BANK_MATCH_SOURCE },
      { id: id(12), kind: 'buy', txid: hash('2'), sats: 1000, source: TAX_CONFIRMED_SOURCE },
      {
        id: id(13),
        kind: 'sell',
        sats: 1000,
        occurredAt: '2025-03-03T10:00:00.000Z',
        lightningEntry: { counterpartyId: LN, entryId: 'gone' },
        source: LIGHTNING_PAYMENT_SOURCE,
      },
      {
        id: id(14),
        kind: 'sell',
        sats: 1000,
        occurredAt: '2025-03-03T10:00:00.000Z',
        lightningEntry: { counterpartyId: LN, entryId: 'gone-too' },
        bridgeId: LINK,
        source: ASSET_SWAP_SOURCE,
      },
      { id: id(15), kind: 'buy', liquidTxid: hash('4'), sats: 1000, source: BANK_MATCH_SOURCE },
      { id: id(16), kind: 'buy', txid: hash('5'), sats: 1000, source: 'kraken-ledger' },
    ];
    const workspace = withTrades(lightningWorkspace(), trades);
    const rows = buildTradeLedger(workspace, undefined).rows;
    expect(rows.every((row) => row.issues.includes('transaction-not-loaded'))).toBe(true);
    expect(Object.fromEntries(rows.map((row) => [row.id, countsForTax(row)]))).toEqual({
      [id(11)]: false,
      [id(12)]: false,
      [id(13)]: false,
      [id(14)]: false,
      [id(15)]: false,
      // An importer's trade is its own evidence.
      [id(16)]: true,
    });
  });
});

describe('count a trade typed on a transaction (T2)', () => {
  it('sets the source and the derived kind, and undoes it', () => {
    const workspace = loaded(
      withTrades(base(), [{ id: TRADE, txid: TX, fiatAmount: 120, fiatCurrency: 'EUR' }]),
      TX,
    );
    expect(taxConfirmationBlock(workspace.trades!.entries[0])).toBe('not-buy-or-sell');
    expect(taxConfirmationBlock(workspace.trades!.entries[0], 'buy')).toBeUndefined();
    const counted = countTradeForTax(workspace, TRADE, 'buy');
    expect(counted.trades!.entries[0]).toMatchObject({
      kind: 'buy',
      txid: TX,
      fiatAmount: 120,
      source: TAX_CONFIRMED_SOURCE,
    });
    const rows = buildTradeLedger(counted, undefined).rows;
    expect(countsForTax(rows[0])).toBe(true);
    const undone = stopCountingTradeForTax(counted, TRADE);
    expect(undone.trades!.entries[0].source).toBeUndefined();
    expect(countsForTax(buildTradeLedger(undone, undefined).rows[0])).toBe(false);
  });

  it('refuses a trade without a transaction, with a source, or that is no buy or sale', () => {
    const workspace = withTrades(base(), [
      { id: id(21), kind: 'buy', sats: 1000, occurredAt: '2025-01-01' },
      { id: id(22), kind: 'buy', txid: hash('1'), source: 'kraken-ledger' },
      { id: id(23), kind: 'deposit', sats: 1000, txid: hash('2') },
    ]);
    expect(() => countTradeForTax(workspace, id(21))).toThrow('on a transaction');
    expect(() => countTradeForTax(workspace, id(22))).toThrow('already counts');
    expect(() => countTradeForTax(workspace, id(23))).toThrow('purchase or sale');
    expect(() => countTradeForTax(workspace, id(99))).toThrow('no longer part');
  });
});

describe('a confirmed outside payment (T1)', () => {
  const payment: FiatPayment = {
    id: PAYMENT,
    date: '2025-03-01',
    amount: 500,
    currency: 'EUR',
    direction: 'paid',
    counterpartyId: SELLER,
    externalRef: 'row-1',
    source: 'manual',
    status: 'open',
    rejectedCandidates: [`btc:${hash('9')}`],
  };

  it('builds a linked purchase or sale with the bank-match source', () => {
    expect(bankMatchTrade(payment, { kind: 'bitcoin', txid: TX }, {}, TRADE)).toEqual({
      id: TRADE,
      kind: 'buy',
      fiatAmount: 500,
      fiatCurrency: 'EUR',
      counterpartyId: SELLER,
      externalRef: 'row-1',
      txid: TX,
      source: BANK_MATCH_SOURCE,
    });
    expect(
      bankMatchTrade(
        { ...payment, direction: 'received' },
        { kind: 'lightning', counterpartyId: LN, entryId: 'large' },
        { sats: 200_100, occurredAt: '2025-03-03T10:00:00.000Z' },
        TRADE,
      ),
    ).toMatchObject({
      kind: 'sell',
      sats: 200_100,
      lightningEntry: { counterpartyId: LN, entryId: 'large' },
    });
    expect(() => bankMatchTrade(payment, { kind: 'liquid', txid: TX })).toThrow('BTC amount');
  });

  it('saves the trade and marks the payment matched in one edit', () => {
    const workspace = withTrades(base(), [], [payment]);
    const result = withBankMatchTrade(workspace, PAYMENT, { kind: 'bitcoin', txid: TX }, {}, TRADE);
    expect(result.tradeId).toBe(TRADE);
    expect(result.workspace.trades!.fiatPayments![0]).toEqual({
      ...(({ rejectedCandidates: _r, ...rest }) => rest)(payment),
      status: 'matched',
      tradeId: TRADE,
    });
    expect(() =>
      withBankMatchTrade(result.workspace, PAYMENT, { kind: 'bitcoin', txid: TX }),
    ).toThrow('already matched');
  });

  it('takes over a purchase typed on the transaction, and refuses an imported one', () => {
    const typed = withTrades(
      base(),
      [{ id: id(31), txid: TX, fiatAmount: 480, fiatCurrency: 'EUR', note: 'Bisq Easy' }],
      [payment],
    );
    const result = withBankMatchTrade(typed, PAYMENT, { kind: 'bitcoin', txid: TX });
    expect(result.tradeId).toBe(id(31));
    expect(result.workspace.trades!.entries).toEqual([
      {
        id: id(31),
        txid: TX,
        note: 'Bisq Easy',
        kind: 'buy',
        fiatAmount: 500,
        fiatCurrency: 'EUR',
        counterpartyId: SELLER,
        externalRef: 'row-1',
        source: BANK_MATCH_SOURCE,
      },
    ]);
    const imported = withTrades(
      base(),
      [{ id: id(32), kind: 'buy', txid: TX, source: 'kraken-ledger' }],
      [payment],
    );
    expect(() => withBankMatchTrade(imported, PAYMENT, { kind: 'bitcoin', txid: TX })).toThrow(
      'already has',
    );
  });

  it('does not carry a bank match to a different transaction', () => {
    const workspace = withCurrentTaxSources(
      withBankMatchTrade(
        withTrades(base(), [], [payment]),
        PAYMENT,
        { kind: 'bitcoin', txid: TX },
        { sats: 10_000, occurredAt: '2025-03-01T12:00:00.000Z' },
        TRADE,
      ).workspace,
    );
    const unlinked = unlinkTrade(workspace, TRADE);
    expect(unlinked.trades!.entries[0].source).toBeUndefined();
    expect(unlinked.trades!.entries[0].txid).toBeUndefined();
    expect(unlinked.trades!.fiatPayments![0].status).toBe('matched');
    const relinked = withCurrentTaxSources(linkTradeToTransaction(unlinked, TRADE, hash('d')));
    expect(relinked.trades!.entries[0].txid).toBe(hash('d'));
    expect(relinked.trades!.entries[0].source).toBeUndefined();
    expect(countsForTax(buildTradeLedger(loaded(relinked, hash('d')), undefined).rows[0])).toBe(
      false,
    );

    const removed = tradesAfterTransactionRemoval(workspace, (txid) => txid === TX);
    expect(removed.trades!.entries[0].source).toBeUndefined();
  });

  it('loses the source with its Liquid transaction', () => {
    const workspace = withTrades(base(), [
      { id: TRADE, kind: 'buy', sats: 10_000, liquidTxid: TX, source: BANK_MATCH_SOURCE },
    ]);
    const after = unlinkRemovedLiquidTrades(workspace, () => true);
    expect(after.trades!.entries[0].source).toBeUndefined();
    expect(after.trades!.entries[0].liquidTxid).toBeUndefined();
  });

  it('follows its Lightning entry: out with the ledger, back with it', () => {
    const workspace = withTrades(
      lightningWorkspace(),
      [
        {
          id: TRADE,
          kind: 'buy',
          fiatAmount: payment.amount,
          fiatCurrency: payment.currency,
          sats: 300_000,
          occurredAt: '2025-02-01T10:00:00.000Z',
          lightningEntry: { counterpartyId: LN, entryId: 'in' },
          source: BANK_MATCH_SOURCE,
        },
      ],
      [{ ...payment, status: 'matched', tradeId: TRADE, rejectedCandidates: undefined }],
    );
    const removed = withCurrentTaxSources(removeLightningLedger(workspace, LN));
    expect(removed.trades!.entries[0].source).toBeUndefined();
    expect(removed.trades!.entries[0].lightningEntry).toEqual({
      counterpartyId: LN,
      entryId: 'in',
    });
    const back = withCurrentTaxSources({ ...removed, lightning: workspace.lightning });
    expect(back.trades!.entries[0].source).toBe(BANK_MATCH_SOURCE);
  });
});

describe('Lightning payments to someone else (T4)', () => {
  const explained = (workspace: Workspace, entryId: string, sentToSomeoneElse?: boolean) => {
    workspace.lightning!.explanations = [
      ...(workspace.lightning!.explanations ?? []),
      {
        counterpartyId: LN,
        entryId,
        ...(sentToSomeoneElse !== undefined && { sentToSomeoneElse }),
      },
    ];
    return workspace;
  };

  it('suggests a sale only for a payment explained as sent to someone else, and records it', () => {
    const workspace = explained(explained(lightningWorkspace(), 'large', true), 'medium', false);
    const suggestions = lightningPaymentSuggestions(workspace);
    expect(suggestions.relinks).toEqual([]);
    expect(suggestions.sales).toEqual([
      {
        ref: { counterpartyId: LN, entryId: 'large' },
        occurredAt: '2025-03-03T10:00:00.000Z',
        sats: 200_100,
      },
    ]);
    const recorded = confirmLightningPaymentSale(workspace, suggestions.sales[0].ref, TRADE);
    expect(recorded.trades!.entries).toEqual([
      {
        id: TRADE,
        kind: 'sell',
        sats: 200_100,
        occurredAt: '2025-03-03T10:00:00.000Z',
        lightningEntry: { counterpartyId: LN, entryId: 'large' },
        source: LIGHTNING_PAYMENT_SOURCE,
      },
    ]);
    expect(lightningPaymentSuggestions(recorded).sales).toEqual([]);
    expect(() => confirmLightningPaymentSale(recorded, suggestions.sales[0].ref)).toThrow(
      'already recorded',
    );
    expect(() =>
      confirmLightningPaymentSale(workspace, { counterpartyId: LN, entryId: 'medium' }),
    ).toThrow('not marked');
    // The ledger takes it in German FIFO.
    expect(countsForTax(buildTradeLedger(recorded, undefined).rows[0])).toBe(true);
  });

  it('treats a recipient that is no own account as someone else', () => {
    const workspace = lightningWorkspace();
    workspace.lightning!.explanations = [
      { counterpartyId: LN, entryId: 'large', recipientId: MERCHANT },
      { counterpartyId: LN, entryId: 'medium', recipientId: LN },
    ];
    expect(lightningPaymentSuggestions(workspace).sales.map((r) => r.ref.entryId)).toEqual([
      'large',
    ]);
  });

  it('leaves out own transfers and payments of a round trip', () => {
    const workspace = withTrades(
      explained(explained(lightningWorkspace(), 'large', true), 'gift', true),
      [
        {
          id: id(42),
          kind: 'deposit',
          sats: 200_000,
          occurredAt: '2025-03-03T10:00:30.000Z',
          paymentHash: hash('d'),
        },
      ],
    );
    workspace.lightning!.transfers = [
      {
        id: id(41),
        from: { counterpartyId: LN, entryId: 'large' },
        to: { tradeId: id(42) },
        basis: 'manual',
        status: 'confirmed',
      },
    ];
    workspace.annotations.bridges = [
      {
        id: LINK,
        kind: 'link',
        outflowOutputIds: [],
        inflowTransactionIds: [IN_TX],
        provider: 'other',
        medium: 'ecash',
        outflowEntries: [{ counterpartyId: LN, entryId: 'gift' }],
      },
    ];
    expect(lightningPaymentSuggestions(workspace).sales).toEqual([]);
  });

  it('takes the source away when the answer changes, and offers the sale again', () => {
    const workspace = confirmLightningPaymentSale(
      explained(lightningWorkspace(), 'large', true),
      { counterpartyId: LN, entryId: 'large' },
      TRADE,
    );
    workspace.lightning!.explanations = [
      { counterpartyId: LN, entryId: 'large', sentToSomeoneElse: false },
    ];
    const changed = withCurrentTaxSources(workspace);
    expect(changed.trades!.entries[0].source).toBeUndefined();
    expect(countsForTax(buildTradeLedger(changed, undefined).rows[0])).toBe(false);
    changed.lightning!.explanations = [
      { counterpartyId: LN, entryId: 'large', sentToSomeoneElse: true },
    ];
    const offered = lightningPaymentSuggestions(changed);
    expect(offered.sales).toEqual([]);
    expect(offered.relinks.map((record) => record.unlinkedTradeId)).toEqual([TRADE]);
    const relinked = confirmLightningPaymentSale(changed, offered.relinks[0].ref);
    expect(relinked.trades!.entries).toHaveLength(1);
    expect(relinked.trades!.entries[0].source).toBe(LIGHTNING_PAYMENT_SOURCE);
    // Removing the account takes it again.
    const removed = withCurrentTaxSources(removeCounterparty(relinked, LN));
    expect(removed.trades!.entries[0].source).toBeUndefined();
  });

  it('judges the threshold at the price of the payment, never small without one', () => {
    expect(isUnderLightningThreshold(999, '2025-01-01T00:00:00Z', 1, priceAt)).toBe(true);
    expect(isUnderLightningThreshold(1_000, '2025-01-01T00:00:00Z', 1, priceAt)).toBe(false);
    expect(isUnderLightningThreshold(1, '2025-01-01T00:00:00Z', 0, priceAt)).toBe(false);
    expect(isUnderLightningThreshold(1, '2025-01-01T00:00:00Z', 10, () => undefined)).toBe(false);
  });

  it('sums the payments left out of FIFO per German tax year', () => {
    const workspace = explained(
      explained(
        confirmLightningPaymentSale(explained(lightningWorkspace(), 'large', true), {
          counterpartyId: LN,
          entryId: 'large',
        }),
        'gift',
        true,
      ),
      'medium',
      undefined,
    );
    const years = lightningPaymentsOutsideFifo(workspace, priceAt);
    // 'gift' is 23:30 UTC on 31 December: 2026 in Berlin.
    expect([...years.keys()].sort()).toEqual([2025, 2026]);
    expect(years.get(2025)).toEqual({
      year: 2025,
      count: 2,
      sats: 500 + 5_010,
      eur: 5.51,
      unpriced: 0,
      ignored: 1,
      unanswered: 1,
      unconfirmed: 0,
      thresholdEur: 1,
    });
    expect(years.get(2026)).toMatchObject({ count: 1, sats: 50_000, unconfirmed: 1 });
    expect(lightningPaymentsOutsideFifo(base(), priceAt).size).toBe(0);
  });
});

describe('round trips through another asset (T5)', () => {
  const monero: BridgeLink = {
    id: LINK,
    kind: 'link',
    outflowOutputIds: [`out:${OUT_TX}:1`],
    inflowTransactionIds: [IN_TX],
    provider: 'other',
    medium: 'monero',
  };
  const provenance = {
    transactions: new Map([
      [
        OUT_TX,
        {
          externalOutputs: [
            { outputId: `out:${OUT_TX}:1`, vout: 1, valueSats: 200_000, payable: true },
          ],
          ownOutputIds: [],
        },
      ],
      [IN_TX, { externalOutputs: [], ownOutputIds: [`out:${IN_TX}:0`] }],
    ]),
    outputs: new Map([[`out:${IN_TX}:0`, { valueSats: 190_000 }]]),
  } as unknown as Pick<ProvenanceResult, 'transactions' | 'outputs'>;

  function roundTrip(link: BridgeLink = monero): Workspace {
    const workspace = base();
    workspace.annotations.bridges = [link];
    return workspace;
  }

  it('suggests a sale out and a purchase back, and records both', () => {
    const suggestions = assetSwapSuggestions(roundTrip(), provenance);
    expect(suggestions.sales).toEqual([
      {
        bridgeId: LINK,
        medium: 'monero',
        kind: 'sell',
        chain: 'bitcoin',
        txid: OUT_TX,
        sats: 200_000,
      },
    ]);
    expect(suggestions.purchases).toEqual([
      {
        bridgeId: LINK,
        medium: 'monero',
        kind: 'buy',
        chain: 'bitcoin',
        txid: IN_TX,
        sats: 190_000,
      },
    ]);
    const keys = [...suggestions.sales, ...suggestions.purchases].map(assetSwapLegKey);
    const recorded = confirmAssetSwapTrades(roundTrip(), provenance, keys, [id(51), id(52)]);
    expect(recorded.trades!.entries).toEqual([
      {
        id: id(51),
        kind: 'sell',
        sats: 200_000,
        txid: OUT_TX,
        source: ASSET_SWAP_SOURCE,
        bridgeId: LINK,
      },
      {
        id: id(52),
        kind: 'buy',
        sats: 190_000,
        txid: IN_TX,
        source: ASSET_SWAP_SOURCE,
        bridgeId: LINK,
      },
    ]);
    const after = assetSwapSuggestions(recorded, provenance);
    expect([...after.sales, ...after.purchases, ...after.relinks]).toEqual([]);
    expect(() => confirmAssetSwapTrades(recorded, provenance, keys)).toThrow('already recorded');
  });

  it('suggests nothing for ecash, a custodial service, a swap or a link without a medium', () => {
    for (const medium of ['ecash', 'custodial', 'other', undefined] as const) {
      const link = { ...monero, ...(medium ? { medium } : { medium: undefined }) };
      const suggestions = assetSwapSuggestions(roundTrip(link), provenance);
      expect([...suggestions.sales, ...suggestions.purchases, ...suggestions.blocked]).toEqual([]);
    }
  });

  it('never guesses an unknown amount, and does not record over another trade', () => {
    const unknown = assetSwapSuggestions(roundTrip(), undefined);
    expect(unknown.blocked.map((leg) => leg.blocked)).toEqual(['amount-unknown', 'amount-unknown']);
    const typed = withTrades(roundTrip(), [{ id: id(53), kind: 'buy', txid: IN_TX, sats: 1 }]);
    const suggestions = assetSwapSuggestions(typed, provenance);
    expect(suggestions.blocked).toMatchObject([{ txid: IN_TX, blocked: 'has-trade' }]);
    expect(() =>
      confirmAssetSwapTrades(typed, provenance, suggestions.blocked.map(assetSwapLegKey)),
    ).toThrow('already has');
  });

  it('takes the source away when the link loses the payment, and offers it again', () => {
    const recorded = confirmAssetSwapTrades(
      roundTrip(),
      provenance,
      [`buy:bitcoin:${IN_TX}`, `sell:bitcoin:${OUT_TX}`],
      [id(52), id(51)],
    );
    const unlinked = withCurrentTaxSources(unlinkInflow(recorded, IN_TX));
    expect(unlinked.annotations.bridges).toBeUndefined();
    expect(unlinked.trades!.entries.map((trade) => trade.source)).toEqual([undefined, undefined]);
    expect(unlinked.trades!.entries.map((trade) => trade.bridgeId)).toEqual([LINK, LINK]);
    // The round trip linked again (a new link ID) offers the earlier trades for relinking.
    const again = linkInflowToOutflows(unlinked, {
      id: id(60),
      inflowTransactionId: IN_TX,
      outflowOutputIds: [`out:${OUT_TX}:1`],
      provider: 'other',
    });
    again.annotations.bridges = again.annotations.bridges!.map((link) => ({
      ...link,
      medium: 'other-asset' as const,
    }));
    const offered = assetSwapSuggestions(again, provenance);
    expect(offered.relinks.map((leg) => leg.unlinkedTradeId).sort()).toEqual([id(51), id(52)]);
    const relinked = confirmAssetSwapTrades(
      again,
      provenance,
      offered.relinks.map(assetSwapLegKey),
    );
    expect(relinked.trades!.entries).toHaveLength(2);
    expect(relinked.trades!.entries.every((trade) => trade.source === ASSET_SWAP_SOURCE)).toBe(
      true,
    );
    expect(relinked.trades!.entries.every((trade) => trade.bridgeId === id(60))).toBe(true);
  });
});

describe('exports', () => {
  it('names the source of every trade in the ledger CSV', () => {
    const workspace = withTrades(base(), [
      {
        id: TRADE,
        kind: 'buy',
        sats: 1_000,
        occurredAt: '2025-01-01',
        txid: TX,
        source: TAX_CONFIRMED_SOURCE,
      },
    ]);
    const [header, line] = exportLedgerCsv(
      buildTradeLedger(workspace, undefined).rows,
      tradeNames(workspace),
    )
      .trim()
      .split('\r\n');
    const cells = Object.fromEntries(
      header.split(',').map((name, i) => [name, line.split(',')[i]]),
    );
    expect(cells.source).toBe(TAX_CONFIRMED_SOURCE);
  });

  it('states the new sources, round trips and the Lightning payments left out in the method block', () => {
    const report = { year: 2025, slices: [], review: [], within: 0, over: 0, unresolvedSats: 0 };
    const method = (csv: string, topic: string) =>
      csv.split('\r\n').find((line) => line.includes('Method: ' + topic));
    const without = exportFifoYear(report);
    expect(method(without, 'Trades')).toContain('bank-match');
    expect(method(without, 'Trades')).toContain('tax-confirmed');
    expect(method(without, 'Round trips')).toContain('Monero');
    expect(method(without, 'Lightning payments')).toBeUndefined();
    const left = lightningPaymentsOutsideFifo(lightningWorkspace(), priceAt);
    const withLightning = exportFifoYear(report, undefined, undefined, undefined, {
      lightningPayments: left,
    });
    expect(method(withLightning, 'Lightning payments')).toContain(
      '2025: 3 payments, 205,610 sats, EUR 205.61 at market price, threshold EUR 1',
    );
    const none = exportFifoYear({ ...report, year: 2024 }, undefined, undefined, undefined, {
      lightningPayments: left,
    });
    expect(method(none, 'Lightning payments')).toContain('2024: none');
  });
});

describe('confirmed tax sources follow their evidence on every edit', () => {
  const LN2 = id(81);
  const OWN = id(82);
  const sale = (entryId = 'large', source = LIGHTNING_PAYMENT_SOURCE): Trade => ({
    id: TRADE,
    kind: 'sell',
    sats: 200_100,
    occurredAt: '2025-03-03T10:00:00.000Z',
    lightningEntry: { counterpartyId: LN, entryId },
    source,
    ...(source === ASSET_SWAP_SOURCE && { bridgeId: LINK }),
  });
  /** `large` answered as sent to someone else, with its sale confirmed. */
  function soldWorkspace(): Workspace {
    const workspace = lightningWorkspace();
    workspace.counterparties!.definitions.push({
      id: LN2,
      rampKind: 'own-account',
      boxKind: 'lightning',
    });
    workspace.lightning!.ledgers[0].entries = workspace.lightning!.ledgers[0].entries.map(
      (entry) => (entry.id === 'large' ? { ...entry, paymentHash: hash('e') } : entry),
    );
    workspace.lightning!.explanations = [
      { counterpartyId: LN, entryId: 'large', sentToSomeoneElse: true },
    ];
    return confirmLightningPaymentSale(workspace, { counterpartyId: LN, entryId: 'large' }, TRADE);
  }

  it('gives a matched purchase its source back when the same ledger is imported again', () => {
    const payment: FiatPayment = {
      id: PAYMENT,
      date: '2025-02-01',
      amount: 300,
      currency: 'EUR',
      direction: 'paid',
      source: 'manual',
      status: 'matched',
      tradeId: TRADE,
    };
    const workspace = withTrades(
      lightningWorkspace(),
      [
        {
          id: TRADE,
          kind: 'buy',
          fiatAmount: payment.amount,
          fiatCurrency: payment.currency,
          sats: 300_000,
          occurredAt: '2025-02-01T10:00:00.000Z',
          lightningEntry: { counterpartyId: LN, entryId: 'in' },
          source: BANK_MATCH_SOURCE,
        },
      ],
      [payment],
    );
    const removed = withCurrentTaxSources(removeLightningLedger(workspace, LN));
    expect(removed.trades!.entries[0].source).toBeUndefined();
    const back = withCurrentTaxSources(
      importLightningEntries(removed, LN, workspace.lightning!.ledgers[0].entries).workspace,
    );
    expect(back.trades!.entries[0].source).toBe(BANK_MATCH_SOURCE);
    expect(countsForTax(buildTradeLedger(back, undefined).rows[0])).toBe(true);
  });

  it('takes a round trip trade on a Lightning entry out with its ledger or account', () => {
    const workspace = withTrades(lightningWorkspace(), [sale('large', ASSET_SWAP_SOURCE)]);
    workspace.annotations.bridges = [
      {
        id: LINK,
        kind: 'link',
        outflowOutputIds: [],
        inflowTransactionIds: [IN_TX],
        provider: 'other',
        medium: 'monero',
        outflowEntries: [{ counterpartyId: LN, entryId: 'large' }],
      },
    ];
    for (const after of [removeLightningLedger(workspace, LN), removeCounterparty(workspace, LN)])
      expect(withCurrentTaxSources(after).trades!.entries[0].source).toBeUndefined();
  });

  it('takes a sale out when the matching receipt of another own account is imported', () => {
    const workspace = soldWorkspace();
    const imported = withCurrentTaxSources(
      importLightningEntries(workspace, LN2, [
        { ...entry('got', 200_000, '2025-03-03T10:00:05.000Z'), paymentHash: hash('e') },
      ]).workspace,
    );
    expect(imported.trades!.entries[0].source).toBeUndefined();
    expect(countsForTax(buildTradeLedger(imported, undefined).rows[0])).toBe(false);
  });

  it('takes a sale out when the user pairs the payment with an own receipt', () => {
    const workspace = soldWorkspace();
    workspace.lightning!.ledgers.push({
      counterpartyId: LN2,
      entries: [entry('got', 200_000, '2025-03-03T11:00:00.000Z')],
    });
    // Nothing changed for the sale until the pair is confirmed.
    const current = withCurrentTaxSources(workspace);
    expect(withCurrentTaxSources(current)).toBe(current);
    const paired = withCurrentTaxSources(
      confirmLightningTransfer(
        workspace,
        { counterpartyId: LN, entryId: 'large' },
        { counterpartyId: LN2, entryId: 'got' },
        'manual',
        () => id(83),
      ),
    );
    expect(paired.trades!.entries[0].source).toBeUndefined();
  });

  it('takes a sale out when its payment joins a round trip', () => {
    const linked = saveRoundTrip(soldWorkspace(), {
      id: LINK,
      outflowEntries: [{ counterpartyId: LN, entryId: 'large' }],
      inflowTransactionIds: [IN_TX],
      medium: 'ecash',
    });
    expect(withCurrentTaxSources(linked).trades!.entries[0].source).toBeUndefined();
  });

  it('forgets the answers that name a removed counterparty', () => {
    const workspace = lightningWorkspace();
    workspace.counterparties!.definitions.push({ id: OWN, rampKind: 'own-account' });
    workspace.lightning!.explanations = [
      { counterpartyId: LN, entryId: 'large', recipientId: OWN },
      { counterpartyId: LN, entryId: 'medium', recipientId: MERCHANT, sentToSomeoneElse: true },
      { counterpartyId: LN, entryId: 'gift', recipientId: MERCHANT },
      { counterpartyId: LN, entryId: 'in', senderId: OWN },
    ];
    const withoutOwn = removeCounterparty(workspace, OWN);
    expect(withoutOwn.lightning!.explanations).toEqual([
      { counterpartyId: LN, entryId: 'medium', recipientId: MERCHANT, sentToSomeoneElse: true },
      { counterpartyId: LN, entryId: 'gift', recipientId: MERCHANT },
    ]);
    // The payment to the removed own account asks again instead of becoming a sale.
    expect(lightningPaymentSuggestions(withoutOwn).sales.map((r) => r.ref.entryId)).toEqual([
      'medium',
      'gift',
    ]);
    // A sale confirmed for a payment named only by its recipient leaves with the recipient; an
    // explicit "someone else" stays without the name.
    const sold = confirmLightningPaymentSale(withoutOwn, { counterpartyId: LN, entryId: 'gift' });
    const withoutMerchant = removeCounterparty(sold, MERCHANT);
    expect(withoutMerchant.lightning!.explanations).toEqual([
      { counterpartyId: LN, entryId: 'medium', sentToSomeoneElse: true },
    ]);
    expect(withCurrentTaxSources(withoutMerchant).trades!.entries[0].source).toBeUndefined();
  });
});

describe('round trips through another asset: one sale per transaction', () => {
  const SECOND = id(91);
  const out = (vout: number) => `out:${OUT_TX}:${vout}`;
  const provenance = {
    transactions: new Map([
      [
        OUT_TX,
        {
          externalOutputs: [
            { outputId: out(1), vout: 1, valueSats: 10_000, payable: true },
            { outputId: out(2), vout: 2, valueSats: 40_000, payable: true },
          ],
          ownOutputIds: [],
        },
      ],
      [IN_TX, { externalOutputs: [], ownOutputIds: [] }],
      [hash('f'), { externalOutputs: [], ownOutputIds: [] }],
    ]),
    outputs: new Map(),
  } as unknown as Pick<ProvenanceResult, 'transactions' | 'outputs'>;
  const link = (linkId: string, outputs: string[], inflow: string): BridgeLink => ({
    id: linkId,
    kind: 'link',
    outflowOutputIds: outputs,
    inflowTransactionIds: [inflow],
    provider: 'other',
    medium: 'monero',
  });

  it('records the outputs of every link as one sale when they split one transaction', () => {
    const workspace = base();
    workspace.annotations.bridges = [
      link(SECOND, [out(2)], hash('f')),
      link(LINK, [out(1)], IN_TX),
    ];
    const { sales } = assetSwapSuggestions(workspace, provenance);
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ txid: OUT_TX, sats: 50_000, bridgeId: LINK });
    const recorded = confirmAssetSwapTrades(
      workspace,
      provenance,
      [assetSwapLegKey(sales[0])],
      [TRADE],
    );
    expect(recorded.trades!.entries).toEqual([
      expect.objectContaining({ id: TRADE, sats: 50_000, bridgeId: LINK }),
    ]);
    expect(
      assetSwapSuggestions(recorded, provenance).blocked.filter((leg) => leg.kind === 'sell'),
    ).toEqual([]);
  });

  it('takes the sale out when its outputs change, and links it again at the new amount', () => {
    const workspace = base();
    workspace.annotations.bridges = [link(LINK, [out(1), out(2)], IN_TX)];
    const recorded = confirmAssetSwapTrades(
      workspace,
      provenance,
      [`sell:bitcoin:${OUT_TX}`],
      [TRADE],
    );
    const answered = withTradeRecords(recorded, {
      entries: [
        {
          ...recorded.trades!.entries[0],
          fiatAmount: 25,
          fiatCurrency: 'EUR',
          fiatAmountSource: 'entered',
        },
      ],
    });
    expect(answered.trades!.entries[0].sats).toBe(50_000);
    const narrowed = withCurrentTaxSources(
      saveRoundTrip(answered, {
        id: LINK,
        outflowOutputIds: [out(1)],
        inflowTransactionIds: [IN_TX],
        medium: 'monero',
      }),
    );
    expect(taxConfirmationBlock(narrowed.trades!.entries[0])).toBe('derived-trade');
    expect(() => countTradeForTax(narrowed, TRADE)).toThrow(/round trip/);
    expect(narrowed.trades!.entries[0].source).toBeUndefined();
    // Without the amount of the outputs the earlier sale is not linked again.
    expect(assetSwapSuggestions(narrowed, undefined).relinks).toEqual([]);
    const offered = assetSwapSuggestions(narrowed, provenance);
    expect(offered.relinks).toMatchObject([{ unlinkedTradeId: TRADE, sats: 10_000 }]);
    const relinked = confirmAssetSwapTrades(narrowed, provenance, [
      assetSwapLegKey(offered.relinks[0]),
    ]);
    const trade = relinked.trades!.entries[0];
    expect(trade).toMatchObject({ sats: 10_000, source: ASSET_SWAP_SOURCE, bridgeId: LINK });
    // The EUR amount answered for 50,000 sats is asked again for 10,000.
    expect(trade.fiatAmount).toBeUndefined();
    expect(trade.fiatAmountSource).toBeUndefined();
  });
});
