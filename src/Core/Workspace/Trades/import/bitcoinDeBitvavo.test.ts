import { createWorkspace } from '../../createWorkspace';
import { addTradeDrafts } from '../addTradeDrafts';
import { createVenueAccount } from '../tradeEdits';
import { buildTradeLedger } from '../ledger';
import { ledgerKpis } from '../ledgerQuery';
import { venueAccountSummaries } from '../venueAccounts';
import { computeLedgerLots } from '../ledgerLots';
import { germanFifoYears, periodGain, remainingCostSummary } from '../germanFifo';
import { describe, expect, it } from 'vitest';
import { detectImporter, findDuplicates } from './registry';

const bitcoinDeHeader =
  'Datum;Typ;Währung;Referenz;BTC-Adresse;Kurs;Einheit (Kurs);BTC vor Gebühr;Menge vor Gebühr;Einheit (Menge vor Gebühr);BTC nach Bitcoin.de-Gebühr;Menge nach Bitcoin.de-Gebühr;Einheit (Menge nach Bitcoin.de-Gebühr);Zu- / Abgang;Kontostand';
const bitvavoHeader =
  'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address';

describe('Bitcoin.de and Bitvavo CSV import', () => {
  it('leaves out other assets and empty account entries but flags other-asset trades that moved BTC', () => {
    const de = [
      bitcoinDeHeader,
      '2024-03-20;Kauf;ETH;e1;;3000;ETH / EUR;;0,1;EUR;;300;EUR;0,1;0,1',
      '2024-03-21;Rücküberweisung der Einzahlung;BCH;e2;;;;;;;;;;-1;0',
      '2020-01-01 10:00:00;Registrierung;;;;;;;;;;;;;',
      '2020-01-01 10:00:00;Registrierung;BTC;;;;;;;;;;;0;0',
      '2024-03-22;Kickback;BTC;k1;;;;;;;;;;0,0001;0,0001',
      '2024-03-23;Unbekannt;BTC;u1;;;;;;;;;;0,0001;0,0002',
    ].join('\n');
    const deResult = detectImporter(de)!.parse(de);
    // A bitcoin credit such as a Kickback is booked as a credit.
    expect(deResult.drafts).toMatchObject([
      { kind: 'rebate-credit', sats: 10_000, note: 'Kickback', externalRef: 'rebate-credit:k1' },
    ]);
    expect(deResult.skipped).toEqual([
      { line: 2, reason: 'Not Bitcoin: ETH', leftOut: { asset: 'ETH' } },
      { line: 3, reason: 'Not Bitcoin: BCH', leftOut: { asset: 'BCH' } },
      {
        line: 4,
        reason: 'Account entry without amount: Registrierung',
        leftOut: { accountEntry: 'Registrierung' },
      },
      {
        line: 5,
        reason: 'Account entry without amount: Registrierung',
        leftOut: { accountEntry: 'Registrierung' },
      },
      // An unknown entry that moves bitcoin still needs a decision.
      { line: 7, reason: 'Review Bitcoin.de entry type: unbekannt' },
    ]);
    const bv = [
      bitvavoHeader,
      'UTC,2024-03-20,12:00:00,buy,ETH,1,BTC,0.05,BTC,-0.05,,,completed,synthetic,',
      'UTC,2024-03-20,12:00:00,buy,,1,EUR,50,EUR,-50,,,completed,synthetic2,',
      'UTC,2024-03-20,12:00:00,buy,XRP,100,EUR,0.5,EUR,-50,EUR,0.1,completed,x1,',
      'UTC,2024-03-20,12:00:00,staking,DOGE,1e2,,,,,,,pending,x2,',
      'UTC,2024-03-20,12:00:00,sell,ETH,-1,EUR,3000,EUR,3000,BTC,0.00001,completed,x3,',
    ].join('\n');
    expect(detectImporter(bv)!.parse(bv).skipped).toEqual([
      { line: 2, reason: 'Review the BTC side of this row. Other currency: ETH' },
      { line: 3, reason: 'Currency is missing' },
      { line: 4, reason: 'Not Bitcoin: XRP', leftOut: { asset: 'XRP' } },
      { line: 5, reason: 'Not Bitcoin: DOGE', leftOut: { asset: 'DOGE' } },
      { line: 6, reason: 'Review the BTC side of this row. Other currency: ETH' },
    ]);
  });

  it('uses Bitcoin.de settlement amounts and distinguishes withdrawals from their fees', () => {
    const csv = [
      bitcoinDeHeader,
      '15.07.2023 12:00:00;Kauf;BTC;one;;50000;BTC / EUR;0,1;5000;EUR;0,099;4.975,00;EUR;0,099;0,2',
      '2024-08-15 12:00:00;Verkauf;BTC;two;;60000;BTC / EUR;0.1;6000;EUR;0.099;5970;EUR;-0.1;0.1',
      '2024-08-16 12:00:00;Auszahlung;BTC;three;;;;;;;;;;-0.001;0.099',
      '2024-08-16 12:00:00;Netzwerk-Gebühr;BTC;three;;;;;;;;;;-0.00001;0.09899',
    ].join('\n');
    for (const delimiter of [';', '\t']) {
      const text = csv.replaceAll(';', delimiter);
      const importer = detectImporter(text);
      expect(importer?.id).toBe('bitcoin-de');
      const { drafts, skipped } = importer!.parse(text);
      expect(skipped).toEqual([]);
      expect(drafts).toMatchObject([
        // The price is the offer's `Kurs`; the rest of the settlement is the fee.
        {
          kind: 'buy',
          sats: 9900000,
          fiatAmount: 4950,
          feeAmount: 25,
          feeCurrency: 'EUR',
          occurredAt: '2023-07-15T10:00:00.000Z',
        },
        { kind: 'sell', sats: 10000000, fiatAmount: 6000, feeAmount: 30, feeCurrency: 'EUR' },
        { kind: 'withdrawal', sats: 100000 },
        { kind: 'fee', sats: 1000, feeAmount: 1000, feeCurrency: 'BTC' },
      ]);
      // Cost and proceeds still include the Bitcoin.de fee.
      const accountId = crypto.randomUUID();
      const venue = createVenueAccount(createWorkspace('Bitcoin.de fixture', 'mainnet'), {
        id: accountId,
        name: 'Bitcoin.de',
        counterpartyId: crypto.randomUUID(),
        colors: { kyc: '#777777', noKyc: '#999999' },
      });
      const added = addTradeDrafts(venue, drafts.slice(0, 2), { accountId }).workspace;
      const rows = buildTradeLedger(added, undefined).rows;
      expect(rows.map((r) => [r.price, r.netPrice])).toEqual([
        [50000, 4975 / 0.099],
        [60000, 59700],
      ]);
      const lots = computeLedgerLots(added, rows, [], undefined, 'fifo');
      expect(lots.disposals[0]).toMatchObject({ proceeds: 5970, cost: 4975 });
      expect(findDuplicates(drafts, [])).toEqual([false, false, false, false]);
      expect(findDuplicates(drafts, drafts)).toEqual([true, true, true, true]);
    }
  });

  it('reads a Kurs with a German thousands separator against the pre-fee columns', () => {
    const parse = (rate: string, preBtc = '0,1', preFiat = '5000') => {
      const text = [
        bitcoinDeHeader,
        `15.07.2023 12:00:00;Kauf;BTC;one;;${rate};BTC / EUR;${preBtc};${preFiat};EUR;0,099;4.975,00;EUR;0,099;0,2`,
      ].join('\n');
      return detectImporter(text)!.parse(text).drafts[0];
    };
    const split = { fiatAmount: 4950, feeAmount: 25, feeCurrency: 'EUR' };
    expect(parse('50.000,00')).toMatchObject(split);
    expect(parse('50.000')).toMatchObject(split);
    // Without the pre-fee columns, only the reading leaving a plausible fee remains.
    expect(parse('50.000', '', '')).toMatchObject(split);
    // A rate no reading fits keeps the settlement amount, fee included.
    const unsplit = parse('5', '', '');
    expect(unsplit).toMatchObject({ fiatAmount: 4975 });
    expect(unsplit.feeAmount).toBeUndefined();
  });

  it('imports ordinary EUR bank movements separately and preserves timestamp precision for referenced fills', () => {
    const csv = [
      bitcoinDeHeader,
      '01.03.2025 10:00:00,123;Einzahlung;EUR;bank;;;;;;;;;;500,50;500,50',
      '01.03.2025 10:00:00,987;Auszahlung;EUR;bank;;;;;;;;;;-200,00;300,50',
      '01.03.2025;Einzahlung;EUR;invalid;;;;;;;;;;-20;280,50',
    ].join('\n');
    const parsed = detectImporter(csv)!.parse(csv);
    expect(parsed.drafts).toMatchObject([
      { kind: 'fiat-deposit', sats: 0, fiatAmount: 500.5, occurredAt: '2025-03-01T09:00:00.123Z' },
      { kind: 'fiat-withdrawal', sats: 0, fiatAmount: 200, occurredAt: '2025-03-01T09:00:00.987Z' },
    ]);
    expect(parsed.skipped).toHaveLength(1);
    const accountId = crypto.randomUUID();
    const w = createVenueAccount(createWorkspace('Bank fixture', 'mainnet'), {
      id: accountId,
      name: 'Bank fixture',
      counterpartyId: crypto.randomUUID(),
      colors: { kyc: '#777777', noKyc: '#999999' },
    });
    const { workspace, rejected } = addTradeDrafts(w, parsed.drafts, { accountId });
    expect(rejected).toEqual([]);
    const rows = buildTradeLedger(workspace, undefined).rows;
    const lots = computeLedgerLots(
      workspace,
      rows,
      venueAccountSummaries(workspace, rows, undefined),
      undefined,
      'fifo',
    );
    expect(lots).toMatchObject({ review: [], open: [], disposals: [] });
    const bv = [
      bitvavoHeader,
      'UTC,2025-03-01,,deposit,EUR,20,,,,,,,Completed,in,',
      'UTC,2025-03-01,09:00:00.123,deposit,BTC,0.04,,,,,,,Completed,btc-in,',
    ].join('\n');
    expect(detectImporter(bv)!.parse(bv).drafts).toMatchObject([
      { occurredAt: '2025-03-01', kind: 'fiat-deposit' },
      { occurredAt: '2025-03-01T09:00:00.123Z', kind: 'deposit' },
    ]);
  });

  it('reconciles Bitvavo settlement cash and BTC fees and lists unresolved rows', () => {
    const text = [
      bitvavoHeader,
      'UTC+2,2023-07-15,12:00:00,buy,BTC,0.1,EUR,50000,EUR,-5010,EUR,10,Completed,b,',
      'Europe/Berlin,15-07-2024,12:00:00,sell,BTC,-0.1,EUR,50000,EUR,4990,EUR,10,Completed,s,',
      'UTC,2024-08-01,11:00:00,buy,BTC,0.099,EUR,50000,EUR,-5000,BTC,0.001,Completed,t,',
      'UTC,2024-08-01,11:00:00,buy,BTC,0.1,EUR,50000,EUR,-4700,EUR,0,Completed,u,',
      'UTC,2024-08-01,11:00:00,deposit,BTC,0.1,,,,,,,Pending,d,',
      'UTC,2024-08-01,11:00:00,withdrawal,BTC,-0.05,,,,,BTC,0.0001,Completed,w,',
    ].join('\n');
    const importer = detectImporter(text);
    expect(importer?.id).toBe('bitvavo');
    const { drafts, skipped } = importer!.parse(text);
    expect(drafts).toMatchObject([
      {
        kind: 'buy',
        sats: 10000000,
        fiatAmount: 5000,
        feeAmount: 10,
        feeCurrency: 'EUR',
        occurredAt: '2023-07-15T10:00:00.000Z',
      },
      {
        kind: 'sell',
        sats: 10000000,
        fiatAmount: 5000,
        feeAmount: 10,
        feeCurrency: 'EUR',
        occurredAt: '2024-07-15T10:00:00.000Z',
      },
      { kind: 'buy', sats: 10000000, fiatAmount: 5000, feeAmount: 100000, feeCurrency: 'BTC' },
      // The 0.0001 BTC fee is part of the 0.05 BTC debit.
      { kind: 'withdrawal', sats: 4990000, feeAmount: 10000, feeCurrency: 'BTC' },
    ]);
    expect(skipped.map((row) => row.line)).toEqual([5, 6]);
  });

  it('books fiat funding and crypto credits separately and masks the bank identifier', () => {
    const text = [
      bitvavoHeader,
      'UTC,2024-02-03,09:00:00,deposit,EUR,1000,,,,,,,Completed,f1,DE00000000000000001234',
      'UTC,2024-02-04,09:00:00,withdrawal,EUR,-500,,,,,EUR,0.50,Completed,f2,DE00000000000000001234',
      'UTC,2024-02-04,10:00:00,withdrawal,EUR,-5,,,,,,,Completed,f3,Synthetic Bank',
      'UTC,2024-02-05,09:00:00,affiliates,EUR,1.50,,,,,,,Completed,same,',
      'UTC,2024-02-05,09:00:00,rebate,EUR,0.75,,,,,,,Completed,same,',
      'UTC,2024-02-05,10:00:00,affiliate,EUR,2.00,,,,,EUR,0.10,,e1,',
      'UTC,2024-02-06,09:00:00,affiliate,BTC,0.0002,,,,,,,,c1,',
      'UTC,2024-02-07,09:00:00,rebate,BTC,0.0003,,,,,,,Completed,c2,',
      'UTC,2024-02-08,09:00:00,deposit,BTC,0.2,,,,,,,Completed,c3,synthetic-endpoint',
      'UTC,2024-02-09,09:00:00,withdrawal,BTC,-0.3,,,,,,,Cancelled,c4,',
    ].join('\n');
    const result = detectImporter(text)!.parse(text);
    expect(result.drafts).toMatchObject([
      {
        kind: 'fiat-deposit',
        fiatCurrency: 'EUR',
        fiatAmount: 1000,
        sats: 0,
        reportedBankLast4: '1234',
      },
      {
        kind: 'fiat-withdrawal',
        fiatAmount: 500,
        sats: 0,
        feeAmount: 0.5,
        feeCurrency: 'EUR',
        reportedBankLast4: '1234',
      },
      { kind: 'fiat-withdrawal', fiatAmount: 5, externalRef: 'f3' },
      { kind: 'fiat-affiliate', fiatAmount: 1.5, sats: 0 },
      { kind: 'fiat-rebate', fiatAmount: 0.75, sats: 0 },
      // A euro credit with a separate fee and no status is recorded as shown, without questions.
      { kind: 'fiat-affiliate', fiatAmount: 2, feeAmount: 0.1, feeCurrency: 'EUR' },
      { kind: 'affiliate-credit', sats: 20000, confirmSettlement: true },
      { kind: 'rebate-credit', sats: 30000 },
      { kind: 'deposit', sats: 20000000, address: 'synthetic-endpoint' },
    ]);
    expect(JSON.stringify(result)).not.toContain('DE00000000000000001234');
    // Bank endpoints, euro rows and the cost of credits are not import questions; only the blank status of a BTC credit is.
    expect(result.drafts[5].confirmSettlement).toBe(false);
    expect(result.warnings).toEqual({
      6: [
        'Status is missing. Select this row only after confirming settlement in the exchange history.',
      ],
    });
    expect(result.skipped).toHaveLength(1);
    expect(findDuplicates(result.drafts, [])).not.toContain(true);
    expect(findDuplicates(result.drafts, result.drafts)).not.toContain(false);
  });

  it('keeps the signed movement of a returned Bitcoin.de deposit separate from its original booking', () => {
    const text = [
      bitcoinDeHeader,
      '2025-02-03 09:00:00;Einzahlung;BTC;ref;;;;;;;;;;0.02;0.02',
      '2025-02-04 09:00:00;Rücküberweisung der Einzahlung;BTC;ref;return-endpoint;;;;;;;;;-0.02;0',
      '2025-02-05 09:00:00;Rücküberweisung der Einzahlung;EUR;other;;;;;;;;;;-50;0',
    ].join('\n');
    const { drafts, skipped } = detectImporter(text)!.parse(text);
    expect(skipped).toEqual([]);
    expect(drafts).toMatchObject([
      { kind: 'deposit', sats: 2000000 },
      {
        kind: 'withdrawal',
        sats: 2000000,
        address: 'return-endpoint',
        note: 'Rücküberweisung der Einzahlung',
      },
      { kind: 'fiat-withdrawal', fiatAmount: 50, sats: 0 },
    ]);
    expect(findDuplicates(drafts, [])).not.toContain(true);
  });
});

// The same purchases and sale through both readers must produce the documented euro results.
it.each([
  [
    'Bitcoin.de',
    [
      bitcoinDeHeader,
      '2022-01-10 12:00:00;Kauf;BTC;old;;20000;BTC / EUR;0.1;2000;EUR;0.1;2000;EUR;0.1;0.1',
      '2024-03-10 12:00:00;Kauf;BTC;young;;40000;BTC / EUR;0.1;4000;EUR;0.1;4000;EUR;0.1;0.2',
      '2024-06-10 12:00:00;Verkauf;BTC;sale;;60000;BTC / EUR;0.15;9000;EUR;0.15;9000;EUR;-0.15;0.05',
    ].join('\n'),
  ],
  [
    'Bitvavo',
    [
      bitvavoHeader,
      'UTC,2022-01-10,12:00:00,buy,BTC,0.1,EUR,20000,EUR,-2000,EUR,0,Completed,old,',
      'UTC,2024-03-10,12:00:00,buy,BTC,0.1,EUR,40000,EUR,-4000,EUR,0,Completed,young,',
      'UTC,2024-06-10,12:00:00,sell,BTC,-0.15,EUR,60000,EUR,9000,EUR,0,Completed,sale,',
    ].join('\n'),
  ],
])(
  'carries the historical EUR average, remaining basis and both holding periods from %s through the saved ledger',
  (name, csv) => {
    const accountId = crypto.randomUUID();
    const initial = createVenueAccount(createWorkspace('Synthetic example', 'mainnet'), {
      id: accountId,
      counterpartyId: crypto.randomUUID(),
      name,
      colors: { kyc: '#777777', noKyc: '#999999' },
    });
    const { drafts, skipped } = detectImporter(csv)!.parse(csv);
    expect(skipped).toEqual([]);
    const { workspace, rejected } = addTradeDrafts(initial, drafts, { accountId });
    expect(rejected).toEqual([]);
    const { rows } = buildTradeLedger(workspace, undefined);
    const lots = computeLedgerLots(
      workspace,
      rows,
      venueAccountSummaries(workspace, rows, undefined),
      undefined,
      'fifo',
    );
    const [report] = germanFifoYears(lots.disposals, lots.review);
    expect(lots.review).toEqual([]);
    expect(periodGain(report, 'Over one year')).toEqual({
      sats: 1e7,
      pricedSats: 1e7,
      gain: 4000,
      partial: false,
    });
    expect(periodGain(report, 'Within one year')).toEqual({
      sats: 5e6,
      pricedSats: 5e6,
      gain: 1000,
      partial: false,
    });
    expect(ledgerKpis(rows).averageBuyPrice).toBe(30000);
    expect(remainingCostSummary(lots.open)).toMatchObject({
      totalSats: 5e6,
      knownCostEur: 2000,
      average: 40000,
    });
  },
);
