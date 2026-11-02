// Rows adapted from BTC-Tracker's src/tests/parsers/cashapp-revolutx.test.ts
// (https://github.com/wilqq-the/BTC-Tracker @ f7c63dfa). MIT License, Copyright (c) 2025 wilqq-the.
import { describe, expect, it } from 'vitest';
import { cashAppImporter } from './cashapp';
import { detectImporter } from './registry';

const CSV = `Transaction ID,Date,Transaction Type,Currency,Amount,Fee,Net Amount,Asset Type,Asset Price,Asset Amount
"vy3oz1","2025-12-30 23:22:22 PST","Bitcoin Buy","USD","-$0.41","$0.00","-$0.41","BTC","$88,341.37","0.00000464 BTC"
"q81kd0","2025-10-06 08:52:24 PDT","Bitcoin Withdrawal","USD","$1,252.41","$0.00","$1,252.41","BTC","$125,241.22","0.01 BTC"
"m3xx9a","2024-12-13 14:40:23 PST","Bitcoin Lightning Withdrawal","USD","$10.13","$0.00","$10.13","BTC","$101,308.58","0.0001 BTC"
"p0aa7z","2025-08-30 09:38:05 PDT","Bitcoin Sale","USD","$50.00","-$1.49","$48.51","BTC","$107,642.54","0.0004645 BTC"
"d9e2f1","2024-05-31 18:41:15 PDT","Bitcoin Deposit","USD","-$67.39","$0.00","-$67.39","BTC","$67,397.09","0.001 BTC"
"c7t5u3","2025-10-02 14:28:27 PDT","Bitcoin Buy","USD","-$98.15","-$2.00","-$100.15","BTC","$61,071.57","0.00160713 BTC"
"zz0001","2025-10-03 10:00:00 PDT","Bitcoin Boost Reward","USD","$0.00","$0.00","$0.00","BTC","$61,000.00","0.00000100 BTC"`;

describe('Cash App', () => {
  const result = cashAppImporter.parse(CSV);
  const byRef = (ref: string) => result.drafts.find((d) => d.externalRef === ref);

  it('is detected and converts the zone abbreviation to UTC', () => {
    expect(detectImporter(CSV)).toBe(cashAppImporter);
    expect(byRef('vy3oz1')?.occurredAt).toBe('2025-12-31T07:22:22.000Z');
  });

  it('imports buys and sales with amount and fee', () => {
    expect(byRef('c7t5u3')).toMatchObject({
      kind: 'buy',
      sats: 160_713,
      fiatAmount: 98.15,
      fiatCurrency: 'USD',
      feeAmount: 2,
    });
    expect(byRef('p0aa7z')).toMatchObject({
      kind: 'sell',
      sats: 46_450,
      fiatAmount: 50,
      feeAmount: 1.49,
    });
  });

  it('maps on-chain and Lightning movements and skips rewards', () => {
    expect(byRef('q81kd0')).toMatchObject({ kind: 'withdrawal', sats: 1_000_000 });
    expect(byRef('m3xx9a')).toMatchObject({ kind: 'withdrawal', note: 'Lightning' });
    expect(byRef('d9e2f1')).toMatchObject({ kind: 'deposit', sats: 100_000 });
    expect(result.skipped).toEqual([
      { line: 8, reason: 'Cash App bitcoin boost reward is not a trade' },
    ]);
  });
});
