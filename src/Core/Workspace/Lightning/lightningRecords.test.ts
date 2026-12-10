import { describe, expect, it } from 'vitest';
import {
  assertLightningBudget,
  LIGHTNING_ENTRY_KINDS,
  lightningRecordsSchema,
  MAX_LIGHTNING_ENTRIES,
  validateLightningRecords,
} from './lightningRecords';

const ACCOUNT = '00000000-0000-4000-8000-0000000000aa';
const entry = {
  id: 'phoenix:1',
  time: '2026-03-01T10:00:00Z',
  msat: -1_500_000,
  feeMsat: 4_000,
  kind: 'payment' as const,
  paymentHash: 'AB'.repeat(32),
  note: 'Coffee',
  source: 'phoenix-csv',
};

describe('Lightning ledger records', () => {
  it('keeps the accounting fields and drops anything else, such as preimages', () => {
    const parsed = lightningRecordsSchema.parse({
      ledgers: [
        {
          counterpartyId: ACCOUNT.toUpperCase(),
          entries: [{ ...entry, preimage: 'cd'.repeat(32), route: ['node'] }],
        },
      ],
    });
    expect(parsed.ledgers[0]).toEqual({
      counterpartyId: ACCOUNT,
      entries: [{ ...entry, paymentHash: 'ab'.repeat(32) }],
    });
    expect(JSON.stringify(parsed)).not.toContain('cd'.repeat(32));
  });

  it('accepts every entry kind, including on-chain deposits and withdrawals of a node wallet', () => {
    const entries = LIGHTNING_ENTRY_KINDS.map((kind, n) => ({ ...entry, id: `entry:${n}`, kind }));
    expect(LIGHTNING_ENTRY_KINDS).toEqual([
      'payment',
      'receipt',
      'channel-open',
      'channel-close',
      'swap-in',
      'swap-out',
      'fee',
      'deposit',
      'withdrawal',
    ]);
    const deposit = { ...entry, id: 'cln:deposit', kind: 'deposit', msat: 50_000_000, feeMsat: 0 };
    const withdrawal = { ...deposit, id: 'cln:withdrawal', kind: 'withdrawal', msat: -20_000_000 };
    const parsed = lightningRecordsSchema.parse({
      ledgers: [
        {
          counterpartyId: ACCOUNT,
          entries: [...entries, { ...deposit, txid: 'EF'.repeat(32) }, withdrawal],
        },
      ],
    });
    expect(parsed.ledgers[0].entries.map(({ kind }) => kind)).toEqual([
      ...LIGHTNING_ENTRY_KINDS,
      'deposit',
      'withdrawal',
    ]);
    expect(parsed.ledgers[0].entries.at(-2)).toMatchObject({ txid: 'ef'.repeat(32) });
  });

  it.each([
    ['a negative fee', { feeMsat: -1 }],
    ['fractional millisatoshis', { msat: 1.5 }],
    ['an unknown kind', { kind: 'refund' }],
    ['a time without offset', { time: '2026-03-01T10:00:00' }],
    ['a short payment hash', { paymentHash: 'ab' }],
  ])('rejects %s', (_name, change) => {
    expect(() =>
      lightningRecordsSchema.parse({
        ledgers: [{ counterpartyId: ACCOUNT, entries: [{ ...entry, ...change }] }],
      }),
    ).toThrow();
  });

  it('requires a known account, one ledger per account and unique entries', () => {
    const records = { ledgers: [{ counterpartyId: ACCOUNT, entries: [entry] }] };
    expect(validateLightningRecords(records, new Set([ACCOUNT]))).toBe(records);
    expect(() => validateLightningRecords(records, new Set())).toThrow(
      'not part of this workspace',
    );
    expect(() =>
      validateLightningRecords(
        { ledgers: [...records.ledgers, ...records.ledgers] },
        new Set([ACCOUNT]),
      ),
    ).toThrow('at most one Lightning ledger');
    expect(() =>
      validateLightningRecords(
        { ledgers: [{ counterpartyId: ACCOUNT, entries: [entry, entry] }] },
        new Set([ACCOUNT]),
      ),
    ).toThrow('duplicate entry');
  });

  it('counts entries across ledgers before parsing', () => {
    const half = Array.from({ length: MAX_LIGHTNING_ENTRIES / 2 + 1 }, () => ({}));
    expect(() =>
      assertLightningBudget({ ledgers: [{ entries: half }, { entries: half }] }),
    ).toThrow('Lightning entries');
    expect(() => assertLightningBudget({ ledgers: [{ entries: half }] })).not.toThrow();
  });
});
