// Receive and purchase rows adapted from BTC-Tracker's src/tests/parsers/strike-receive.test.ts
// (https://github.com/wilqq-the/BTC-Tracker @ f7c63dfa). MIT License, Copyright (c) 2025 wilqq-the.
import { describe, expect, it } from 'vitest';
import { detectImporter } from './registry';
import { STRIKE_DATE_ORDER_UNCLEAR, strikeImporter } from './strike';

const HASH = 'ab'.repeat(32);
const FORMAT_A = `Transaction ID,Time (UTC),Status,Transaction Type,Amount EUR,Fee EUR,Amount BTC,Fee BTC,Description,Exchange Rate,Transaction Hash
d-001,Sep 01 2026 09:00:00,Completed,Deposit,100.00,,,,,,
p-001,Sep 02 2026 09:00:00,Completed,Purchase,-50.00,0.25,0.00070000,,,71428.57,
r-001,Sep 04 2026 12:27:46,Completed,Receive,,,0.00050000,,,,
r-002,Sep 06 2026 08:00:00,Completed,Receive,,,0.01000000,,,,${HASH}
x-001,Sep 07 2026 08:00:00,Reversed,Purchase,-10.00,,0.0001,,,100000,
t-001,Sep 08 2026 08:00:00,Completed,Trade,-20.00,,0,,Initiated target order,,
t-002,Sep 09 2026 08:00:00,Completed,Trade,0,,0.00020000,,Executed target order,100000.00,`;

const FORMAT_B = `Reference,Date & Time (UTC),Transaction Type,Amount USD,Fee USD,Amount BTC,Fee BTC,BTC Price,Cost Basis (USD),Destination,Description,Transaction Hash,Note
s-001,Oct 01 2026 10:00:00,Send,,,-0.00500000,0.00001000,90000,,bc1qexampledestination,,${HASH},cold storage
s-002,Oct 02 2026 10:00:00,Sell,45.00,0.50,-0.00050000,,90000,,,,,`;

describe('Strike', () => {
  it('reads purchases, receives and executed target orders from the older statement', () => {
    expect(detectImporter(FORMAT_A)).toBe(strikeImporter);
    const result = strikeImporter.parse(FORMAT_A);
    expect(result.drafts.map((d) => [d.externalRef, d.kind, d.sats])).toEqual([
      ['p-001', 'buy', 70_000],
      ['r-001', 'deposit', 50_000],
      ['r-002', 'deposit', 1_000_000],
      ['t-002', 'buy', 20_000],
    ]);
    expect(result.drafts[0]).toMatchObject({
      fiatAmount: 50,
      fiatCurrency: 'EUR',
      feeAmount: 0.25,
      occurredAt: '2026-09-02T09:00:00.000Z',
    });
    expect(result.drafts[1].note).toBe('Lightning');
    expect(result.drafts[2].txid).toBe(HASH);
    expect(result.drafts[3]).toMatchObject({ fiatAmount: 20, note: 'Target order' });
    expect(result.skipped.map((s) => s.line)).toEqual([2, 6, 7]);
  });

  it('reads sends with destination and the network fee inside the debit, and sells, from the newer statement', () => {
    const result = strikeImporter.parse(FORMAT_B);
    expect(result.drafts[0]).toMatchObject({
      kind: 'withdrawal',
      // The fee is part of the 0.005 BTC debit.
      sats: 499_000,
      txid: HASH,
      address: 'bc1qexampledestination',
      feeAmount: 1_000,
      feeCurrency: 'BTC',
      note: 'cold storage',
    });
    expect(result.drafts[1]).toMatchObject({
      kind: 'sell',
      sats: 50_000,
      fiatAmount: 45,
      fiatCurrency: 'USD',
      feeAmount: 0.5,
    });
  });
});

describe('Strike Activity export dates', () => {
  const HEADER =
    'Reference,Date & Time (UTC),Transaction Type,Amount EUR,Fee EUR,Amount BTC,Fee BTC,BTC Price,Destination,Description,Transaction Hash,Note';
  const receive = (reference: string, date: string) => `${reference},${date},Receive,,,0.001,,,,,,`;
  const times = (...rows: string[]) =>
    strikeImporter.parse([HEADER, ...rows].join('\n')).drafts.map((draft) => draft.occurredAt);

  it('reads the dates month first when a second part above 12 shows it', () => {
    expect(times(receive('a', '8/22/2026 9:39'), receive('b', '4/6/2026 11:09'))).toEqual([
      '2026-08-22T09:39:00.000Z',
      '2026-04-06T11:09:00.000Z',
    ]);
  });

  it('reads the dates day first when a first part above 12 shows it', () => {
    expect(times(receive('a', '22/8/2026 9:39'), receive('b', '4/6/2026 11:09'))).toEqual([
      '2026-08-22T09:39:00.000Z',
      '2026-06-04T11:09:00.000Z',
    ]);
  });

  it('takes the reading that keeps the rows in time order when no part is above 12', () => {
    // Month first: 6 April, 5 April, 4 March, 12 January, in descending order. Day first, the
    // last row would be 1 December after 3 April.
    expect(
      times(
        receive('a', '4/6/2026 10:00'),
        receive('b', '4/5/2026 10:00'),
        receive('c', '3/4/2026 10:00'),
        receive('d', '1/12/2026 10:00'),
      ),
    ).toEqual([
      '2026-04-06T10:00:00.000Z',
      '2026-04-05T10:00:00.000Z',
      '2026-03-04T10:00:00.000Z',
      '2026-01-12T10:00:00.000Z',
    ]);
  });

  it('reads no row of a file whose dates read both ways', () => {
    for (const rows of [
      // Both readings keep the order.
      [receive('a', '4/6/2026 10:00'), receive('b', '3/5/2026 10:00')],
      // One date is day first, another month first.
      [receive('a', '22/8/2026 9:39'), receive('b', '8/22/2026 9:39')],
    ]) {
      const result = strikeImporter.parse([HEADER, ...rows].join('\n'));
      expect(result.drafts).toEqual([]);
      expect(result.skipped).toEqual([
        { line: 2, reason: STRIKE_DATE_ORDER_UNCLEAR },
        { line: 3, reason: STRIKE_DATE_ORDER_UNCLEAR },
      ]);
    }
  });
});

describe('Strike target sales', () => {
  const HEADER =
    'Reference,Date & Time (UTC),Transaction Type,Amount EUR,Fee EUR,Amount BTC,Fee BTC,BTC Price,Destination,Description,Transaction Hash,Note';
  const parse = (...rows: string[]) => strikeImporter.parse([HEADER, ...rows].join('\n'));

  it('books an executed target sale once, at the execution, with the reserved bitcoin', () => {
    const result = parse(
      'done,8/21/2026 21:45,Sale,198,,,,99000,,Executed target order,,',
      'done,8/21/2026 21:42,Sale,,,-0.00202,0.00002,100000,,Initiated target order,,',
    );
    expect(result.drafts).toEqual([
      {
        source: 'strike',
        externalRef: 'done',
        occurredAt: '2026-08-21T21:45:00.000Z',
        kind: 'sell',
        sats: 200_000,
        fiatAmount: 198,
        fiatCurrency: 'EUR',
        feeAmount: 2_000,
        feeCurrency: 'BTC',
        note: 'Target order',
      },
    ]);
    expect(result.lines).toEqual([2]);
    expect(result.skipped.map((row) => row.line)).toEqual([3]);
  });

  it('books nothing for open and cancelled target sales and reports incomplete ones', () => {
    const result = parse(
      'open,8/23/2026 10:00,Sale,,,-0.00404,0.00004,100000,,Initiated target order,,',
      'gone,8/21/2026 21:30,Sale,,,0.00303,,100000,,Cancelled/expired target order,,',
      'gone,8/21/2026 20:47,Sale,,,-0.00303,0.00003,100000,,Initiated target order,,',
      'lone,8/20/2026 20:00,Sale,50,,,,100000,,Executed target order,,',
      'both,8/19/2026 20:01,Sale,50,,,0.00001,100000,,Executed target order,,',
      'both,8/19/2026 20:00,Sale,,,-0.0005,,100000,,Initiated target order,,',
    );
    expect(result.drafts).toEqual([]);
    expect(result.skipped.map((row) => row.line)).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it('reports a target sale with an impossible amount on its rows and still reads the rest', () => {
    const result = parse(
      'ok,8/22/2026 10:00,Sale,45,,-0.0005,,90000,,,,',
      'bad,8/21/2026 21:45,Sale,198,,,,99000,,Executed target order,,',
      'bad,8/21/2026 21:42,Sale,,,-30000000,0.00002,100000,,Initiated target order,,',
    );
    expect(result.drafts.map((d) => [d.externalRef, d.kind, d.sats])).toEqual([
      ['ok', 'sell', 50_000],
    ]);
    expect(result.skipped).toEqual([
      { line: 3, reason: 'Bitcoin amount exceeds the supply.' },
      { line: 4, reason: 'Bitcoin amount exceeds the supply.' },
    ]);
  });
});

describe('Strike fiat fees', () => {
  const HEADER =
    'Reference,Date & Time (UTC),Transaction Type,Amount EUR,Fee EUR,Amount BTC,Fee BTC,BTC Price,Destination,Description,Transaction Hash,Note';
  const fiat = (row: string) => {
    const [draft] = strikeImporter.parse([HEADER, row].join('\n')).drafts;
    return [draft.fiatAmount, draft.feeAmount];
  };

  it('takes the fee out of an amount the row price shows to include it', () => {
    // 0.001 BTC at 100000 is worth 100: a buy of 101 paid the fee in it, a sale of 99 had it taken.
    expect(fiat('a,Mar 08 2026 09:15:00,Purchase,-101,1,0.001,,100000,,,,')).toEqual([100, 1]);
    expect(fiat('b,Mar 08 2026 09:15:00,Sale,99,1,-0.001,,100000,,,,')).toEqual([100, 1]);
  });

  it('keeps the fee beside an amount the row price shows to be before it, or cannot place', () => {
    expect(fiat('a,Mar 08 2026 09:15:00,Purchase,-100,1,0.001,,100000,,,,')).toEqual([100, 1]);
    expect(fiat('b,Mar 08 2026 09:15:00,Sale,100,1,-0.001,,100000,,,,')).toEqual([100, 1]);
    // No price, or a price neither reading meets: the amount is before the fee.
    expect(fiat('c,Mar 08 2026 09:15:00,Purchase,-101,1,0.001,,,,,,')).toEqual([101, 1]);
    expect(fiat('d,Mar 08 2026 09:15:00,Sale,99,1,-0.001,,90000,,,,')).toEqual([99, 1]);
  });
});

describe('Strike Lightning payments', () => {
  const HEADER =
    'Reference,Date & Time (UTC),Transaction Type,Amount EUR,Fee EUR,Amount BTC,Fee BTC,BTC Price,Destination,Description,Transaction Hash,Note';
  const PAYMENT_HASH = 'cd'.repeat(32);

  it('keeps the payment hash of a Lightning row as a Lightning reference, not as a txid', () => {
    const result = strikeImporter.parse(
      [
        HEADER,
        `in,Mar 08 2026 10:37:13,Receive,,,0.002,,,lnbc1sampleinvoice,,${PAYMENT_HASH},Coffee`,
        `out,Mar 09 2026 10:37:13,Send,,,-0.001,0.00001,,someone@example.com,,${PAYMENT_HASH},`,
        `chain,Mar 10 2026 10:37:13,Send,,,-0.001,0.00001,,bc1qexampledestination,,${HASH},`,
      ].join('\n'),
    );
    const [receive, send, chain] = result.drafts;
    expect(receive.txid).toBeUndefined();
    expect(receive.note).toBe(`Coffee · Lightning payment hash ${PAYMENT_HASH}`);
    expect(send).toMatchObject({ kind: 'withdrawal', sats: 99_000 });
    expect(send.txid).toBeUndefined();
    expect(send.address).toBeUndefined();
    expect(send.note).toBe(`Lightning payment hash ${PAYMENT_HASH}`);
    expect(chain).toMatchObject({ txid: HASH, address: 'bc1qexampledestination' });
    // The payment hash also gets a field of its own, for matching with an own Lightning ledger.
    expect(receive.paymentHash).toBe(PAYMENT_HASH);
    expect(send.paymentHash).toBe(PAYMENT_HASH);
    expect(chain.paymentHash).toBeUndefined();
  });
});
