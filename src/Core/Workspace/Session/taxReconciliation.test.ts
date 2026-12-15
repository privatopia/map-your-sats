import { describe, expect, it, vi } from 'vitest';
import { saveRoundTrip } from '../Annotations/roundTrips';
import { saveCounterparty } from '../Counterparties/counterparties';
import { createWorkspace } from '../createWorkspace';
import { importLightningEntries, removeLightningLedger } from '../Lightning/ledger';
import type { LightningEntry } from '../Lightning/lightningRecords';
import { confirmLightningTransfer, enableLightningHashTransfers } from '../Lightning/transfers';
import { parseWorkspace } from '../Persistence';
import { importTradeDrafts } from '../Trades/addTradeDrafts';
import {
  assetSwapLegKey,
  assetSwapSuggestions,
  confirmAssetSwapTrades,
} from '../Trades/assetSwapTrades';
import { withCurrentTaxSources } from '../Trades/currentTaxSources';
import { buildTradeLedger } from '../Trades/ledger';
import { confirmLightningPaymentSale } from '../Trades/lightningPaymentTrades';
import { countsForTax } from '../Trades/pooledFifo';
import { withBankMatchTrade } from '../Trades/taxSources';
import { removeTrade, saveTrade } from '../Trades/tradeEdits';
import type { Workspace } from '../workspace';
import { WorkspaceStore } from './WorkspaceStore';

const id = (n: number) => '77000000-0000-4000-8000-' + String(n).padStart(12, '0');
const A = id(1),
  B = id(2),
  TRADE = id(3),
  EXCHANGE = id(4),
  PAYMENT = id(5);
const time = '2025-03-03T10:00:00.000Z';
const hash = 'a'.repeat(64);
const from = { counterpartyId: A, entryId: 'sent' };
const to = { counterpartyId: B, entryId: 'alby:1' };
const sent: LightningEntry = {
  id: from.entryId,
  time,
  kind: 'payment',
  msat: -50000000,
  feeMsat: 10000,
};
const received: LightningEntry = {
  id: to.entryId,
  time,
  kind: 'receipt',
  msat: 50000000,
  feeMsat: 0,
};

function open(initial: Workspace) {
  const store = new WorkspaceStore({
    list: () => [],
    initialError: '',
    assertCurrent: vi.fn(),
    load: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
    readFile: vi.fn(),
    exportFile: vi.fn(),
  });
  store.open(initial, 'synthetic');
  const current = () => store.getUnlocked(initial.id)!.data;
  return {
    ...store.getUnlocked(initial.id)!,
    current,
    counts: () => pool(current()).includes(TRADE),
  };
}
function pool(workspace: Workspace) {
  return buildTradeLedger(workspace, undefined)
    .rows.filter(countsForTax)
    .filter((row) => row.kind === 'buy' || row.kind === 'sell')
    .map((row) => row.id)
    .sort();
}
function base() {
  const workspace = saveCounterparty(
    saveCounterparty(createWorkspace('Tax evidence', 'mainnet'), { id: A, name: 'Alpha' }),
    { id: B, name: 'Beta' },
  );
  workspace.counterparties = {
    definitions: [A, B].map((account) => ({
      id: account,
      rampKind: 'own-account',
      boxKind: 'lightning',
    })),
    links: [],
  };
  return workspace;
}
function sale() {
  const w = importLightningEntries(base(), A, [{ ...sent, paymentHash: hash }]).workspace;
  w.lightning!.explanations = [{ ...from, sentToSomeoneElse: true }];
  return confirmLightningPaymentSale(w, from, TRADE);
}
function purchase(receipt = received) {
  const w = importLightningEntries(base(), B, [receipt]).workspace;
  w.trades = {
    entries: [],
    fiatPayments: [
      {
        id: PAYMENT,
        amount: 20,
        currency: 'EUR',
        date: '2025-03-03',
        direction: 'paid',
        source: 'manual',
        status: 'open',
      },
    ],
  };
  return withBankMatchTrade(
    w,
    PAYMENT,
    { kind: 'lightning', ...to },
    { sats: 50000, occurredAt: time },
    TRADE,
  ).workspace;
}
function exchange(w: Workspace, kind: 'withdrawal' | 'deposit', legacy = false) {
  return importTradeDrafts(
    w,
    {
      target: {},
      drafts: [
        {
          kind,
          source: legacy ? 'strike' : 'river',
          sats: 50000,
          occurredAt: time,
          ...(legacy ? { note: 'Lightning payment hash ' + hash } : { paymentHash: hash }),
        },
      ],
    },
    { createId: () => EXCHANGE, colors: { kyc: '#444444', noKyc: '#555555' } },
  ).workspace;
}

describe('tax evidence at workspace publication', () => {
  it('reconciles an unlocked document before publication without scheduling a migration write', async () => {
    const initial = exchange(sale(), 'deposit');
    const saved = { id: initial.id, publicName: initial.name, savedAt: time };
    const save = vi.fn();
    const store = new WorkspaceStore({
      list: () => [saved],
      initialError: '',
      assertCurrent: vi.fn(),
      load: async () => initial,
      save,
      remove: vi.fn(),
      readFile: vi.fn(),
      exportFile: vi.fn(),
    });
    const seen: string[][] = [];
    store.subscribe(() => {
      const data = store.getUnlocked(initial.id)?.data;
      if (data) seen.push(pool(data));
    });
    await store.unlock(saved, 'synthetic');
    expect(seen).toEqual([[]]);
    await store.persist(initial.id);
    expect(save).not.toHaveBeenCalled();
  });

  it.each([9, 10, 11])('preserves ordinary FIFO rows when opening a v%s workspace', (version) => {
    const w = base();
    w.trades = {
      entries: [
        {
          id: TRADE,
          source: 'kraken-ledger',
          kind: 'buy',
          sats: 100000,
          occurredAt: time,
          fiatAmount: 10,
          fiatCurrency: 'EUR',
        },
        {
          id: EXCHANGE,
          source: 'river',
          kind: 'sell',
          sats: 30000,
          occurredAt: '2025-03-04',
          fiatAmount: 9,
          fiatCurrency: 'EUR',
        },
      ],
    };
    const current = open(parseWorkspace({ ...w, version })).current();
    expect(buildTradeLedger(current, undefined).rows.filter(countsForTax)).toEqual(
      buildTradeLedger(w, undefined).rows.filter(countsForTax),
    );
  });

  it.each([false, true])(
    'reconciles an exchange deposit on open, import, edit and history (legacy note %s)',
    (legacy) => {
      const initial = sale();
      expect(open(exchange(initial, 'deposit', legacy)).counts()).toBe(false);
      const session = open(initial);
      expect(session.counts()).toBe(true);
      session.edit((w) => exchange(w, 'deposit', legacy));
      expect(session.counts()).toBe(false);
      session.undo();
      expect(session.counts()).toBe(true);
      session.redo();
      expect(session.counts()).toBe(false);
      session.edit((w) =>
        saveTrade(w, { ...w.trades!.entries[1], paymentHash: undefined, note: 'unrelated' }),
      );
      expect(session.counts()).toBe(true);
      session.edit((w) => saveTrade(w, { ...w.trades!.entries[1], paymentHash: hash }));
      expect(session.counts()).toBe(false);
      session.edit((w) => removeTrade(w, EXCHANGE));
      expect(session.counts()).toBe(true);
    },
  );

  it('only restores a bank purchase against its original receipt and amount, even after reopening', () => {
    const session = open(purchase());
    expect(session.counts()).toBe(true);
    session.edit((w) => removeLightningLedger(w, B));
    const removed = parseWorkspace(session.current());
    expect(pool(removed)).toEqual([]);
    for (const other of [
      { ...received, id: 'alby:2' },
      { ...sent, id: received.id },
      { ...received, msat: 50001000 },
      { ...received, kind: 'deposit' as const },
      { ...received, time: '2025-03-04T10:00:00.000Z' },
    ]) {
      const reopened = open(removed);
      reopened.edit((w) => importLightningEntries(w, B, [other]).workspace);
      expect(reopened.counts()).toBe(false);
      reopened.edit((w) => removeLightningLedger(w, B));
      reopened.edit((w) => importLightningEntries(w, B, [received]).workspace);
      expect(reopened.counts()).toBe(true);
    }
  });

  it.each(['manual', 'amount-time', 'hash', 'exchange'] as const)(
    'keeps a bank match visible but out of FIFO on an own transfer via %s',
    (basis) => {
      const receipt =
        basis === 'hash' || basis === 'exchange' ? { ...received, paymentHash: hash } : received;
      const session = open(purchase(receipt));
      expect(session.counts()).toBe(true);
      session.edit((w) => {
        if (basis === 'exchange') return exchange(w, 'withdrawal');
        const imported = importLightningEntries(w, A, [
          basis === 'hash' ? { ...sent, paymentHash: hash } : sent,
        ]).workspace;
        return basis === 'hash' ? imported : confirmLightningTransfer(imported, from, to, basis);
      });
      expect(session.counts()).toBe(false);
      expect(session.current().trades!.fiatPayments![0]).toMatchObject({
        status: 'matched',
        tradeId: TRADE,
      });
      session.edit((w) => removeLightningLedger(w, B));
      session.edit((w) => importLightningEntries(w, B, [receipt]).workspace);
      expect(session.counts()).toBe(false);
      session.edit((w) =>
        basis === 'exchange' ? removeTrade(w, EXCHANGE) : removeLightningLedger(w, A),
      );
      expect(session.counts()).toBe(true);
    },
  );

  it.each(['monero', 'other-asset'] as const)(
    'lets a %s round trip replace the confirmed sale exactly once',
    (medium) => {
      const session = open(sale());
      session.edit((w) =>
        saveRoundTrip(w, {
          id: id(6),
          medium,
          outflowEntries: [from],
          inflowTransactionIds: ['b'.repeat(64)],
        }),
      );
      expect(session.counts()).toBe(false);
      const [leg] = assetSwapSuggestions(session.current(), undefined).relinks;
      expect(leg).toMatchObject({ unlinkedTradeId: TRADE, sats: 50010 });
      session.edit((w) => confirmAssetSwapTrades(w, undefined, [assetSwapLegKey(leg)]));
      expect(session.current().trades!.entries).toMatchObject([
        { id: TRADE, source: 'asset-swap', bridgeId: id(6) },
      ]);
      expect(pool(session.current())).toEqual([TRADE]);
      session.edit((w) => exchange(w, 'deposit'));
      expect(session.counts()).toBe(false);
      expect(assetSwapSuggestions(session.current(), undefined).relinks).toEqual([]);
    },
  );

  it('applies legacy hash matches only after review, including the actual FIFO change and undo', () => {
    const initial = importLightningEntries(sale(), B, [
      { ...received, paymentHash: hash },
    ]).workspace;
    const session = open(parseWorkspace({ ...initial, version: 10 }));
    expect(session.counts()).toBe(true);
    session.edit(enableLightningHashTransfers);
    expect(session.counts()).toBe(false);
    session.undo();
    expect(session.counts()).toBe(true);
    session.redo();
    expect(session.counts()).toBe(false);
  });

  it('checks the original Bisq booking when its amount or direction is edited', () => {
    const w = base();
    w.trades = {
      entries: [
        {
          id: TRADE,
          kind: 'buy',
          source: 'bisq',
          sats: 50000,
          occurredAt: time,
          externalRef: 'synthetic-order',
        },
      ],
    };
    const session = open(w);
    expect(session.counts()).toBe(true);
    for (const edit of [{ kind: 'sell' as const }, { sats: 51000 }, { externalRef: 'other' }]) {
      session.edit((current) => saveTrade(current, { ...current.trades!.entries[0], ...edit }));
      expect(session.counts()).toBe(false);
      session.undo();
      expect(session.counts()).toBe(true);
    }
  });

  it('agrees with a fresh projection after every prefix of different import, edit and removal orders', () => {
    type Edit = (w: Workspace) => Workspace;
    const actions: Edit[] = [
      (w) => exchange(w, 'deposit'),
      (w) => removeLightningLedger(w, A),
      (w) => ({
        ...w,
        lightning: { ...w.lightning!, explanations: [{ ...from, sentToSomeoneElse: false }] },
      }),
    ];
    for (const order of [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]) {
      let raw = sale();
      const session = open(raw);
      const edits: Edit[] = [
        ...order.map((index) => actions[index]),
        (w) => removeTrade(w, EXCHANGE),
        (w) => importLightningEntries(w, A, [{ ...sent, paymentHash: hash }]).workspace,
        (w) => ({
          ...w,
          lightning: { ...w.lightning!, explanations: [{ ...from, sentToSomeoneElse: true }] },
        }),
      ];
      for (const edit of edits) {
        raw = edit(raw);
        session.edit(edit);
        expect(pool(session.current())).toEqual(pool(withCurrentTaxSources(raw)));
        expect(withCurrentTaxSources(session.current())).toBe(session.current());
      }
      expect(session.counts()).toBe(true);
    }
  });
});
