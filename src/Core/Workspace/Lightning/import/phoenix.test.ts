// Synthetic rows. Amount and fee semantics per row type follow Kassiber's Phoenix specification.
import { describe, expect, it } from 'vitest';
import { phoenixImporter } from './phoenix';
import { detectLightningImporter, findDuplicateEntries } from './registry';

const HASH_IN = 'a1'.repeat(32);
const HASH_OUT = 'b2'.repeat(32);
const TX_SWAP = 'c3'.repeat(32);
const TX_CLOSE = 'd4'.repeat(32);
const PREIMAGE = 'e5'.repeat(32);

const HEADER =
  'date,id,type,amount_msat,amount_fiat,fee_credit_msat,mining_fee_sat,mining_fee_fiat,service_fee_msat,service_fee_fiat,payment_hash,tx_id,confirmed_at,destination,description,payment_preimage';

const VALID = [
  `2026-03-01T10:00:00Z,r1,lightning_received,97000000,55.10 EUR,0,1000,,2000000,,${HASH_IN},,,,Salary,${PREIMAGE}`,
  `2026-03-02T09:30:00.123Z,s1,lightning_sent,-101000,,0,0,,1000,,${HASH_OUT},,,lnbc1fakeinvoice,"Coffee, black",${PREIMAGE}`,
  `2026-03-03T12:00:00+01:00,o1,swap_out,-50300000,,0,300,,0,,,${TX_SWAP},,bc1qfakeaddress,,`,
  `2026-03-04T08:00:00Z,c1,channel_close,-20200000,,0,200,,0,,,${TX_CLOSE},,,,`,
  `2026-03-05T08:00:00Z,b1,fee_bumping,-150000,,0,150,,0,,,${TX_CLOSE},,,,`,
  `2026-03-06T08:00:00Z,l1,liquidity_purchase,-1300000,,-5000,300,,1000000,,,,,,,`,
  `2026-03-07T08:00:00Z,i1,swap_in,99000000,,0,500,,500000,,,${TX_SWAP},,,,`,
  `2026-03-08T08:00:00Z,f1,lightning_received,4000,,4000,0,,0,,${'f6'.repeat(32)},,,,,`,
];
/** The sum of `amount_msat` over the valid rows: what the wallet balance changed by. */
const VALID_TOTAL_MSAT = 123_953_000;

const MALFORMED = [
  `2026-03-09T08:00:00Z,x1,lightning_sent,5000,,0,0,,0,,,,,,,`,
  `2026-03-09T08:00:00Z,x2,lightning_sent,-1000,,0,0,,2000,,,,,,,`,
  `2026-03-09T08:00:00Z,x3,lightning_received,1000,,0,-1,,0,,,,,,,`,
  `2026-03-09T08:00:00Z,x4,fee_bumping,-1000,,0,2,,0,,,,,,,`,
  `2026-03-09T08:00:00Z,x5,mystery_payment,1000,,0,0,,0,,,,,,,`,
  `2026-03-09 08:00:00,x6,lightning_received,1000,,0,0,,0,,,,,,,`,
  `2026-03-09T08:00:00Z,x7,lightning_received,1.5,,0,0,,0,,,,,,,`,
  `2026-03-09T08:00:00Z,r1,lightning_received,1000,,0,0,,0,,,,,,,`,
  `2026-03-09T08:00:00Z,x8,lightning_received,1000,,0,0,,0,,not-a-hash,,,,,`,
];

const FILE = [HEADER, ...VALID, ...MALFORMED].join('\n');

describe('Phoenix CSV', () => {
  it('is detected by its columns', () => {
    expect(detectLightningImporter(FILE)).toBe(phoenixImporter);
  });

  it('books each payment type with its principal and fees', () => {
    const result = phoenixImporter.parse(FILE);
    expect(result.entries.map((e) => [e.id, e.kind, e.msat, e.feeMsat])).toEqual([
      ['phoenix:r1', 'receipt', 100_000_000, 3_000_000],
      ['phoenix:s1', 'payment', -100_000, 1_000],
      ['phoenix:o1', 'swap-out', -50_000_000, 300_000],
      ['phoenix:c1', 'channel-close', -20_000_000, 200_000],
      ['phoenix:b1', 'fee', 0, 150_000],
      ['phoenix:l1', 'fee', 0, 1_300_000],
      ['phoenix:i1', 'swap-in', 100_000_000, 1_000_000],
      ['phoenix:f1', 'receipt', 4_000, 0],
    ]);
    expect(result.rows).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect(result.entries[0]).toEqual({
      id: 'phoenix:r1',
      time: '2026-03-01T10:00:00.000Z',
      msat: 100_000_000,
      feeMsat: 3_000_000,
      kind: 'receipt',
      paymentHash: HASH_IN,
      note: 'Salary · 55.10 EUR',
      source: 'phoenix-csv',
    });
    expect(result.entries[1]).toMatchObject({
      time: '2026-03-02T09:30:00.123Z',
      note: 'Coffee, black',
    });
    expect(result.entries[2]).toMatchObject({ time: '2026-03-03T11:00:00.000Z', txid: TX_SWAP });
  });

  it('round-trips the balance change to the exact millisatoshi', () => {
    const { entries } = phoenixImporter.parse(FILE);
    const total = entries.reduce((sum, entry) => sum + entry.msat - entry.feeMsat, 0);
    expect(total).toBe(VALID_TOTAL_MSAT);
  });

  it('reports malformed rows instead of guessing', () => {
    const result = phoenixImporter.parse(FILE);
    const firstMalformed = VALID.length + 2;
    expect(result.problems.map((p) => p.row)).toEqual(
      MALFORMED.map((_, index) => firstMalformed + index),
    );
    expect(result.problems.every((p) => !p.ignored && p.reason)).toBe(true);
    expect(result.problems[7].reason).toMatch(/earlier row/);
  });

  it('keeps no preimage, invoice or address from the file', () => {
    const serialized = JSON.stringify(phoenixImporter.parse(FILE));
    expect(serialized).not.toContain(PREIMAGE);
    expect(serialized).not.toContain('lnbc1fakeinvoice');
    expect(serialized).not.toContain('bc1qfakeaddress');
  });

  it('finds every entry again when the same or a newer export is imported', () => {
    const first = phoenixImporter.parse([HEADER, ...VALID.slice(0, 5)].join('\n'));
    const newer = phoenixImporter.parse([HEADER, ...VALID].join('\n'));
    expect(findDuplicateEntries(newer.entries, first.entries)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('reads a file without the optional columns', () => {
    const result = phoenixImporter.parse(
      `date,id,type,amount_msat\n2026-03-01T10:00:00Z,r1,lightning_received,1000`,
    );
    expect(result.entries).toEqual([
      {
        id: 'phoenix:r1',
        time: '2026-03-01T10:00:00.000Z',
        msat: 1000,
        feeMsat: 0,
        kind: 'receipt',
        source: 'phoenix-csv',
      },
    ]);
    expect(result.problems).toEqual([]);
  });
  it('reads files above the 5 MB of exchange exports, up to the 25 MB the dialog accepts', () => {
    // 6 MB: a long description, as a busy wallet's export can reach with ordinary rows.
    const big = [HEADER, VALID[0], VALID[1].replace('"Coffee, black"', 'x'.repeat(6_000_000))];
    const result = phoenixImporter.parse(big.join('\n'));
    expect(result.problems).toEqual([]);
    expect(result.entries.map((entry) => entry.id)).toEqual(['phoenix:r1', 'phoenix:s1']);
    // Beyond the row limit the file is refused with the reason, not as too large.
    const rows = phoenixImporter.parse(HEADER + '\n,'.repeat(500_001));
    expect(rows.problems).toEqual([{ row: 0, reason: 'The file has more than 500,000 rows' }]);
  });
});
