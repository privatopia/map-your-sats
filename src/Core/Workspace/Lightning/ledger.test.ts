import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { saveCounterparty } from '../Counterparties/counterparties';
import { validateWorkspace, type Workspace } from '../workspace';
import {
  importLightningEntries,
  lightningEntryDirection,
  lightningLedger,
  lightningOwnTransfers,
  lightningPaymentHints,
  lightningSteps,
  removeLightningLedger,
} from './ledger';
import { MAX_LIGHTNING_ENTRIES, type LightningEntry } from './lightningRecords';

const uuid = (n: number) => `30000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const hash = (n: number) => n.toString(16).padStart(64, '0');
const PHOENIX = uuid(1);
const NODE = uuid(2);

const entry = (
  id: string,
  time: string,
  msat: number,
  extra: Partial<LightningEntry> = {},
): LightningEntry => ({
  id,
  time,
  msat,
  feeMsat: 0,
  kind: msat < 0 ? 'payment' : 'receipt',
  ...extra,
});

function accounts(): Workspace {
  let workspace = createWorkspace('Lightning', 'mainnet');
  workspace = saveCounterparty(workspace, { id: PHOENIX, name: 'Phoenix' });
  return saveCounterparty(workspace, { id: NODE, name: 'Home node' });
}

describe('Lightning ledger steps', () => {
  it('orders entries by time and rounds the running balance, not each entry', () => {
    const steps = lightningSteps([
      entry('c', '2026-07-01T10:00:02Z', -400),
      entry('a', '2026-07-01T10:00:00Z', -400),
      entry('b', '2026-07-01T10:00:01+00:00', -400),
      entry('d', '2026-07-01T12:00:03+02:00', 5_000_000, { feeMsat: 1_500 }),
    ]);
    expect(steps.map((step) => [step.entry.id, step.sats, step.feeSats])).toEqual([
      ['a', 0, 0],
      ['b', -1, 0],
      ['c', 0, 0],
      // +02:00 places it at 10:00:03Z, after c; 4,998,500 msat in, from -1,200 msat.
      ['d', 4_998, 2],
    ]);
    // The steps add up to the ledger balance in whole sats.
    expect(steps.reduce((sum, step) => sum + step.sats, 0)).toBe(Math.round(4_997_300 / 1000));
  });

  it('gives the direction of a named transaction between wallets and account', () => {
    expect(lightningEntryDirection({ kind: 'channel-open', msat: 0 })).toBe('sent');
    expect(lightningEntryDirection({ kind: 'swap-in', msat: 5 })).toBe('sent');
    expect(lightningEntryDirection({ kind: 'channel-close', msat: -5 })).toBe('received');
    expect(lightningEntryDirection({ kind: 'swap-out', msat: -5 })).toBe('received');
    expect(lightningEntryDirection({ kind: 'payment', msat: -5 })).toBe('received');
    expect(lightningEntryDirection({ kind: 'fee', msat: 0 })).toBeUndefined();
  });

  it('moves a deposit into the account and a withdrawal out of it, whatever their amounts', () => {
    expect(lightningEntryDirection({ kind: 'deposit', msat: 0 })).toBe('sent');
    expect(lightningEntryDirection({ kind: 'withdrawal', msat: 0 })).toBe('received');
    expect(lightningEntryDirection({ kind: 'withdrawal', msat: 5 })).toBe('received');
  });
});

describe('Lightning own transfers and payment hints', () => {
  it('pairs a payment and a receipt of two own ledgers, and leaves it out of the hint', () => {
    const workspace: Pick<Workspace, 'lightning'> = {
      lightning: {
        ledgers: [
          {
            counterpartyId: PHOENIX,
            entries: [
              entry('p1', '2026-07-02T10:00:00Z', -1_000_000, {
                feeMsat: 10_000,
                paymentHash: hash(1),
              }),
              entry('p2', '2026-07-03T10:00:00Z', -2_000_000, {
                feeMsat: 1_000,
                paymentHash: hash(2),
              }),
              // Paid twice from the same ledger and received once elsewhere: ambiguous.
              entry('p3', '2026-07-04T10:00:00Z', -500_000, { paymentHash: hash(3) }),
              entry('p4', '2026-07-04T11:00:00Z', -500_000, { paymentHash: hash(3) }),
            ],
          },
          {
            counterpartyId: NODE,
            entries: [
              entry('r1', '2026-07-02T10:00:01Z', 1_000_000, { paymentHash: hash(1) }),
              entry('r3', '2026-07-04T10:00:01Z', 500_000, { paymentHash: hash(3) }),
              // A payment and a receipt within one ledger are not a transfer between accounts.
              entry('n1', '2026-07-05T10:00:00Z', -700_000, { paymentHash: hash(4) }),
              entry('n2', '2026-07-05T10:00:01Z', 700_000, { paymentHash: hash(4) }),
            ],
          },
        ],
      },
    };
    expect(lightningOwnTransfers(workspace)).toEqual([
      {
        paymentHash: hash(1),
        from: { counterpartyId: PHOENIX, entryId: 'p1' },
        to: { counterpartyId: NODE, entryId: 'r1' },
        sats: 1_000,
        time: Date.parse('2026-07-02T10:00:00Z'),
      },
    ]);
    expect(lightningPaymentHints(workspace)).toEqual([
      {
        counterpartyId: PHOENIX,
        payments: 3,
        spentSats: 3_001,
        from: Date.parse('2026-07-03T10:00:00Z'),
        until: Date.parse('2026-07-04T11:00:00Z'),
      },
      {
        counterpartyId: NODE,
        payments: 1,
        spentSats: 700,
        from: Date.parse('2026-07-05T10:00:00Z'),
        until: Date.parse('2026-07-05T10:00:00Z'),
      },
    ]);
    expect(lightningOwnTransfers({})).toEqual([]);
    expect(lightningPaymentHints({})).toEqual([]);
  });
});

describe('Lightning ledger edits', () => {
  const first = [
    entry('phoenix:2', '2026-07-03T10:00:00Z', -1_000, { paymentHash: hash(2) }),
    entry('phoenix:1', '2026-07-01T10:00:00Z', 50_000_000),
  ];

  it('creates a ledger on first import and skips entries a re-import repeats', () => {
    const workspace = accounts();
    const imported = importLightningEntries(workspace, PHOENIX.toUpperCase(), first);
    expect(imported).toMatchObject({ added: 2, duplicates: 0 });
    expect(lightningLedger(imported.workspace, PHOENIX)?.entries.map((item) => item.id)).toEqual([
      'phoenix:1',
      'phoenix:2',
    ]);
    // The input was not changed and the earlier workspace has no ledger.
    expect(workspace.lightning).toBeUndefined();
    const again = importLightningEntries(imported.workspace, PHOENIX, [
      ...first,
      entry('phoenix:3', '2026-07-02T10:00:00Z', -2_000),
      entry('phoenix:3', '2026-07-02T10:00:00Z', -2_000),
    ]);
    expect(again).toMatchObject({ added: 1, duplicates: 3 });
    expect(lightningLedger(again.workspace, PHOENIX)?.entries.map((item) => item.id)).toEqual([
      'phoenix:1',
      'phoenix:3',
      'phoenix:2',
    ]);
    const nothingNew = importLightningEntries(again.workspace, PHOENIX, first);
    expect(nothingNew).toMatchObject({ added: 0, duplicates: 2 });
    expect(nothingNew.workspace).toBe(again.workspace);
  });

  it('skips a payment another export names differently, by its kind and payment hash', () => {
    const imported = importLightningEntries(accounts(), NODE, [
      entry('lnd:payment:' + hash(5), '2026-07-01T10:00:00Z', -3_000, { paymentHash: hash(5) }),
    ]).workspace;
    const again = importLightningEntries(imported, NODE, [
      // The same payment from another export of the node, under another ID.
      entry('cln:payment:' + hash(5), '2026-07-01T10:00:01Z', -3_000, { paymentHash: hash(5) }),
      // The same hash in the other direction is a different entry (a payment to oneself).
      entry('lnd:invoice:' + hash(5), '2026-07-01T10:00:01Z', 3_000, { paymentHash: hash(5) }),
      // Repeated within the import under two IDs.
      entry('lnd:payment:' + hash(6), '2026-07-02T10:00:00Z', -1_000, { paymentHash: hash(6) }),
      entry('cln:payment:' + hash(6), '2026-07-02T10:00:00Z', -1_000, { paymentHash: hash(6) }),
    ]);
    expect(again).toMatchObject({ added: 2, duplicates: 2 });
    expect(lightningLedger(again.workspace, NODE)?.entries.map((item) => item.id)).toEqual([
      'lnd:payment:' + hash(5),
      'lnd:invoice:' + hash(5),
      'lnd:payment:' + hash(6),
    ]);
  });

  it('refuses an unknown account, an invalid entry and an import beyond the budget', () => {
    const workspace = accounts();
    expect(() => importLightningEntries(workspace, uuid(99), first)).toThrow('no longer part');
    const secret = 'cd'.repeat(32);
    let message = '';
    try {
      importLightningEntries(workspace, PHOENIX, [{ ...first[0], msat: 1.5, note: secret }]);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/not valid/);
    expect(message).not.toContain(secret);
    const full: Workspace = {
      ...workspace,
      lightning: {
        ledgers: [
          {
            counterpartyId: NODE,
            entries: Array.from({ length: MAX_LIGHTNING_ENTRIES }, (_, index) =>
              entry(`node:${index}`, '2026-07-01T10:00:00Z', 1_000),
            ),
          },
        ],
      },
    };
    expect(() => importLightningEntries(full, PHOENIX, first)).toThrow('at most');
  });

  it('drops kept answers and decisions when a reused entry ID comes back the other way', () => {
    let workspace = importLightningEntries(accounts(), PHOENIX, [
      entry('alby:101', '2026-07-01T10:00:00Z', 5_000_000),
      entry('alby:102', '2026-07-02T10:00:00Z', -1_000_000),
    ]).workspace;
    workspace = importLightningEntries(workspace, NODE, [
      entry('node:1', '2026-07-02T10:00:01Z', 1_000_000),
    ]).workspace;
    workspace = {
      ...workspace,
      lightning: {
        ...workspace.lightning!,
        explanations: [{ counterpartyId: PHOENIX, entryId: 'alby:101', senderId: NODE }],
        transfers: [
          {
            id: uuid(20),
            from: { counterpartyId: PHOENIX, entryId: 'alby:102' },
            to: { counterpartyId: NODE, entryId: 'node:1' },
            basis: 'manual',
            status: 'confirmed',
          },
        ],
      },
    };
    validateWorkspace(workspace);
    const removed = removeLightningLedger(workspace, PHOENIX);
    expect(removed.lightning!.explanations).toHaveLength(1);
    expect(removed.lightning!.transfers).toHaveLength(1);
    // Another hub's export: the same row numbers, the other direction.
    const reimported = importLightningEntries(removed, PHOENIX, [
      entry('alby:101', '2026-08-01T10:00:00Z', -2_000_000),
      entry('alby:102', '2026-08-02T10:00:00Z', 3_000_000),
    ]).workspace;
    expect(() => validateWorkspace(reimported)).not.toThrow();
    expect(reimported.lightning).not.toHaveProperty('explanations');
    expect(reimported.lightning).not.toHaveProperty('transfers');
    // The same file again: what was kept applies again.
    const same = importLightningEntries(removed, PHOENIX, [
      entry('alby:101', '2026-07-01T10:00:00Z', 5_000_000),
      entry('alby:102', '2026-07-02T10:00:00Z', -1_000_000),
    ]).workspace;
    expect(same.lightning!.explanations).toEqual(removed.lightning!.explanations);
    expect(same.lightning!.transfers).toEqual(removed.lightning!.transfers);
  });

  it('removes a ledger and drops the empty record', () => {
    const workspace = importLightningEntries(accounts(), PHOENIX, first).workspace;
    expect(removeLightningLedger(workspace, NODE)).toBe(workspace);
    const removed = removeLightningLedger(workspace, PHOENIX);
    expect(removed).not.toHaveProperty('lightning');
    expect(removed.counterparties).toEqual(workspace.counterparties);
  });
});
