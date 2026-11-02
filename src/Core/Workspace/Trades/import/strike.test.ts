// Receive and purchase rows adapted from BTC-Tracker's src/tests/parsers/strike-receive.test.ts
// (https://github.com/wilqq-the/BTC-Tracker @ f7c63dfa). MIT License, Copyright (c) 2025 wilqq-the.
import { describe, expect, it } from 'vitest';
import { detectImporter } from './registry';
import { strikeImporter } from './strike';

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

  it('reads sends with destination and network fee, and sells, from the newer statement', () => {
    const result = strikeImporter.parse(FORMAT_B);
    expect(result.drafts[0]).toMatchObject({
      kind: 'withdrawal',
      sats: 500_000,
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
