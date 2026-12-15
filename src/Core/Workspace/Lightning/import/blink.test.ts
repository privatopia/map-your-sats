// Synthetic rows; the layout follows Blink's source code (see VENDOR.md), not a real export.
import { describe, expect, it } from 'vitest';
import { blinkImporter } from './blink';
import { detectLightningImporter } from './registry';
import { NEEDS_TIME_ZONE } from './walletCsv';
import { BLINK_SAMPLE } from './walletSamples.fixture';

const H1 = '02d449a31fbb267c8f352e9968a79e3e5fc95c1bbeaa502fd6454ebde5a4bedc';
const HEADER = BLINK_SAMPLE.split('\n')[0];

/** One Blink row from the columns that matter; the others stay blank. */
function row(cells: {
  id: string;
  type: string;
  credit?: number | string;
  debit?: number | string;
  fee?: number;
  currency?: string;
  timestamp?: string;
  pending?: boolean;
  memo?: string;
  hash?: string;
}) {
  const time = cells.timestamp ?? 'Wed May 06 2026 12:00:00 GMT+0000 (Coordinated Universal Time)';
  const hash = cells.hash ?? '';
  return [
    cells.id,
    'wallet-fake',
    cells.type,
    cells.credit ?? 0,
    cells.debit ?? 0,
    cells.fee ?? 0,
    cells.currency ?? 'BTC',
    time,
    cells.pending ? 'true' : 'false',
    '',
    cells.memo ?? '',
    '',
    '',
    'recipient-wallet-fake',
    'fakeuser',
    'payer memo fake',
    hash,
    '03' + 'ab'.repeat(32),
    'false',
    'bc1qaddressfake',
    hash,
    '',
    '',
    '',
  ].join(',');
}

describe('Blink CSV', () => {
  it('is detected by its ledger columns', () => {
    expect(detectLightningImporter(BLINK_SAMPLE)).toBe(blinkImporter);
  });

  it('reads the sample: payment hash on Lightning rows, transaction ID on on-chain rows', () => {
    const result = blinkImporter.parse(BLINK_SAMPLE);
    expect(result.problems).toEqual([]);
    expect(result.entries).toEqual([
      {
        id: 'blink:aaaaaaaaaaaaaaaaaaaaaaa1',
        time: '2026-05-03T10:15:02.000Z',
        msat: 21_000_000,
        feeMsat: 0,
        kind: 'receipt',
        paymentHash: H1,
        note: 'from bull (fake)',
        source: 'blink-csv',
      },
      {
        id: 'blink:aaaaaaaaaaaaaaaaaaaaaaa2',
        time: '2026-05-04T08:00:40.000Z',
        // The fee is inside the debit of 3012.
        msat: -3_000_000,
        feeMsat: 12_000,
        kind: 'payment',
        paymentHash: 'c'.repeat(64),
        note: 'coffee (fake)',
        source: 'blink-csv',
      },
      {
        id: 'blink:aaaaaaaaaaaaaaaaaaaaaaa3',
        time: '2026-05-05T18:30:00.000Z',
        msat: 100_000_000,
        feeMsat: 0,
        kind: 'deposit',
        txid: 'd'.repeat(64),
        source: 'blink-csv',
      },
    ]);
    expect(result.rows).toEqual([2, 3, 4]);
  });

  it('keeps no node key, address, username or wallet ID', () => {
    const text = [HEADER, row({ id: 'p1', type: 'payment', debit: 100, hash: 'ab'.repeat(32) })];
    const serialized = JSON.stringify(blinkImporter.parse(text.join('\n')));
    for (const dropped of [
      '03abab',
      'bc1q',
      'fakeuser',
      'recipient-wallet',
      'wallet-fake',
      'payer',
    ])
      expect(serialized).not.toContain(dropped);
    expect(JSON.stringify(blinkImporter.parse(BLINK_SAMPLE))).not.toContain('02ffff');
  });

  it('imports dollar-wallet rows without an amount, matchable by their payment hash only', () => {
    const hash = 'ef'.repeat(32);
    const text = [
      HEADER,
      row({ id: 'u1', type: 'invoice', credit: 1260, currency: 'USD', hash, memo: 'tip' }),
      row({ id: 'u2', type: 'payment', debit: '250', currency: 'USD', hash: 'fe'.repeat(32) }),
    ].join('\n');
    const { entries, problems } = blinkImporter.parse(text);
    expect(problems).toEqual([]);
    expect(entries.map((e) => [e.kind, e.msat, e.feeMsat, e.paymentHash, e.note])).toEqual([
      ['receipt', 0, 0, hash, 'Dollar wallet: 12.60 USD · tip'],
      ['payment', 0, 0, 'fe'.repeat(32), 'Dollar wallet: -2.50 USD'],
    ]);
  });

  it('lowers a payment fee by its refund and books a refund without payment as a receipt', () => {
    const paid = 'a1'.repeat(32);
    const alone = 'b2'.repeat(32);
    const text = [
      HEADER,
      // Newest first, as a history lists it: the refund comes before its payment.
      row({ id: 'r1', type: 'fee_reimbursement', credit: 4, hash: paid }),
      row({ id: 'p1', type: 'payment', debit: 1010, fee: 10, hash: paid }),
      row({ id: 'r2', type: 'fee_reimbursement', credit: 3, hash: alone }),
    ].join('\n');
    const result = blinkImporter.parse(text);
    expect(result.entries.map((e) => [e.id, e.kind, e.msat, e.feeMsat, e.paymentHash])).toEqual([
      ['blink:p1', 'payment', -1_000_000, 6_000, paid],
      ['blink:r2', 'receipt', 3_000, 0, undefined],
    ]);
    expect(result.problems).toEqual([{ row: 2, reason: expect.any(String), ignored: true }]);
    // The balance moves by the debit less the refund.
    const total = result.entries.reduce((sum, e) => sum + e.msat - e.feeMsat, 0);
    expect(total).toBe((-1010 + 4 + 3) * 1000);
  });

  it('books moves inside Blink without a hash and skips pending rows', () => {
    const text = [
      HEADER,
      row({ id: 's1', type: 'self_trade', debit: 5000, hash: 'c1'.repeat(32) }),
      row({ id: 'o1', type: 'onchain_payment', debit: 20_500, fee: 500, hash: 'd1'.repeat(32) }),
      row({ id: 'n1', type: 'onchain_receipt', credit: 1000, pending: true }),
      row({ id: 'x1', type: 'routing_fee', credit: 10 }),
      row({ id: 'x2', type: 'invoice', debit: 10 }),
      row({ id: 'x3', type: 'payment', debit: 10, fee: 11 }),
      row({ id: 'x4', type: 'invoice', credit: 10, currency: 'EUR' }),
      row({ id: 'x5', type: 'invoice', credit: 10, hash: 'not-a-hash' }),
    ].join('\n');
    const result = blinkImporter.parse(text);
    expect(result.entries.map((e) => [e.id, e.kind, e.msat, e.feeMsat, e.txid])).toEqual([
      ['blink:s1', 'payment', -5_000_000, 0, undefined],
      ['blink:o1', 'withdrawal', -20_000_000, 500_000, 'd1'.repeat(32)],
    ]);
    expect(result.entries[0].paymentHash).toBeUndefined();
    expect(result.entries[0].note).toBe('Between the bitcoin and dollar wallets of this account');
    expect(result.problems.map((p) => [p.row, !!p.ignored])).toEqual([
      [4, true],
      [5, false],
      [6, false],
      [7, false],
      [8, false],
      [9, false],
    ]);
  });

  it('reads the offset in the time and asks for a time zone only when there is none', () => {
    const zoned = row({
      id: 't1',
      type: 'invoice',
      credit: 1,
      timestamp: 'Sun May 03 2026 06:15:02 GMT-0400 (Eastern Daylight Time)',
    });
    const bare = row({
      id: 't2',
      type: 'invoice',
      credit: 1,
      timestamp: 'Sun May 03 2026 12:15:02',
    });
    const text = [HEADER, zoned, bare].join('\n');
    const first = blinkImporter.parse(text);
    expect(first.entries.map((e) => e.time)).toEqual(['2026-05-03T10:15:02.000Z']);
    expect(first.problems).toEqual([{ row: 3, reason: NEEDS_TIME_ZONE }]);
    expect(first.needsTimeZone).toBe(true);
    const second = blinkImporter.parse(text, { timeZone: 'Europe/Berlin' });
    expect(second.entries.map((e) => e.time)).toEqual([
      '2026-05-03T10:15:02.000Z',
      '2026-05-03T10:15:02.000Z',
    ]);
    expect(second.needsTimeZone).toBeUndefined();
  });
});
