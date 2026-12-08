import { address } from 'bitcoinjs-lib';
import { automaticVenueTransfers, suggestedVenueTransfers } from './venueTransferMatching';
import { describe, expect, it } from 'vitest';
import { setAddressOwnership } from '../Annotations/ownWallets';
import { createWorkspace } from '../createWorkspace';
import { detectImporter } from './import/registry';
import { addTradeDrafts } from './addTradeDrafts';
import { germanFifoYears } from './germanFifo';
import { buildTradeLedger } from './ledger';
import { computeLedgerLots } from './ledgerLots';
import { compatibleVenueTransfers, parseTradeRecords, type Trade } from './tradeRecords';
import {
  createVenueAccount,
  pairVenueTransfers,
  removeTrade,
  removeVenueAccount,
  saveTrade,
  setSentToSomeoneElse,
  unpairVenueTransfer,
} from './tradeEdits';
import { exportDaliRp2, exportFifoYear, exportLedgerCsv, tradeNames } from './tradeExports';
import { venueAccountSummaries } from './venueAccounts';

const id = (n: number) => '50000000-0000-4000-8000-' + String(n).padStart(12, '0');
const a = id(1),
  b = id(2);
const out: Trade = {
  id: id(12),
  kind: 'withdrawal',
  accountId: a,
  sats: 90_000,
  occurredAt: '2024-12-31T12:00:00Z',
  feeCurrency: 'BTC',
  feeAmount: 10_000,
};
const incoming: Trade = {
  id: id(10),
  kind: 'deposit',
  accountId: b,
  sats: 90_000,
  occurredAt: '2025-01-02T12:00:00Z',
};
function venues() {
  let w = createWorkspace('Direct venue transfer fixture', 'testnet4');
  for (const [i, account, name] of [
    [1, a, 'Venue A'],
    [2, b, 'Venue B'],
  ] as const)
    w = createVenueAccount(w, {
      id: account,
      counterpartyId: id(i + 3),
      name,
      colors: { kyc: '#444444', noKyc: '#888888' },
    });
  return w;
}
function fixture() {
  let w = venues();
  for (const trade of [
    {
      id: id(11),
      kind: 'buy',
      source: 'csv',
      accountId: a,
      sats: 100_000,
      occurredAt: '2023-01-01',
      fiatAmount: 100,
    },
    out,
    incoming,
    {
      id: id(13),
      kind: 'sell',
      source: 'csv',
      accountId: b,
      sats: 90_000,
      occurredAt: '2025-06-01',
      fiatAmount: 200,
    },
  ] as const)
    w = saveTrade(w, trade);
  return w;
}
describe('direct venue transfers', () => {
  it('sells the purchase after the transfer, takes its BTC fee out of the pool without a disposal, and exports the deposit and withdrawal as one movement', () => {
    const before = fixture();
    // Unpaired movements between own accounts ask for nothing.
    expect(buildTradeLedger(before, undefined).missing).toEqual([]);
    const w = pairVenueTransfers(before, incoming.id, out.id);
    expect(parseTradeRecords(JSON.parse(JSON.stringify(w.trades)))).toEqual(w.trades);
    const { rows, missing } = buildTradeLedger(w, undefined);
    expect(missing).toHaveLength(0);
    const accounts = venueAccountSummaries(w, rows, undefined);
    expect(accounts.map((s) => s.balanceSats)).toEqual([0, 0]);
    const lots = computeLedgerLots(w, rows, accounts, undefined, 'fifo', () => 100_000);
    expect(lots.review).toEqual([]);
    // The transfer's BTC fee is no disposal, but its sats leave the pool.
    expect(lots.disposals.map((d) => d.eventId)).toEqual([id(13)]);
    expect(lots.fees).toMatchObject([{ eventId: out.id + ':fee', sats: 10_000, cost: 10 }]);
    expect(lots.open).toEqual([]);
    const report = germanFifoYears(lots.disposals, lots.review).find((y) => y.year === 2025)!;
    expect(report).toMatchObject({ over: 110, unresolvedSats: 0 });
    expect(exportFifoYear(report)).toContain('Over one year');
    const names = tradeNames(w);
    const all = exportDaliRp2(rows, names);
    expect(all.intra.trim().split('\r\n')).toHaveLength(2);
    expect(all.intra).toContain('Venue A,me,Venue B,me,__unknown,0.00100000,0.00090000');
    expect(
      exportDaliRp2(
        rows.filter((r) => r.id === incoming.id),
        names,
        rows,
      ).intra,
    ).toBe(all.intra);
    expect(exportLedgerCsv(rows, names)).toContain(out.id + ',' + incoming.id);
  });
  it('honors confirmed order for simultaneous postings regardless of input row order', () => {
    const before = saveTrade(fixture(), { ...incoming, occurredAt: out.occurredAt });
    const w = pairVenueTransfers(before, out.id, incoming.id);
    const { rows } = buildTradeLedger(w, undefined);
    for (const method of ['fifo', 'moving-average'] as const) {
      const lots = computeLedgerLots(w, rows, [], undefined, method, () => 100_000);
      // Both charge the transfer fee to the pool; German FIFO without a disposal.
      expect(lots.open).toEqual([]);
      if (method === 'fifo') expect(lots.fees).toMatchObject([{ sats: 10_000, cost: 10 }]);
      expect(lots.review).toEqual([]);
      expect(lots.disposals.at(-1)).toMatchObject({ cost: 90, gain: 110 });
    }
  });
  it('guards conflicting evidence, frees its peer on deletion and permits explicit unlinking before edits', () => {
    const before = fixture();
    for (const change of [
      { accountId: a },
      { sats: 80_000 },
      { occurredAt: '2023-01-01' },
      { txid: 'a'.repeat(64) },
      { walletId: id(90) },
      { feeAmount: 20, feeCurrency: 'BTC' },
    ] as const)
      expect(compatibleVenueTransfers(out, { ...incoming, ...change })).toBe(false);
    expect(
      compatibleVenueTransfers(
        { ...out, reportedTxid: 'a'.repeat(64) },
        { ...incoming, reportedTxid: 'b'.repeat(64) },
      ),
    ).toBe(false);
    const w = pairVenueTransfers(before, out.id, incoming.id);
    expect(() => pairVenueTransfers(w, out.id, incoming.id)).toThrow();
    expect(() => saveTrade(w, { ...out, pairedTransferId: incoming.id, sats: 1 })).toThrow();
    expect(unpairVenueTransfer(w, incoming.id)).toEqual(before);
    expect(removeTrade(w, out.id).trades!.entries.find((e) => e.id === incoming.id)).toEqual(
      incoming,
    );
    expect(removeVenueAccount(w, a).trades!.entries.find((e) => e.id === incoming.id)).toEqual(
      incoming,
    );
  });
});

it.each([
  [false, false],
  [true, false],
  [true, true],
])(
  'sells a Bitcoin.de purchase on Bitvavo with or without a recognized transfer (matching address: %s, day only: %s)',
  (automatic, dayOnly) => {
    const endpoint = automatic ? address.toBech32(new Uint8Array(20).fill(11), 0, 'tb') : '';
    const fromCsv = [
      'Datum;Typ;Währung;Referenz;BTC-Adresse;Kurs;Einheit (Kurs);BTC vor Gebühr;Menge vor Gebühr;Einheit (Menge vor Gebühr);BTC nach Bitcoin.de-Gebühr;Menge nach Bitcoin.de-Gebühr;Einheit (Menge nach Bitcoin.de-Gebühr);Zu- / Abgang;Kontostand',
      '15.07.2023 12:00:00;Kauf;BTC;buy;;50000;BTC / EUR;0,1;5000;EUR;0,1;5000,00;EUR;0,1;0,1',
      `${dayOnly ? '2024-12-31' : '2024-12-31 12:00:00'};Auszahlung;BTC;transfer;${endpoint};;;;;;;;;-0.09;0.01`,
      `${dayOnly ? '2024-12-31' : '2024-12-31 12:00:00'};Netzwerk-Gebühr;BTC;transfer;;;;;;;;;;-0.01;0`,
    ].join('\n');
    const toCsv = [
      'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address',
      `UTC,${dayOnly ? '2024-12-31,' : '2025-01-02,12:00:00'},deposit,BTC,0.09,,,,,,,Completed,receipt,${endpoint}`,
      'UTC,2025-06-01,12:00:00,sell,BTC,-0.09,EUR,100000,EUR,9000,,,Completed,sale,',
    ].join('\n');
    let w = venues();
    for (const [csv, accountId] of [
      [fromCsv, a],
      [toCsv, b],
    ] as const) {
      const parsed = detectImporter(csv)!.parse(csv);
      expect(parsed.skipped).toEqual([]);
      const added = addTradeDrafts(w, parsed.drafts, { accountId });
      expect(added.rejected).toEqual([]);
      w = added.workspace;
    }
    const read = () => {
      const { rows } = buildTradeLedger(w, undefined);
      const lots = computeLedgerLots(
        w,
        rows,
        venueAccountSummaries(w, rows, undefined),
        undefined,
        'fifo',
        () => 50000,
      );
      return germanFifoYears(lots.disposals, lots.review);
    };
    const transferId = w.trades!.entries.find((e) => e.kind === 'withdrawal')!.id;
    const depositId = w.trades!.entries.find((e) => e.kind === 'deposit')!.id;
    w = { ...w, trades: parseTradeRecords(JSON.parse(JSON.stringify(w.trades))) };
    // One pool for all bitcoin: the transfer never changes which purchase the sale uses.
    const expectOldPurchaseSold = () => {
      const report = read().find((r) => r.year === 2025)!;
      expect(report).toMatchObject({ over: 4500, within: 0, unresolvedSats: 0, review: [] });
      expect(report.slices).toMatchObject([{ acquired: '2023-07-15', cost: 4500, proceeds: 9000 }]);
    };
    expectOldPurchaseSold();
    if (!automatic) w = pairVenueTransfers(w, transferId, depositId);
    expectOldPurchaseSold();
    if (automatic) {
      expect(exportLedgerCsv(buildTradeLedger(w, undefined).rows, tradeNames(w))).toContain(
        depositId + ',automatic',
      );
      const deposit = w.trades!.entries.find((e) => e.id === depositId)!;
      w = saveTrade(w, { ...deposit, skipAutomaticTransfer: true });
      expectOldPurchaseSold();
    }
  },
);

it('takes a Bitcoin.de withdrawal fee out of the pool without a disposal, whatever its booking reference', () => {
  const at = '2025-03-04T12:00:00Z';
  let w = venues();
  for (const trade of [
    { id: id(70), kind: 'buy', source: 'csv', sats: 100, fiatAmount: 1, occurredAt: '2022-01-01' },
    { id: id(71), kind: 'buy', source: 'csv', sats: 100, fiatAmount: 2, occurredAt: '2025-01-01' },
    { id: id(72), kind: 'withdrawal', sats: 100, externalRef: 'withdrawal:shared', occurredAt: at },
    {
      id: id(73),
      kind: 'fee',
      sats: 10,
      feeAmount: 10,
      feeCurrency: 'BTC',
      externalRef: 'fee:shared',
      occurredAt: at,
    },
  ] as const)
    w = saveTrade(w, { ...trade, accountId: a, source: 'bitcoin-de' });
  const lots = () =>
    computeLedgerLots(w, buildTradeLedger(w, undefined).rows, [], undefined, 'fifo', () => 50000);
  const expected = {
    review: [],
    disposals: [],
    fees: [{ eventId: id(73) + ':fee', sats: 10 }],
    open: [
      { lotId: id(70), sats: 90 },
      { lotId: id(71), sats: 100 },
    ],
  };
  expect(lots()).toMatchObject(expected);
  const charge = w.trades!.entries.find((e) => e.id === id(73))!;
  w = saveTrade(w, { ...charge, externalRef: 'fee:other' });
  expect(lots()).toMatchObject(expected);
});

it('requires independent evidence and a unique compatible counterpart', () => {
  const tx = 'd'.repeat(64);
  const first = { ...out, source: 'bitcoin-de', reportedTxid: tx };
  const second = { ...incoming, source: 'bitvavo', reportedTxid: tx };
  const match = (...entries: Trade[]) => automaticVenueTransfers(entries, 'testnet4');
  expect(match(first, second).get(first.id)).toBe(second.id);
  const dayOut = { ...first, occurredAt: '2025-01-02' };
  const dayIn = { ...second, occurredAt: '2025-01-02' };
  expect(match(dayOut, dayIn).get(dayOut.id)).toBe(dayIn.id);
  expect(
    match(dayOut, dayIn, { ...dayIn, id: id(45), occurredAt: '2025-05-03' }).get(dayOut.id),
  ).toBe(dayIn.id);
  expect(match(dayOut, dayIn, { ...dayIn, id: id(44) }).size).toBe(0);
  expect(match(dayOut, { ...dayIn, reportedTxid: 'c'.repeat(64) }).size).toBe(0);
  expect(match(first, second, { ...second, id: id(44) }).size).toBe(0);
  expect(match(first, second, { ...second, id: id(44), occurredAt: '2025-01-02' }).size).toBe(0);
  for (const change of [
    { reportedTxid: 'a'.repeat(64) },
    { accountId: a },
    { walletId: id(30) },
    { sats: 1 },
    { occurredAt: '2025-01-10T12:00:00Z' },
    { occurredAt: '2025-01-02' },
    { skipAutomaticTransfer: true },
  ])
    expect(match(first, { ...second, ...change }).size).toBe(0);
  expect(
    match(
      { ...first, reportedTxid: undefined, externalRef: tx },
      { ...second, reportedTxid: undefined, externalRef: tx },
    ).size,
  ).toBe(0);
});

it('ignores an unrelated deposit and resolves uncovered sales and an unvalued credit with notes', () => {
  let w = venues();
  for (const trade of [
    { ...incoming, occurredAt: '2022-05-03' },
    {
      id: id(21),
      accountId: a,
      kind: 'buy',
      source: 'csv',
      sats: 100000,
      fiatAmount: 100,
      occurredAt: '2023-01-02',
    },
    {
      id: id(22),
      accountId: a,
      kind: 'sell',
      source: 'csv',
      sats: 50000,
      fiatAmount: 75,
      occurredAt: '2023-02-02',
    },
    {
      id: id(23),
      accountId: b,
      kind: 'sell',
      source: 'csv',
      sats: 90000,
      fiatAmount: 200,
      occurredAt: '2024-04-01',
    },
    {
      id: id(24),
      accountId: a,
      kind: 'rebate-credit',
      source: 'csv',
      sats: 500,
      occurredAt: '2024-05-02',
    },
    {
      id: id(25),
      accountId: a,
      kind: 'sell',
      source: 'csv',
      sats: 50500,
      fiatAmount: 80,
      occurredAt: '2025-08-02',
    },
  ] as const)
    w = saveTrade(w, trade);
  const { rows } = buildTradeLedger(w, undefined);
  const lots = computeLedgerLots(w, rows, [], undefined, 'fifo');
  const reports = germanFifoYears(lots.disposals, lots.review);
  const year = (y: number) => reports.find((r) => r.year === y)!;
  expect(year(2022)).toBeUndefined();
  expect(year(2023)).toMatchObject({ review: [], within: 25, unresolvedSats: 0 });
  // The rest of the 2023 purchase is over one year; the 40,000 sats beyond it cost 0.
  expect(year(2024)).toMatchObject({ review: [], over: 61.11, within: 88.89, unresolvedSats: 0 });
  // The credit's cost stays unknown without a price: its 500 sats leave 2025 unresolved.
  expect(year(2025)).toMatchObject({ review: [], over: 0, within: 79.21, unresolvedSats: 500 });
  expect(lots.notes).toEqual([
    { kind: 'missing-eur', id: id(24), at: '2024-05-02', sats: 500 },
    { kind: 'uncovered-sale', id: id(23), at: '2024-04-01', sats: 40000 },
    { kind: 'uncovered-sale', id: id(25), at: '2025-08-02', sats: 50000 },
  ]);
});

it('sells the oldest purchase of any venue without order questions', () => {
  let w = venues();
  for (const trade of [
    {
      id: id(31),
      accountId: a,
      kind: 'buy',
      source: 'csv',
      sats: 1000,
      fiatAmount: 1,
      occurredAt: '2023-01-01',
    },
    {
      id: id(32),
      accountId: a,
      kind: 'buy',
      source: 'csv',
      sats: 1000,
      fiatAmount: 2,
      occurredAt: '2023-01-01',
    },
    {
      id: id(33),
      accountId: a,
      kind: 'sell',
      source: 'csv',
      sats: 500,
      fiatAmount: 2,
      occurredAt: '2023-08-01',
    },
    {
      id: id(34),
      accountId: b,
      kind: 'buy',
      source: 'csv',
      sats: 500,
      fiatAmount: 1,
      occurredAt: '2024-01-01',
    },
    {
      id: id(35),
      accountId: b,
      kind: 'sell',
      source: 'csv',
      sats: 500,
      fiatAmount: 2,
      occurredAt: '2024-10-01',
    },
    {
      id: id(36),
      accountId: a,
      kind: 'sell',
      source: 'csv',
      sats: 500,
      fiatAmount: 3,
      occurredAt: '2025-03-01',
    },
  ] as const)
    w = saveTrade(w, trade);
  const { rows } = buildTradeLedger(w, undefined);
  const lots = computeLedgerLots(w, rows, [], undefined, 'fifo');
  const reports = germanFifoYears(lots.disposals, lots.review);
  expect(reports.find((r) => r.year === 2023)).toMatchObject({ within: 1.5, review: [] });
  // Venue B's sale uses the rest of venue A's older purchase, not B's own 2024 buy.
  expect(reports.find((r) => r.year === 2024)).toMatchObject({ over: 1.5, within: 0, review: [] });
  expect(reports.find((r) => r.year === 2025)).toMatchObject({ over: 2, review: [] });
  expect(lots.open).toMatchObject([
    { lotId: id(32), sats: 500, cost: 1 },
    { lotId: id(34), sats: 500, cost: 1 },
  ]);
});

it.each([true, false])(
  'reconciles a fee-inclusive Bitvavo debit through the sale, with shared address: %s',
  (strong) => {
    const endpoint = strong ? address.toBech32(new Uint8Array(20).fill(17), 0, 'tb') : '';
    // A hash-shaped exchange booking reference on BOTH statements provides no Bitcoin evidence.
    const reference = 'a'.repeat(64);
    const bitvavo = [
      'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address',
      'UTC,2023-02-02,10:00:00,buy,BTC,0.1,EUR,1000,EUR,-100,,,Completed,purchase,',
      `UTC,2024-05-04,10:00:00,withdrawal,BTC,-0.1,,,,,BTC,0.01,Completed,${reference},${endpoint}`,
    ].join('\n');
    const bitcoinDe = [
      'Datum;Typ;Währung;Referenz;BTC-Adresse;Kurs;Einheit (Kurs);BTC vor Gebühr;Menge vor Gebühr;Einheit (Menge vor Gebühr);BTC nach Bitcoin.de-Gebühr;Menge nach Bitcoin.de-Gebühr;Einheit (Menge nach Bitcoin.de-Gebühr);Zu- / Abgang;Kontostand',
      `05.05.2024 13:00:00;Einzahlung;BTC;${reference};${endpoint};;;;;;;;;0.09;0.09`,
      '05.02.2025 13:00:00;Verkauf;BTC;sale;;2000;BTC / EUR;0.09;180;EUR;0.09;180;EUR;-0.09;0',
    ].join('\n');
    let w = venues();
    for (const [csv, accountId] of [
      [bitvavo, a],
      [bitcoinDe, b],
    ] as const) {
      const data = detectImporter(csv)!.parse(csv);
      expect(data.skipped).toEqual([]);
      const added = addTradeDrafts(w, data.drafts, { accountId });
      expect(added.rejected).toEqual([]);
      w = added.workspace;
    }
    w = { ...w, trades: parseTradeRecords(JSON.parse(JSON.stringify(w.trades))) };
    const out = w.trades!.entries.find((e) => e.kind === 'withdrawal')!;
    const dep = w.trades!.entries.find((e) => e.kind === 'deposit')!;
    expect(out.reportedTxid).toBeUndefined();
    expect(dep.reportedTxid).toBeUndefined();
    const read = () => {
      const { rows } = buildTradeLedger(w, undefined);
      const accounts = venueAccountSummaries(w, rows, undefined);
      const lots = computeLedgerLots(w, rows, accounts, undefined, 'fifo', () => 1000);
      return { rows, accounts, lots, reports: germanFifoYears(lots.disposals, lots.review) };
    };
    if (!strong) {
      expect(read().reports.find((y) => y.year === 2025)).toMatchObject({
        over: 90,
        unresolvedSats: 0,
      });
      expect(suggestedVenueTransfers(w)).toMatchObject([
        { withdrawal: { id: out.id }, deposit: { id: dep.id }, ambiguous: false },
      ]);
      w = pairVenueTransfers(w, out.id, dep.id);
    }
    expect(suggestedVenueTransfers(w)).toEqual([]);
    const { rows, accounts, lots, reports } = read();
    expect(rows.find((r) => r.id === out.id)).toMatchObject({
      transferPeerId: dep.id,
      sats: 9_000_000,
      feeSats: 1_000_000,
      trade: { sats: 10_000_000 },
    });
    expect(accounts.map((s) => s.balanceSats)).toEqual([0, 0]);
    // The withdrawal's BTC fee is no disposal, but its sats leave the pool.
    expect(lots.fees).toMatchObject([{ sats: 1_000_000, cost: 10 }]);
    expect(lots.open).toEqual([]);
    expect(lots.review).toEqual([]);
    expect(lots.disposals.map((d) => d.sats)).toEqual([9_000_000]);
    expect(reports.find((y) => y.year === 2025)).toMatchObject({
      over: 90,
      unresolvedSats: 0,
      slices: [{ acquired: '2023-02-02', cost: 90, proceeds: 180 }],
    });
    expect(exportDaliRp2(rows, tradeNames(w)).intra).toContain('0.10000000,0.09000000');
  },
);

it('keeps both amount interpretations open and excludes conflicting routes and unrecorded fees', () => {
  const endpoint = address.toBech32(new Uint8Array(20).fill(18), 0, 'tb');
  const first = { ...out, source: 'bitvavo', address: endpoint };
  const net = { ...incoming, sats: 80_000, source: 'bitcoin-de', address: endpoint };
  const equal = { ...net, id: id(46), sats: 90_000 };
  const make = (...entries: Trade[]) => entries.reduce(saveTrade, venues());
  const ambiguous = make(first, net, equal);
  expect(buildTradeLedger(ambiguous, undefined).rows.every((r) => !r.transferPeerId)).toBe(true);
  expect(suggestedVenueTransfers(ambiguous)).toMatchObject([
    { withdrawal: { id: first.id }, ambiguous: true },
  ]);
  expect(suggestedVenueTransfers(make({ ...first, id: id(47) }, first, net), 1)).toMatchObject([
    { ambiguous: true },
  ]);
  for (const change of [
    { feeCurrency: 'EUR' as const },
    { feeAmount: undefined, feeCurrency: undefined },
    { source: 'kraken-ledger' },
    { address: address.toBech32(new Uint8Array(20).fill(19), 0, 'tb') },
    { address: address.toBech32(new Uint8Array(20).fill(18), 0, 'bc') },
    { walletId: id(49) },
  ]) {
    const w = make({ ...first, ...change }, net);
    expect(buildTradeLedger(w, undefined).rows.every((r) => !r.transferPeerId)).toBe(true);
    expect(suggestedVenueTransfers(w)).toEqual([]);
    expect(() => pairVenueTransfers(w, first.id, net.id)).toThrow();
  }
  const owned = setAddressOwnership(make(first, net), [endpoint], 'confirmed');
  expect(
    buildTradeLedger(owned, undefined).rows.find((r) => r.id === first.id)?.withdrawalOwner,
  ).toBe('confirmed');
  expect(suggestedVenueTransfers(owned)).toEqual([]);
  expect(() => pairVenueTransfers(owned, first.id, net.id)).toThrow();
  // The withdrawal's own mark wins over the decision about its address.
  const gift = setSentToSomeoneElse(owned, first.id, true);
  expect(
    buildTradeLedger(gift, undefined).rows.find((r) => r.id === first.id)?.withdrawalOwner,
  ).toBe('rejected');
  const owner = (w: typeof owned) =>
    buildTradeLedger(w, undefined).rows.find((r) => r.id === first.id)?.withdrawalOwner;
  const kept = setSentToSomeoneElse(gift, first.id, false);
  expect(kept.trades?.entries.find((r) => r.id === first.id)?.sentToSomeoneElse).toBe(false);
  expect(owner(kept)).toBe('confirmed');
  // An address marked as not the user's counts its withdrawal as sent to someone else
  // until the trade itself says it stayed the user's, and the answer survives a reload.
  const solo = (w: typeof owned) => removeTrade(w, net.id);
  const notMine = setAddressOwnership(solo(make(first, net)), [endpoint], 'rejected');
  expect(owner(notMine)).toBe('rejected');
  const stillMine = setSentToSomeoneElse(notMine, first.id, false);
  expect(owner(stillMine)).toBeUndefined();
  const reloaded = {
    ...stillMine,
    trades: parseTradeRecords(JSON.parse(JSON.stringify(stillMine.trades))),
  };
  expect(owner(reloaded)).toBeUndefined();
  expect(owner(setSentToSomeoneElse(stillMine, first.id, true))).toBe('rejected');

  const exchangeControlled = setAddressOwnership(make(first, net), [endpoint], 'rejected');
  const linked = buildTradeLedger(exchangeControlled, undefined).rows;
  expect(linked.find((r) => r.id === first.id)?.transferPeerId).toBe(net.id);
  const unpaired = saveTrade(exchangeControlled, { ...first, skipAutomaticTransfer: true });
  expect(
    buildTradeLedger(unpaired, undefined).rows.find((r) => r.id === first.id)?.transferPeerId,
  ).toBeUndefined();
  const confirmed = pairVenueTransfers(unpaired, first.id, net.id);
  expect(confirmed.trades?.entries.find((r) => r.id === first.id)?.pairedTransferId).toBe(net.id);
});

it('loads a previously confirmed equal-amount pair whose imported address fields differ', () => {
  const records = fixture().trades!;
  const scriptAddress = (n: number) => address.toBech32(new Uint8Array(20).fill(n), 0, 'tb');
  const previous = {
    ...records,
    entries: records.entries.map((trade) =>
      trade.id === out.id
        ? { ...trade, address: scriptAddress(4), pairedTransferId: incoming.id }
        : trade.id === incoming.id
          ? { ...trade, address: scriptAddress(5), pairedTransferId: out.id }
          : trade,
    ),
  };
  const w = { ...venues(), trades: parseTradeRecords(JSON.parse(JSON.stringify(previous))) };
  const rows = buildTradeLedger(w, undefined).rows;
  expect(rows.find((r) => r.id === out.id)?.transferPeerId).toBe(incoming.id);
  expect(
    computeLedgerLots(w, rows, [], undefined, 'fifo', () => 1000).disposals.at(-1),
  ).toMatchObject({ cost: 90, gain: 110 });
});

it('keeps a withdrawal marked as sent to someone else out of automatic pairing', () => {
  const txid = 'ab'.repeat(32);
  let w = venues();
  w = saveTrade(w, { ...out, source: 'csv', reportedTxid: txid });
  w = setSentToSomeoneElse(w, out.id, true);
  const disposals = (workspace: typeof w) => {
    const { rows } = buildTradeLedger(workspace, undefined);
    return computeLedgerLots(workspace, rows, [], undefined, 'fifo', () => 20_000).disposals;
  };
  expect(disposals(w).map((d) => d.eventId)).toEqual([out.id]);
  // A deposit imported later with the same batched transaction ID does not cancel the mark.
  w = saveTrade(w, { ...incoming, source: 'csv', reportedTxid: txid });
  const row = buildTradeLedger(w, undefined).rows.find((r) => r.id === out.id)!;
  expect(row.transferPeerId).toBeUndefined();
  expect(row.withdrawalOwner).toBe('rejected');
  expect(disposals(w).map((d) => d.eventId)).toEqual([out.id]);
  expect(suggestedVenueTransfers(w)).toEqual([]);
  // Unmarked, the same pair is an own transfer.
  const unmarked = setSentToSomeoneElse(w, out.id, false);
  expect(buildTradeLedger(unmarked, undefined).rows.find((r) => r.id === out.id)).toMatchObject({
    transferPeerId: incoming.id,
  });
});

it('pairs the remaining own transfer when a rival equal withdrawal is sent to someone else', () => {
  const txid = 'cd'.repeat(32);
  const first: Trade = { ...out, source: 'csv', reportedTxid: txid };
  const second: Trade = { ...first, id: id(14), occurredAt: '2024-12-31T13:00:00Z' };
  const deposit: Trade = { ...incoming, source: 'csv', reportedTxid: txid };
  // Two candidates for one deposit need an explicit choice.
  expect(automaticVenueTransfers([first, second, deposit], 'testnet4').size).toBe(0);
  const matched = automaticVenueTransfers(
    [{ ...first, sentToSomeoneElse: true }, second, deposit],
    'testnet4',
  );
  expect(matched.get(second.id)).toBe(deposit.id);
  expect(matched.get(deposit.id)).toBe(second.id);
  expect(matched.has(first.id)).toBe(false);
});
