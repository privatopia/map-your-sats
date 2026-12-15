import { address } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it, vi } from 'vitest';
import { removeRoundTrip, saveRoundTrip } from '../Annotations/roundTrips';
import { saveCounterparty } from '../Counterparties/counterparties';
import { createWorkspace } from '../createWorkspace';
import { importLightningEntries, removeLightningLedger } from '../Lightning/ledger';
import type { LightningEntry } from '../Lightning/lightningRecords';
import { confirmLightningTransfer, enableLightningHashTransfers } from '../Lightning/transfers';
import { parseWorkspace } from '../Persistence';
import { collectMatchCandidates } from '../FiatPayments/matching';
import { computeProvenance, provenanceSubjects } from '../Provenance/provenance';
import { parseAddressList } from '../Wallets/addressList';
import { createAddressSetWallet } from '../Wallets/walletKinds';
import { addTradeDrafts, importTradeDrafts } from '../Trades/addTradeDrafts';
import {
  assetSwapLegKey,
  assetSwapSuggestions,
  confirmAssetSwapTrades,
} from '../Trades/assetSwapTrades';
import { withCurrentTaxSources } from '../Trades/currentTaxSources';
import { buildTradeLedger } from '../Trades/ledger';
import { confirmLightningPaymentSale } from '../Trades/lightningPaymentTrades';
import { computePooledFifo, countsForTax } from '../Trades/pooledFifo';
import { countTradeForTax, withBankMatchTrade } from '../Trades/taxSources';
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

const funding = '1'.repeat(64);
const outgoing = '2'.repeat(64);
const returning = '3'.repeat(64);
const trip = {
  id: id(30),
  medium: 'monero' as const,
  outflowOutputIds: [`out:${outgoing}:0`],
  inflowTransactionIds: [returning],
};

function chainFixture() {
  const w = createWorkspace('Round trip', 'mainnet');
  const mine = address.toBech32(new Uint8Array(20).fill(7), 0, 'bc');
  w.wallets.addressSets = [
    createAddressSetWallet(parseAddressList(mine, 'mainnet').addresses, {
      id: id(20),
      name: 'Wallet',
      color: '#555555',
    }),
  ];
  const own = { hex: bytesToHex(address.toOutputScript(mine)) };
  const outside = { hex: '0014' + '99'.repeat(20) };
  const receipt = (txid: string, value: number, height: number) => ({
    txid,
    vin: [
      {
        txid: String(height).padStart(64, 'a'),
        vout: 0,
        prevout: { value: value + 0.00001, scriptPubKey: outside },
      },
    ],
    vout: [{ n: 0, value, scriptPubKey: own }],
    status: {
      kind: 'confirmed' as const,
      blockHeight: height,
      blocktime: 1700000000 + height * 600,
    },
  });
  w.chainData.transactions = {
    [funding]: receipt(funding, 0.0098, 100),
    [outgoing]: {
      txid: outgoing,
      vin: [{ txid: funding, vout: 0 }],
      vout: [{ n: 0, value: 0.0097, scriptPubKey: outside }],
      status: { kind: 'confirmed', blockHeight: 101, blocktime: 1700000000 + 101 * 600 },
    },
    [returning]: receipt(returning, 0.0096, 102),
  };
  return w;
}

function fifo(w: Workspace) {
  return computePooledFifo(buildTradeLedger(w, computeProvenance(w)).rows);
}

function legacyMatches() {
  const w = chainFixture();
  const sale = w.chainData.transactions[outgoing];
  // Seller contributes 81,000 sats including the 30,000 floor and two fees of 500.
  sale.vin.push({
    txid: '4'.repeat(64),
    vout: 0,
    prevout: { value: 0.0003, scriptPubKey: sale.vout[0].scriptPubKey },
  });
  sale.vout = [
    { n: 0, value: 0.001105, scriptPubKey: { hex: '0020' + 'bb'.repeat(32) } },
    { ...w.chainData.transactions[funding].vout[0], n: 1, value: 0.00899 },
  ];
  const [subject] = provenanceSubjects(funding, 'received', [
    { id: `out:${funding}:0`, walletIds: [id(20)] },
  ]);
  const named = saveCounterparty(w, { id: id(21), name: 'Seller' }, subject);
  named.trades = {
    entries: [
      {
        id: TRADE,
        source: 'bank-match',
        kind: 'buy',
        txid: funding,
        sats: 980000,
        fiatAmount: 490,
        fiatCurrency: 'EUR',
      },
      {
        id: EXCHANGE,
        source: 'bank-match',
        kind: 'sell',
        txid: outgoing,
        sats: 50000,
        fiatAmount: 25,
        fiatCurrency: 'EUR',
      },
    ],
    fiatPayments: [
      {
        id: PAYMENT,
        tradeId: TRADE,
        status: 'matched',
        source: 'manual',
        date: '2023-11-15',
        direction: 'paid',
        currency: 'EUR',
        amount: 490,
      },
      {
        id: id(22),
        tradeId: EXCHANGE,
        status: 'matched',
        source: 'manual',
        date: '2023-11-15',
        direction: 'received',
        currency: 'EUR',
        amount: 25,
        platform: 'Bisq 1',
      },
    ],
  };
  return named;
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

  it('opens v11 with a named seller and a legacy Bisq taker sale without changing FIFO', () => {
    const fixture = legacyMatches();
    expect(computeProvenance(fixture).transactions.get(funding)?.assignedSenderIds).toEqual([
      id(21),
    ]);
    const before = fifo(fixture);
    expect(before.disposals).toMatchObject([{ sats: 50000, cost: 25, proceeds: 25 }]);
    expect(before.open).toMatchObject([{ sats: 930000 }]);
    const opened = open(
      parseWorkspace(JSON.parse(JSON.stringify({ ...fixture, version: 11 }))),
    ).current();
    expect(fifo(opened)).toEqual(before);
    expect(opened.trades!.entries[1].taxEvidence?.observedSats).toBe(81000);
    const invalid = legacyMatches();
    invalid.trades!.entries[1].sats = 49999;
    expect(fifo(open(invalid).current()).disposals).toHaveLength(0);
  });

  it('accepts a named seller among several senders, but not a different counterparty', () => {
    const [subject] = provenanceSubjects(funding, 'received', [
      { id: `out:${funding}:0`, walletIds: [id(20)] },
    ]);
    const w = saveCounterparty(legacyMatches(), { id: id(23), name: 'Other sender' }, subject);
    expect(computeProvenance(w).transactions.get(funding)?.assignedSenderIds).toHaveLength(2);
    w.trades!.fiatPayments![0].counterpartyId = id(23);
    expect(open(w).counts()).toBe(true);
    w.trades!.fiatPayments![0].counterpartyId = id(24);
    expect(open(w).counts()).toBe(false);
  });

  it('keeps an unnamed Lightning match when the seller is named, but excludes own and conflicting senders', () => {
    const session = open(saveCounterparty(purchase(), { id: id(7), name: 'Seller' }));
    const explain = (senderId: string) =>
      session.edit((w) => ({
        ...w,
        lightning: { ...w.lightning!, explanations: [{ ...to, senderId }] },
      }));
    explain(id(7));
    expect(session.counts()).toBe(true);
    explain(A);
    expect(session.counts()).toBe(false);
    explain(id(7));
    session.edit((w) => ({
      ...w,
      trades: {
        ...w.trades!,
        fiatPayments: [{ ...w.trades!.fiatPayments![0], counterpartyId: id(8) }],
      },
    }));
    expect(session.counts()).toBe(false);
  });

  it('keeps the original Bisq duplicate key through edits, clearing the amount and restoring it', () => {
    const draft = {
      kind: 'buy' as const,
      source: 'bisq',
      sats: 50000,
      occurredAt: time,
      externalRef: 'synthetic-order',
    };
    const session = open(addTradeDrafts(base(), [draft], {}, { createId: () => TRADE }).workspace);
    for (const edit of [
      { sats: 51000 },
      { kind: 'sell' as const },
      { externalRef: 'other' },
      { sats: undefined },
    ]) {
      session.edit((current) => saveTrade(current, { ...current.trades!.entries[0], ...edit }));
      expect(session.counts()).toBe(true);
      const repeated = addTradeDrafts(session.current(), [draft]);
      expect(repeated.duplicates).toEqual([draft]);
      expect(repeated.added).toEqual([]);
      session.edit(() => repeated.workspace);
    }
    session.edit((w) => saveTrade(w, { ...w.trades!.entries[0], kind: 'buy', sats: draft.sats }));
    expect(fifo(session.current()).open).toMatchObject([{ sats: 50000 }]);
    expect(pool(session.current())).toEqual([TRADE]);
  });

  it('recognises a Bisq reimport at the original wallet after moving the booking', () => {
    const w = chainFixture();
    const other = address.toBech32(new Uint8Array(20).fill(8), 0, 'bc');
    w.wallets.addressSets!.push(
      createAddressSetWallet(parseAddressList(other, 'mainnet').addresses, {
        id: id(25),
        name: 'Other wallet',
        color: '#555555',
      }),
    );
    const draft = {
      kind: 'buy' as const,
      source: 'bisq',
      sats: 50000,
      occurredAt: time,
      externalRef: 'synthetic-order',
    };
    const target = { walletId: id(20) };
    const session = open(addTradeDrafts(w, [draft], target, { createId: () => TRADE }).workspace);
    session.edit((current) =>
      saveTrade(current, { ...current.trades!.entries[0], walletId: id(25), sats: 51000 }),
    );
    const repeated = addTradeDrafts(session.current(), [draft], target);
    expect(repeated.duplicates).toEqual([draft]);
    expect(repeated.added).toEqual([]);
    expect(fifo(repeated.workspace).open).toMatchObject([{ sats: 51000 }]);
  });

  it.each(['monero', 'other-asset'] as const)(
    'reuses both manual bookings for a %s round trip exactly once',
    (medium) => {
      const w = chainFixture();
      w.trades = {
        entries: [
          { id: TRADE, txid: outgoing, kind: 'sell', sats: 970000 },
          { id: EXCHANGE, txid: returning, kind: 'buy', sats: 960000 },
        ],
      };
      const session = open(countTradeForTax(countTradeForTax(w, TRADE), EXCHANGE));
      expect(fifo(session.current()).disposals).toHaveLength(1);
      session.edit((current) => saveRoundTrip(current, { ...trip, medium }));
      expect(fifo(session.current()).disposals).toHaveLength(0);
      const result = computeProvenance(session.current());
      const { relinks } = assetSwapSuggestions(session.current(), result);
      expect(relinks.map((leg) => leg.unlinkedTradeId)).toEqual([TRADE, EXCHANGE]);
      session.edit((current) =>
        confirmAssetSwapTrades(current, result, relinks.map(assetSwapLegKey)),
      );
      expect(session.current().trades!.entries.map((t) => t.source)).toEqual([
        'asset-swap',
        'asset-swap',
      ]);
      expect(fifo(session.current()).disposals).toMatchObject([{ sats: 970000 }]);
      expect(fifo(session.current()).open).toMatchObject([{ sats: 960000 }]);
    },
  );

  it.each([970000, 975000])(
    'keeps sale proceeds only when the round trip covers all %i derived sats',
    (originalSats) => {
      const w = chainFixture();
      const outputs = w.chainData.transactions[outgoing].vout;
      // Only the first output belongs to the round trip.
      if (originalSats === 975000) outputs.push({ ...outputs[0], n: 1, value: 0.00005 });
      const fiat = {
        fiatAmount: 550,
        fiatCurrency: 'USD',
        eurValue: 500,
        fiatAmountSource: 'entered',
      } as const;
      w.trades = { entries: [{ id: TRADE, txid: outgoing, kind: 'sell', ...fiat }] };
      const session = open(countTradeForTax(w, TRADE));
      expect(fifo(session.current()).disposals).toMatchObject([
        { sats: originalSats, proceeds: 500 },
      ]);
      session.edit((current) => saveRoundTrip(current, trip));
      const result = computeProvenance(session.current());
      const [leg] = assetSwapSuggestions(session.current(), result).relinks;
      session.edit((current) => confirmAssetSwapTrades(current, result, [assetSwapLegKey(leg)]));
      const trade = session.current().trades!.entries[0];
      expect(trade).toMatchObject({ id: TRADE, source: 'asset-swap', sats: 970000 });
      if (originalSats === 970000) {
        expect(trade).toMatchObject(fiat);
        expect(fifo(session.current()).disposals).toMatchObject([{ sats: 970000, proceeds: 500 }]);
      } else {
        expect(trade.fiatAmount).toBeUndefined();
        expect(trade.fiatCurrency).toBeUndefined();
        expect(trade.eurValue).toBeUndefined();
        expect(trade.fiatAmountSource).toBeUndefined();
      }
    },
  );

  it('reserves an imported Bisq payout in either booking order', () => {
    const w = saveRoundTrip(chainFixture(), trip);
    const draft = {
      kind: 'buy' as const,
      source: 'bisq',
      txid: returning,
      sats: 800000,
      occurredAt: time,
      externalRef: 'synthetic-payout',
    };
    const add = (current: Workspace) =>
      addTradeDrafts(current, [draft], {}, { createId: () => EXCHANGE }).workspace;
    const result = computeProvenance(w);
    const key = 'buy:bitcoin:' + returning;
    const first = open(add(w)).current();
    expect(assetSwapSuggestions(first, result).blocked).toMatchObject([
      { txid: returning, blocked: 'bisq-import' },
    ]);
    expect(() => confirmAssetSwapTrades(first, result, [key])).toThrow(/Bisq/);
    const second = open(confirmAssetSwapTrades(w, result, [key], [TRADE]));
    expect(fifo(second.current()).open).toMatchObject([{ sats: 960000 }]);
    second.edit(add);
    expect(fifo(second.current()).open).toMatchObject([{ sats: 800000 }]);
    second.undo();
    expect(fifo(second.current()).open).toMatchObject([{ sats: 960000 }]);
  });

  it.each([{ sentToSomeoneElse: false }, { recipientId: B }])(
    'refuses to record a Lightning payment answered as own (%o)',
    (answer) => {
      const w = importLightningEntries(base(), A, [sent]).workspace;
      w.lightning!.explanations = [{ ...from, ...answer }];
      const linked = saveRoundTrip(w, {
        id: trip.id,
        medium: trip.medium,
        outflowEntries: [from],
        inflowTransactionIds: [returning],
      });
      const suggestions = assetSwapSuggestions(linked, undefined);
      expect(suggestions.sales).toEqual([]);
      const leg = suggestions.blocked.find((leg) => leg.entry)!;
      expect(leg.blocked).toBe('own-answer');
      expect(() => confirmAssetSwapTrades(linked, undefined, [assetSwapLegKey(leg)])).toThrow(
        /Lightning/,
      );
    },
  );

  it.each([true, false])(
    'excludes a returning bank purchase with inheritance set to %s',
    (inherit) => {
      const w = chainFixture();
      w.trades = {
        entries: [],
        fiatPayments: [
          {
            id: PAYMENT,
            status: 'open',
            source: 'manual',
            date: '2023-11-15',
            direction: 'paid',
            amount: 480,
            currency: 'EUR',
          },
        ],
      };
      const link = (current: Workspace) =>
        saveRoundTrip(current, { ...trip, medium: 'ecash', inherit });
      const linked = link(w);
      expect(
        collectMatchCandidates(linked, computeProvenance(linked)).some(
          (c) => c.key === 'btc:' + returning,
        ),
      ).toBe(false);
      const session = open(
        withBankMatchTrade(
          w,
          PAYMENT,
          { kind: 'bitcoin', txid: returning },
          { sats: 960000 },
          TRADE,
        ).workspace,
      );
      expect(session.counts()).toBe(true);
      session.edit(link);
      expect(session.counts()).toBe(false);
      session.edit((current) => removeRoundTrip(current, trip.id));
      expect(session.counts()).toBe(true);
    },
  );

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
