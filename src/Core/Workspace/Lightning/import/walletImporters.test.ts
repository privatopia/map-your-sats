// The synthetic wallet samples describe four payments, each seen from both wallets. Every pair
// must share its payment hash, so transfers between own accounts can be matched by it.
import { describe, expect, it } from 'vitest';
import { albyHubImporter } from './albyHub';
import { blinkImporter } from './blink';
import { bullBitcoinImporter } from './bullBitcoin';
import { lightningImporterById } from './registry';
import { hashOfPreimage, satDecimalMsat, unguard, walletTime } from './walletCsv';
import {
  ALBY_HUB_SAMPLE,
  BLINK_SAMPLE,
  BULL_BITCOIN_SAMPLE,
  ZEUS_INVOICES_SAMPLE,
  ZEUS_PAYMENTS_SAMPLE,
} from './walletSamples.fixture';
import { zeusImporter } from './zeus';

const hashes = (text: string, importer: typeof blinkImporter, kind: string) =>
  importer
    .parse(text)
    .entries.filter((entry) => entry.kind === kind)
    .map((entry) => entry.paymentHash);

describe('Lightning wallet importers', () => {
  it('are registered under their IDs', () => {
    for (const id of ['blink-csv', 'zeus-csv', 'alby-hub-csv', 'bull-bitcoin-csv'])
      expect(lightningImporterById(id)?.id).toBe(id);
  });

  it('give both sides of a payment between two wallets the same hash', () => {
    const h = (byte: string) => hashOfPreimage(byte.repeat(32));
    // H1: Bull sends to Blink. H2: Zeus pays Alby Hub. H3: Zeus receives (from Phoenix).
    // H4: Alby Hub pays (Phoenix).
    expect(hashes(BULL_BITCOIN_SAMPLE, bullBitcoinImporter, 'payment')).toEqual([h('11')]);
    expect(hashes(BLINK_SAMPLE, blinkImporter, 'receipt')).toEqual([h('11')]);
    expect(hashes(ZEUS_PAYMENTS_SAMPLE, zeusImporter, 'payment')).toEqual([h('22')]);
    expect(hashes(ALBY_HUB_SAMPLE, albyHubImporter, 'receipt')).toEqual([h('22')]);
    expect(hashes(ZEUS_INVOICES_SAMPLE, zeusImporter, 'receipt')[0]).toBe(h('33'));
    expect(hashes(ALBY_HUB_SAMPLE, albyHubImporter, 'payment')).toEqual([h('44')]);
    expect(h('11')).toBe('02d449a31fbb267c8f352e9968a79e3e5fc95c1bbeaa502fd6454ebde5a4bedc');
  });

  it('read JavaScript date strings by their offset', () => {
    expect(walletTime('Fri May 08 2026 11:00:05 GMT+0200 (Mitteleuropäische Sommerzeit)')).toEqual({
      time: '2026-05-08T09:00:05.000Z',
    });
    expect(walletTime('Fri May 08 2026 11:00:05 GMT+0200')).toEqual({
      time: '2026-05-08T09:00:05.000Z',
    });
    expect(walletTime('Fri May 08 2026 11:00:05 GMT')).toEqual({
      time: '2026-05-08T11:00:05.000Z',
    });
    expect(walletTime('2026-05-08T11:00:05+02:00')).toEqual({ time: '2026-05-08T09:00:05.000Z' });
    expect(walletTime('Fri May 08 2026 11:00:05')).toEqual({ needsTimeZone: true });
    expect(walletTime('Fri May 08 2026 11:00:05', 'Not/AZone')).toEqual({ needsTimeZone: true });
    expect(walletTime('Fri Feb 30 2026 11:00:05 GMT+0000')).toBeUndefined();
    expect(walletTime('yesterday')).toBeUndefined();
  });

  it('read fractional sats exactly and remove only a formula guard', () => {
    expect(satDecimalMsat('2100.5')).toBe(2_100_500);
    expect(satDecimalMsat('0.001')).toBe(1);
    expect(satDecimalMsat('-250000', true)).toBe(-250_000_000);
    expect(satDecimalMsat('-1')).toBeUndefined();
    expect(satDecimalMsat('1.0001')).toBeUndefined();
    expect(satDecimalMsat('1e3')).toBeUndefined();
    expect(unguard("'=1+1")).toBe('=1+1');
    expect(unguard("' -x")).toBe(' -x');
    expect(unguard("'quoted'")).toBe("'quoted'");
  });
});
