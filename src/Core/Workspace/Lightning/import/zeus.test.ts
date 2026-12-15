// Synthetic rows; the layout follows Zeus's source code (see VENDOR.md), not a real export.
import { describe, expect, it } from 'vitest';
import { detectLightningImporter } from './registry';
import { NEEDS_TIME_ZONE } from './walletCsv';
import {
  ZEUS_INVOICES_SAMPLE,
  ZEUS_ONCHAIN_SAMPLE,
  ZEUS_PAYMENTS_SAMPLE,
} from './walletSamples.fixture';
import { zeusImporter } from './zeus';

const H2 = '9f72ea0cf49536e3c66c787f705186df9a4378083753ae9536d65b3ad7fcddc4';
const H3 = 'deb0e38ced1e41de6f92e70e80c418d2d356afaaa99e26f5939dbc7d3ef4772a';

const quoted = (...cells: string[]) =>
  cells.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',');

describe('Zeus CSV', () => {
  it('detects each of the three files', () => {
    expect(detectLightningImporter(ZEUS_INVOICES_SAMPLE)).toBe(zeusImporter);
    expect(detectLightningImporter(ZEUS_PAYMENTS_SAMPLE)).toBe(zeusImporter);
    expect(detectLightningImporter(ZEUS_ONCHAIN_SAMPLE)).toBe(zeusImporter);
  });

  it('reads invoices as receipts, with fractional sats to the millisatoshi', () => {
    const result = zeusImporter.parse(ZEUS_INVOICES_SAMPLE);
    expect(result.problems).toEqual([]);
    expect(result.entries).toEqual([
      {
        id: `zeus:invoice:${H3}`,
        time: '2026-05-06T07:12:00.000Z',
        msat: 10_000_000,
        feeMsat: 0,
        kind: 'receipt',
        paymentHash: H3,
        note: 'from phoenix (fake)',
        source: 'zeus-csv',
      },
      {
        id: `zeus:invoice:${'e'.repeat(64)}`,
        time: '2026-05-07T19:00:00.000Z',
        msat: 2_100_500,
        feeMsat: 0,
        kind: 'receipt',
        paymentHash: 'e'.repeat(64),
        note: 'zap (fake)',
        source: 'zeus-csv',
      },
    ]);
  });

  it('reads payments without their destination or invoice', () => {
    const result = zeusImporter.parse(ZEUS_PAYMENTS_SAMPLE);
    expect(result.problems).toEqual([]);
    expect(result.entries).toEqual([
      {
        id: `zeus:payment:${H2}`,
        time: '2026-05-08T09:00:05.000Z',
        msat: -50_000_000,
        feeMsat: 0,
        kind: 'payment',
        paymentHash: H2,
        note: 'to alby hub (fake) · own transfer',
        source: 'zeus-csv',
      },
    ]);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('03aaaa');
    expect(serialized).not.toContain('lnbc');
  });

  it("skips the node's on-chain transactions, which belong to a Bitcoin wallet", () => {
    const result = zeusImporter.parse(ZEUS_ONCHAIN_SAMPLE);
    expect(result.entries).toEqual([]);
    expect(result.problems.map((p) => [p.row, p.ignored])).toEqual([
      [2, true],
      [3, true],
    ]);
  });

  it('skips Cashu and unpaid rows, removes the formula guard and reports bad amounts', () => {
    const header = ZEUS_INVOICES_SAMPLE.split('\n')[0];
    const time = 'Wed May 06 2026 09:12:00 GMT+0200 (Central European Summer Time)';
    const text = [
      header,
      quoted('500', 'lnbc5u1pcashufake', '', 'ecash mint', '', time, 'Expired'),
      quoted('0', 'lnbc1pfakeunpaid', 'a1'.repeat(32), '', '', time, 'Expired'),
      quoted('700', 'lnbc7u1pfake', 'b2'.repeat(32), "'=SUM(A1)", "'-own", time, 'Expired'),
      quoted('1.2345', 'lnbc1pfake', 'c3'.repeat(32), '', '', time, 'Expired'),
      quoted('-5', 'lnbc1pfake', 'd4'.repeat(32), '', '', time, 'Expired'),
      quoted(
        '5',
        'lnbc1pfake',
        'e5'.repeat(32),
        '',
        '',
        'Thu Jan 01 1970 01:00:00 GMT+0100 (CET)',
        '',
      ),
    ].join('\n');
    const result = zeusImporter.parse(text);
    expect(result.entries.map((e) => [e.paymentHash, e.msat, e.note])).toEqual([
      ['b2'.repeat(32), 700_000, '=SUM(A1) · -own'],
    ]);
    expect(result.problems.map((p) => [p.row, !!p.ignored])).toEqual([
      [2, true],
      [3, true],
      [5, false],
      [6, false],
      [7, false],
    ]);
  });

  it('never takes a time without offset as UTC', () => {
    const header = ZEUS_PAYMENTS_SAMPLE.split('\n')[0];
    const text = [
      header,
      quoted('03' + 'ab'.repeat(32), '', H2, '50000', '', '', 'Fri May 08 2026 11:00:05'),
    ].join('\n');
    const first = zeusImporter.parse(text);
    expect(first.entries).toEqual([]);
    expect(first.problems).toEqual([{ row: 2, reason: NEEDS_TIME_ZONE }]);
    expect(first.needsTimeZone).toBe(true);
    const second = zeusImporter.parse(text, { timeZone: 'Europe/Berlin' });
    expect(second.entries.map((e) => e.time)).toEqual(['2026-05-08T09:00:05.000Z']);
    const utc = zeusImporter.parse(text, { timeZone: 'UTC' });
    expect(utc.entries.map((e) => e.time)).toEqual(['2026-05-08T11:00:05.000Z']);
  });
});
