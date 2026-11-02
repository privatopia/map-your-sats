// Rows adapted from BTC-Tracker's src/tests/parsers/cashapp-revolutx.test.ts
// (https://github.com/wilqq-the/BTC-Tracker @ f7c63dfa). MIT License, Copyright (c) 2025 wilqq-the.
import { describe, expect, it } from 'vitest';
import { detectImporter } from './registry';
import { revolutXImporter } from './revolutx';

const CSV = `Symbol,Type,Quantity,Price,Value,Fees,Date
USD,Inne,,,"8,50$","0,00 PLN","3 sty 2025, 08:22:11"
BTC,Kupno — Revolut X,"0,00011234","44 500,00$","4,99$","0,00$","3 sty 2025, 08:23:04"
BTC,Kupno — Revolut X,"0,00107000","46 728,97$","50,00$","0,02$","26 lut 2025, 13:16:10"
BTC,Sprzedaż — Revolut X,"0,00050000","95 000,00$","47,50$","0,05$","14 paź 2025, 09:01:02"
BTC,Buy,0.001,"€60,000.00","€60.00","€0.10","Jan 3, 2025, 10:00:00"`;

describe('Revolut X', () => {
  it('reads localised Polish and English rows and skips fiat top-ups', () => {
    expect(detectImporter(CSV)).toBe(revolutXImporter);
    const result = revolutXImporter.parse(CSV);
    expect(result.drafts.map((d) => [d.kind, d.sats, d.fiatAmount, d.fiatCurrency])).toEqual([
      ['buy', 11_234, 4.99, 'USD'],
      ['buy', 107_000, 50, 'USD'],
      ['sell', 50_000, 47.5, 'USD'],
      ['buy', 100_000, 60, 'EUR'],
    ]);
    expect(result.drafts[1]).toMatchObject({
      feeAmount: 0.02,
      occurredAt: '2025-02-26T13:16:10.000Z',
    });
    expect(result.drafts[3].occurredAt).toBe('2025-01-03T10:00:00.000Z');
    expect(result.skipped).toEqual([
      { line: 2, reason: 'Not bitcoin (fiat top-up or another coin)' },
    ]);
  });
});
