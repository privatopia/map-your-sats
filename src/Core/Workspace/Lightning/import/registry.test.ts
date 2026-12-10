import { describe, expect, it } from 'vitest';
import { strikeImporter } from '../../Trades/import/strike';
import { detectLightningImporter, findDuplicateEntries, lightningImporterById } from './registry';

const HASH = 'ab'.repeat(32);

describe('Lightning importer registry', () => {
  it('finds importers by ID and detects no Lightning format in an exchange export', () => {
    expect(lightningImporterById('phoenix-csv')?.id).toBe('phoenix-csv');
    expect(lightningImporterById('lnd-json')?.id).toBe('lnd-json');
    expect(lightningImporterById('cln-bkpr')?.id).toBe('cln-bkpr');
    const strike =
      'Reference,Date & Time (UTC),Transaction Type,Amount EUR,Fee EUR,Amount BTC,Fee BTC\n' +
      'r-1,Oct 01 2026 10:00:00,Receive,,,0.001,';
    expect(strikeImporter.detect(strike)).toBe(true);
    expect(detectLightningImporter(strike)).toBeUndefined();
    expect(detectLightningImporter('')).toBeUndefined();
  });

  it('treats the same entry ID, or the same kind and payment hash, as a duplicate', () => {
    const existing = [
      { id: 'phoenix:1', kind: 'payment' as const, paymentHash: HASH },
      { id: 'phoenix:2', kind: 'fee' as const },
    ];
    expect(
      findDuplicateEntries(
        [
          { id: 'phoenix:2', kind: 'fee' },
          { id: 'other:1', kind: 'payment', paymentHash: HASH },
          { id: 'other:2', kind: 'receipt', paymentHash: HASH },
          { id: 'phoenix:3', kind: 'fee' },
          { id: 'phoenix:3', kind: 'fee' },
        ],
        existing,
      ),
    ).toEqual([true, true, false, false, true]);
  });
});
