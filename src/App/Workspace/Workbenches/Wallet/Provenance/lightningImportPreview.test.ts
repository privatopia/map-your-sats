import { describe, expect, it } from 'vitest';
import { lndJsonImporter } from '../../../../../Core/Workspace/Lightning/import/lndJson';
import { phoenixImporter } from '../../../../../Core/Workspace/Lightning/import/phoenix';
import { previewLightningImport } from './lightningImportPreview';

const HEADER =
  'date,id,type,amount_msat,amount_fiat,fee_credit_msat,mining_fee_sat,mining_fee_fiat,service_fee_msat,service_fee_fiat,payment_hash,tx_id,confirmed_at,destination,description,payment_preimage';
const HASH = 'a1'.repeat(32);
const FUNDING = 'c1'.repeat(32);
const CLOSING = 'c2'.repeat(32);

const options = (times: Record<string, string> = {}) => ({
  network: 'mainnet' as const,
  blockTime: (txid: string) => times[txid],
});

describe('Lightning import preview', () => {
  it('leaves out entries the ledger has, by ID or by the same payment in another export', () => {
    const file = [
      HEADER,
      `2026-03-01T10:00:00Z,r1,lightning_received,5000000,,0,0,,0,,${HASH},,,,,`,
      `2026-03-02T10:00:00Z,s1,lightning_sent,-2001000,,0,0,,1000,,${'b2'.repeat(32)},,,,,`,
      `2026-03-03T10:00:00Z,x1,mystery_payment,1000,,0,0,,0,,,,,,,`,
    ].join('\n');
    const existing = [
      {
        id: 'lnd:invoice:' + HASH,
        time: '2026-03-01T10:00:00Z',
        msat: 5_000_000,
        feeMsat: 0,
        kind: 'receipt' as const,
        paymentHash: HASH,
      },
    ];
    const preview = previewLightningImport(file, phoenixImporter, existing, options());
    expect(preview.fresh.map((entry) => entry.id)).toEqual(['phoenix:s1']);
    expect(preview.duplicates).toBe(1);
    expect(preview.problems).toEqual([{ row: 4, reason: expect.any(String) }]);
    expect(preview.netSats).toBe(-2001);
    expect(preview.feeSats).toBe(1);
    expect(preview.undated).toEqual([]);
  });

  it('names every channel transaction it cannot date, and dates them once they are known', () => {
    const file = JSON.stringify({
      channels: [
        {
          channel_point: `${FUNDING}:0`,
          closing_tx_hash: CLOSING,
          capacity: '1000000',
          settled_balance: '600000',
          close_type: 'COOPERATIVE_CLOSE',
          open_initiator: 'INITIATOR_LOCAL',
        },
      ],
    });
    const undated = previewLightningImport(file, lndJsonImporter, [], options());
    expect(undated.fresh).toEqual([]);
    expect(undated.undated.sort()).toEqual([FUNDING, CLOSING].sort());
    // Knowing only the funding time still leaves the closing to look up.
    expect(
      previewLightningImport(
        file,
        lndJsonImporter,
        [],
        options({ [FUNDING]: '2026-02-01T00:00:00.000Z' }),
      ).undated,
    ).toEqual([CLOSING]);
    const dated = previewLightningImport(
      file,
      lndJsonImporter,
      [],
      options({ [FUNDING]: '2026-02-01T00:00:00.000Z', [CLOSING]: '2026-03-01T00:00:00.000Z' }),
    );
    expect(dated.undated).toEqual([]);
    expect(dated.fresh.map((entry) => [entry.kind, entry.time])).toEqual([
      ['channel-open', '2026-02-01T00:00:00.000Z'],
      ['channel-close', '2026-03-01T00:00:00.000Z'],
    ]);
    expect(dated.problems).toEqual([]);
  });
});
