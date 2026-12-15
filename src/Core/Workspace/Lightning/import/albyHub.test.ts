// Synthetic rows; the layout follows Alby Hub's source code (see VENDOR.md), not a real export.
import { describe, expect, it } from 'vitest';
import { albyHubImporter } from './albyHub';
import { detectLightningImporter } from './registry';
import { ALBY_HUB_SAMPLE } from './walletSamples.fixture';

const H2 = '9f72ea0cf49536e3c66c787f705186df9a4378083753ae9536d65b3ad7fcddc4';
const H3 = 'deb0e38ced1e41de6f92e70e80c418d2d356afaaa99e26f5939dbc7d3ef4772a';
const H4 = 'bb391415c05e39d77ca17381d3be3f7d0cd5e5332e5a579311adaa0aa62106e9';

describe('Alby Hub CSV', () => {
  it('is detected by its columns', () => {
    expect(detectLightningImporter(ALBY_HUB_SAMPLE)).toBe(albyHubImporter);
  });

  it('reads settled rows only, amounts in millisatoshis and the fee apart', () => {
    const result = albyHubImporter.parse(ALBY_HUB_SAMPLE);
    expect(result.entries).toEqual([
      {
        id: `alby:in:${H2}`,
        time: '2026-05-08T09:00:06.000Z',
        msat: 50_000_000,
        feeMsat: 0,
        kind: 'receipt',
        paymentHash: H2,
        note: 'to alby hub (fake)',
        source: 'alby-hub-csv',
      },
      {
        id: `alby:out:${H4}`,
        time: '2026-05-10T12:00:02.000Z',
        msat: -7_500_000,
        feeMsat: 3_000,
        kind: 'payment',
        paymentHash: H4,
        note: 'to phoenix (fake)',
        source: 'alby-hub-csv',
      },
    ]);
    expect(result.problems).toEqual([{ row: 4, reason: 'Payment did not succeed', ignored: true }]);
  });

  it('keeps no preimage, invoice or metadata', () => {
    const serialized = JSON.stringify(albyHubImporter.parse(ALBY_HUB_SAMPLE));
    expect(serialized).not.toContain('2'.repeat(64));
    expect(serialized).not.toContain('4'.repeat(64));
    expect(serialized).not.toContain('lnbc');
    expect(serialized).not.toContain('comment');
  });

  it('reads columns by name in any order, and hashes a preimage only when the hash is missing', () => {
    const text = [
      'paymentHash,preimage,state,type,id,createdAt,settledAt,amountMsat,feesPaidMsat,description,label_project',
      `"","${'33'.repeat(32)}","settled","incoming","7","2026-05-06T07:11:00Z","2026-05-06T07:12:00+02:00","10000000","0","'=tip","secret label"`,
      `"${'ab'.repeat(32)}","${'44'.repeat(32)}","settled","outgoing","8","2026-05-06T08:00:00Z","2026-05-06T08:00:01Z","5000","1000","",""`,
      `"","","pending","incoming","9","2026-05-06T09:00:00Z","","1000","0","",""`,
      `"","","settled","incoming","10","2026-05-06T09:00:00Z","2026-05-06T09:00:00Z","","","",""`,
    ].join('\n');
    const result = albyHubImporter.parse(text);
    expect(
      result.entries.map((e) => [e.id, e.time, e.msat, e.feeMsat, e.paymentHash, e.note]),
    ).toEqual([
      [`alby:in:${H3}`, '2026-05-06T05:12:00.000Z', 10_000_000, 0, H3, '=tip'],
      // The stated hash is kept as it is; the preimage is not checked against it.
      [
        `alby:out:${'ab'.repeat(32)}`,
        '2026-05-06T08:00:01.000Z',
        -5_000,
        1_000,
        'ab'.repeat(32),
        undefined,
      ],
    ]);
    expect(result.problems).toEqual([
      { row: 4, reason: 'Not settled yet', ignored: true },
      { row: 5, reason: 'No amount' },
    ]);
    expect(JSON.stringify(result)).not.toContain('secret label');
  });

  it('names entries by payment hash and direction, so another hub reusing a row ID differs', () => {
    const header = 'id,type,state,paymentHash,createdAt,settledAt,amountMsat';
    const first = albyHubImporter.parse(
      [header, `101,incoming,settled,${H2},2026-05-10T12:00:00Z,2026-05-10T12:00:02Z,1000`].join(
        '\n',
      ),
    ).entries;
    const second = albyHubImporter.parse(
      [
        header,
        `101,outgoing,settled,${H4},2026-06-10T12:00:00Z,2026-06-10T12:00:02Z,1000`,
        `102,outgoing,settled,,2026-06-11T12:00:00Z,2026-06-11T12:00:02Z,1000`,
      ].join('\n'),
    ).entries;
    expect(first.map((e) => e.id)).toEqual([`alby:in:${H2}`]);
    // Without a hash the row ID is all there is.
    expect(second.map((e) => e.id)).toEqual([`alby:out:${H4}`, 'alby:102']);
  });

  it('falls back to the older amount and sat columns', () => {
    const text = [
      'id,type,state,paymentHash,createdAt,settledAt,amount,amountSat,feesPaidSat',
      `1,outgoing,settled,${H4},2026-05-10T12:00:00Z,2026-05-10T12:00:02Z,7500000,7500,3`,
      `2,incoming,settled,${H2},2026-05-10T12:00:00Z,2026-05-10T12:00:02Z,,250,`,
    ].join('\n');
    expect(albyHubImporter.parse(text).entries.map((e) => [e.msat, e.feeMsat])).toEqual([
      [-7_500_000, 3_000],
      [250_000, 0],
    ]);
  });
});
