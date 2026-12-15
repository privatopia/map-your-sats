import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { removeCounterparty, saveCounterparty } from '../Counterparties/counterparties';
import { validateWorkspace, type Workspace } from '../workspace';
import {
  clearLightningExplanations,
  explainLightningEntries,
  explainLightningEntry,
} from './explanations';
import { importLightningEntries, removeLightningLedger } from './ledger';
import type { LightningEntry } from './lightningRecords';
import {
  guardAt,
  isSmallLightningEntry,
  setSmallPaymentThreshold,
  smallPaymentRule,
  smallReceiptGuard,
  summarizeSmallPayments,
} from './smallPayments';

const ACCOUNT = '30000000-0000-4000-8000-000000000001';
const OTHER = '30000000-0000-4000-8000-000000000002';
const FRIEND = '30000000-0000-4000-8000-000000000003';
const T0 = Date.parse('2026-01-01T00:00:00Z') / 1000;
/** EUR 50,000 per BTC through January: EUR 100 is 200,000 sats. */
const SERIES = {
  points: [
    [T0, 5_000_000],
    [T0 + 31 * 86_400, 5_000_000],
  ] as [number, number][],
};
const RULE = { thresholdEur: 100, series: SERIES };

const entry = (
  id: string,
  msat: number,
  time = '2026-01-10T12:00:00Z',
  extra: Partial<LightningEntry> = {},
): LightningEntry => ({
  id,
  time,
  msat,
  feeMsat: 0,
  kind: msat < 0 ? 'payment' : 'receipt',
  ...extra,
});

function base(): Workspace {
  let workspace = createWorkspace('Small payments', 'mainnet');
  workspace = saveCounterparty(workspace, { id: ACCOUNT, name: 'Phoenix' });
  workspace = saveCounterparty(workspace, { id: OTHER, name: 'Blink' });
  return saveCounterparty(workspace, { id: FRIEND, name: 'Friend' });
}

describe('small Lightning entries', () => {
  it('is small strictly under the threshold at the price of its time', () => {
    expect(isSmallLightningEntry(entry('a', 199_999_000), RULE)).toBe(true);
    expect(isSmallLightningEntry(entry('b', 200_000_000), RULE)).toBe(false);
    expect(isSmallLightningEntry(entry('c', -199_999_000), RULE)).toBe(true);
  });

  it('never makes an entry small without a price, when off, or for other kinds', () => {
    expect(isSmallLightningEntry(entry('a', 1_000, '2027-06-01T00:00:00Z'), RULE)).toBe(false);
    expect(isSmallLightningEntry(entry('a', 1_000), { thresholdEur: 0, series: SERIES })).toBe(
      false,
    );
    expect(isSmallLightningEntry(entry('a', 1_000), { thresholdEur: 100 })).toBe(false);
    expect(
      isSmallLightningEntry(entry('a', 1_000, undefined, { kind: 'channel-open' }), RULE),
    ).toBe(false);
  });

  it('reads the threshold and EUR series from the workspace', () => {
    const workspace = base();
    expect(smallPaymentRule(workspace)).toEqual({ thresholdEur: 0 });
    const chosen = setSmallPaymentThreshold(workspace, 10);
    expect(smallPaymentRule(chosen)).toEqual({ thresholdEur: 10 });
    expect(() => setSmallPaymentThreshold(workspace, 5 as never)).toThrow();
  });

  it('trips the guard above 5 % of what entered, and back below it', () => {
    const entries = [
      entry('big', 1_000_000_000, '2026-01-02T00:00:00Z'),
      entry('s1', 30_000_000, '2026-01-03T00:00:00Z'),
      entry('s2', 30_000_000, '2026-01-04T00:00:00Z'),
      entry('big2', 2_000_000_000, '2026-01-05T00:00:00Z'),
    ];
    const ignored = (item: LightningEntry) => item.id.startsWith('s');
    const guard = smallReceiptGuard(entries, ignored)!;
    const at = (iso: string) => guardAt(guard, Date.parse(iso));
    expect(at('2026-01-03T00:00:00Z')).toBe(false); // 3 % of 1.03 BTC
    expect(at('2026-01-04T00:00:00Z')).toBe(true); // 6 % of 1.06 BTC
    expect(at('2026-01-06T00:00:00Z')).toBe(false); // 2 % of 3.06 BTC
    expect(guardAt(guard, undefined)).toBe(false);
    expect(summarizeSmallPayments({ counterpartyId: ACCOUNT, entries }, ignored)).toMatchObject({
      count: 2,
      receipts: 2,
      inSats: 60_000,
      enteredSats: 3_060_000,
      guard: false,
    });
  });
});

describe('the default threshold (decision T3)', () => {
  it('writes EUR 100 with a workspace first ledger only', () => {
    const first = importLightningEntries(base(), ACCOUNT, [entry('a', 1_000)]).workspace;
    expect(first.lightning!.settings).toEqual({ ignoreBelowEur: 100 });
    validateWorkspace(first);
    const off = setSmallPaymentThreshold(first, 0);
    const second = importLightningEntries(off, OTHER, [entry('b', 1_000)]).workspace;
    expect(second.lightning!.settings).toEqual({ ignoreBelowEur: 0 });
  });

  it('leaves a workspace that already had a ledger off', () => {
    const existing: Workspace = {
      ...base(),
      lightning: { ledgers: [{ counterpartyId: ACCOUNT, entries: [entry('a', 1_000)] }] },
    };
    const next = importLightningEntries(existing, OTHER, [entry('b', 1_000)]).workspace;
    expect(next.lightning!.settings).toBeUndefined();
  });

  it('keeps the setting, answers and transfers when the last ledger goes', () => {
    let workspace = importLightningEntries(base(), ACCOUNT, [entry('a', 1_000)]).workspace;
    workspace = explainLightningEntry(
      workspace,
      { counterpartyId: ACCOUNT, entryId: 'a' },
      {
        senderId: FRIEND,
      },
    );
    const removed = removeLightningLedger(workspace, ACCOUNT);
    expect(removed.lightning).toEqual({
      ledgers: [],
      settings: { ignoreBelowEur: 100 },
      explanations: [{ counterpartyId: ACCOUNT, entryId: 'a', senderId: FRIEND }],
    });
    validateWorkspace(removed);
    const gone = removeCounterparty(workspace, ACCOUNT);
    // Only the default threshold the import wrote is left: the record goes.
    expect(gone.lightning).toBeUndefined();
    validateWorkspace(gone);
    // A threshold the user chose stays.
    const chosen = removeCounterparty(setSmallPaymentThreshold(workspace, 10), ACCOUNT);
    expect(chosen.lightning).toEqual({ ledgers: [], settings: { ignoreBelowEur: 10 } });
    validateWorkspace(chosen);
  });

  it('keeps a version 10 workspace off when its last ledger goes and comes back', () => {
    const legacy: Workspace = {
      ...base(),
      lightning: { ledgers: [{ counterpartyId: ACCOUNT, entries: [entry('a', 1_000)] }] },
    };
    const removed = removeLightningLedger(legacy, ACCOUNT);
    expect(removed.lightning).toEqual({ ledgers: [], settings: { ignoreBelowEur: 0 } });
    validateWorkspace(removed);
    const again = importLightningEntries(removed, ACCOUNT, [entry('a', 1_000)]).workspace;
    expect(again.lightning!.settings).toEqual({ ignoreBelowEur: 0 });
    expect(smallPaymentRule(again)).toEqual({ thresholdEur: 0 });
    // The same when the account itself goes.
    const forgotten = removeCounterparty(legacy, ACCOUNT);
    expect(forgotten.lightning).toEqual({ ledgers: [], settings: { ignoreBelowEur: 0 } });
    const other = importLightningEntries(forgotten, OTHER, [entry('b', 1_000)]).workspace;
    expect(other.lightning!.settings).toEqual({ ignoreBelowEur: 0 });
  });
});

describe('answers for Lightning entries', () => {
  const ledgerWorkspace = () =>
    importLightningEntries(base(), ACCOUNT, [entry('in', 5_000_000), entry('out', -5_000_000)])
      .workspace;

  it('names a sender for a receipt and a recipient for a payment', () => {
    let workspace = explainLightningEntries(
      ledgerWorkspace(),
      [{ counterpartyId: ACCOUNT, entryId: 'in' }],
      { senderId: FRIEND },
    );
    workspace = explainLightningEntry(
      workspace,
      { counterpartyId: ACCOUNT, entryId: 'out' },
      {
        recipientId: FRIEND,
        sentToSomeoneElse: true,
      },
    );
    expect(workspace.lightning!.explanations).toEqual([
      { counterpartyId: ACCOUNT, entryId: 'in', senderId: FRIEND },
      { counterpartyId: ACCOUNT, entryId: 'out', recipientId: FRIEND, sentToSomeoneElse: true },
    ]);
    const cleared = clearLightningExplanations(workspace, [
      { counterpartyId: ACCOUNT, entryId: 'in' },
    ]);
    expect(cleared.lightning!.explanations).toHaveLength(1);
  });

  it('refuses an answer that does not fit the entry', () => {
    const workspace = ledgerWorkspace();
    expect(() =>
      explainLightningEntry(
        workspace,
        { counterpartyId: ACCOUNT, entryId: 'out' },
        {
          senderId: FRIEND,
        },
      ),
    ).toThrow('Only a receipt has a sender.');
    expect(() =>
      explainLightningEntry(
        workspace,
        { counterpartyId: ACCOUNT, entryId: 'missing' },
        {
          senderId: FRIEND,
        },
      ),
    ).toThrow('no longer in its ledger');
    expect(() =>
      explainLightningEntry(
        workspace,
        { counterpartyId: ACCOUNT, entryId: 'in' },
        {
          senderId: '30000000-0000-4000-8000-0000000000ff',
        },
      ),
    ).toThrow('no longer part of this workspace');
  });
});
