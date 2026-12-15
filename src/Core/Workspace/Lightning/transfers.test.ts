import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { removeCounterparty, saveCounterparty } from '../Counterparties/counterparties';
import { tradeFromDraft } from '../Trades/addTradeDrafts';
import { strikeImporter } from '../Trades/import/strike';
import type { Trade } from '../Trades/tradeRecords';
import type { Workspace } from '../workspace';
import { lightningPaymentHints, removeLightningLedger } from './ledger';
import {
  validateLightningRecords,
  type LightningEntry,
  type LightningRecords,
  type LightningTransfer,
} from './lightningRecords';
import {
  AMOUNT_TIME_WINDOW_MS,
  confirmLightningTransfer,
  forgetLightningTransfer,
  lightningTransferState,
  rejectLightningTransfer,
  tradePaymentHash,
  withoutLightningLedger,
  type LightningTransferMatch,
} from './transfers';

const uuid = (n: number) => `40000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const hash = (n: number) => n.toString(16).padStart(64, '0');
const A = uuid(1);
const B = uuid(2);
const C = uuid(3);
const STRIKE = uuid(4);
const STRIKE_ACCOUNT = uuid(5);
const ids = (() => {
  let next = 100;
  return () => uuid(next++);
})();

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

const trade = (id: string, extra: Partial<Trade>): Trade => ({
  id,
  source: 'strike',
  accountId: STRIKE_ACCOUNT,
  ...extra,
});

function workspaceWith(
  ledgers: Record<string, LightningEntry[]>,
  trades: Trade[] = [],
  rest: Partial<LightningRecords> = {},
): Workspace {
  let workspace = createWorkspace('Transfers', 'mainnet');
  for (const [id, name] of [
    [A, 'Phoenix'],
    [B, 'Zeus'],
    [C, 'Wallet of Satoshi'],
    [STRIKE, 'Strike'],
  ])
    workspace = saveCounterparty(workspace, { id, name });
  return {
    ...workspace,
    lightning: {
      ledgers: Object.entries(ledgers).map(([counterpartyId, entries]) => ({
        counterpartyId,
        entries,
      })),
      ...rest,
    },
    trades: {
      entries: trades,
      venueAccounts: [{ id: STRIKE_ACCOUNT, counterpartyId: STRIKE }],
    },
  };
}

const pairs = (matches: LightningTransferMatch[]) =>
  matches.map(({ from, to, basis }) => [
    'tradeId' in from.side ? from.side.tradeId : from.side.entryId,
    'tradeId' in to.side ? to.side.tradeId : to.side.entryId,
    basis,
  ]);

/** The saved records still pass the workspace rules. */
const valid = (workspace: Workspace) =>
  validateLightningRecords(workspace.lightning!, new Set([A, B, C, STRIKE]));

describe('Lightning transfer ladder', () => {
  it('links one payment and one receipt with the same hash on two accounts at once', () => {
    const workspace = workspaceWith({
      [A]: [entry('a1', '2026-05-03T10:00:00Z', -21_000_000, { paymentHash: hash(1) })],
      [B]: [entry('b1', '2026-05-03T10:00:02Z', 21_000_000, { paymentHash: hash(1) })],
    });
    const state = lightningTransferState(workspace);
    expect(pairs(state.confirmed)).toEqual([['a1', 'b1', 'payment-hash']]);
    expect(state.confirmed[0]).toMatchObject({
      from: { counterpartyId: A, sats: 21_000, paymentHash: hash(1) },
      to: { counterpartyId: B, sats: 21_000 },
    });
    expect(state.confirmed[0].transferId).toBeUndefined();
    expect(state.likely).toEqual([]);
    expect(state.ambiguous).toEqual([]);
  });

  it('lists a hash on several receipts as ambiguous and links none of them', () => {
    const workspace = workspaceWith({
      [A]: [entry('a1', '2026-05-03T10:00:00Z', -1_000_000, { paymentHash: hash(2) })],
      [B]: [entry('b1', '2026-05-03T10:00:01Z', 1_000_000, { paymentHash: hash(2) })],
      [C]: [entry('c1', '2026-05-03T10:00:01Z', 1_000_000, { paymentHash: hash(2) })],
    });
    const state = lightningTransferState(workspace);
    expect(state.confirmed).toEqual([]);
    expect(pairs(state.ambiguous)).toEqual([
      ['a1', 'b1', 'payment-hash'],
      ['a1', 'c1', 'payment-hash'],
    ]);
    // Picking one by hand settles it; the other receipt is no longer a fit.
    const picked = confirmLightningTransfer(
      workspace,
      { counterpartyId: A, entryId: 'a1' },
      { counterpartyId: C, entryId: 'c1' },
      'manual',
      ids,
    );
    valid(picked);
    const after = lightningTransferState(picked);
    expect(pairs(after.confirmed)).toEqual([['a1', 'c1', 'manual']]);
    expect(after.ambiguous).toEqual([]);
  });

  it('keeps a rejected hash match rejected, and forgetting the rejection restores it', () => {
    const workspace = workspaceWith({
      [A]: [entry('a1', '2026-05-03T10:00:00Z', -1_000_000, { paymentHash: hash(3) })],
      [B]: [entry('b1', '2026-05-03T10:00:01Z', 1_000_000, { paymentHash: hash(3) })],
    });
    const rejected = rejectLightningTransfer(
      workspace,
      { counterpartyId: A, entryId: 'a1' },
      { counterpartyId: B, entryId: 'b1' },
      'payment-hash',
      ids,
    );
    valid(rejected);
    const [saved] = rejected.lightning!.transfers!;
    expect(saved).toMatchObject({ basis: 'payment-hash', status: 'rejected' });
    const state = lightningTransferState(rejected);
    expect(state.confirmed).toEqual([]);
    expect(pairs(state.rejected)).toEqual([['a1', 'b1', 'payment-hash']]);
    // The payment counts as one to someone else again in the hint.
    expect(lightningPaymentHints(rejected)[0]).toMatchObject({ counterpartyId: A, payments: 1 });
    expect(lightningPaymentHints(workspace)).toEqual([]);
    const restored = forgetLightningTransfer(rejected, saved.id);
    expect(restored.lightning).not.toHaveProperty('transfers');
    expect(pairs(lightningTransferState(restored).confirmed)).toEqual([
      ['a1', 'b1', 'payment-hash'],
    ]);
  });

  it('suggests an amount-and-time match only when it is unique in both directions', () => {
    const workspace = workspaceWith({
      // No hash: a Wallet of Satoshi style export.
      [C]: [
        entry('c1', '2026-05-03T10:00:00Z', -21_000_000, { feeMsat: 3_000 }),
        entry('c2', '2026-05-04T10:00:00Z', -5_000_000),
      ],
      [A]: [
        // Same principal to the sat (the fee is not part of it), 9 minutes later.
        entry('a1', '2026-05-03T10:09:00Z', 21_000_400, { paymentHash: hash(4) }),
        // Two receipts fit c2: listed, never linked.
        entry('a2', '2026-05-04T10:01:00Z', 5_000_000),
      ],
      [B]: [
        entry('b2', '2026-05-04T09:58:00Z', 5_000_000),
        // Outside the window.
        entry('b3', '2026-05-03T10:10:01Z', 21_000_000),
      ],
    });
    const state = lightningTransferState(workspace);
    expect(state.confirmed).toEqual([]);
    expect(pairs(state.likely)).toEqual([['c1', 'a1', 'amount-time']]);
    // Ordered by the paying side's time, then the receiving side's.
    expect(pairs(state.ambiguous)).toEqual([
      ['c2', 'b2', 'amount-time'],
      ['c2', 'a2', 'amount-time'],
    ]);
    // One click confirms it; then it is in force.
    const confirmed = confirmLightningTransfer(
      workspace,
      state.likely[0].from.side,
      state.likely[0].to.side,
      'amount-time',
      ids,
    );
    valid(confirmed);
    const after = lightningTransferState(confirmed);
    expect(pairs(after.confirmed)).toEqual([['c1', 'a1', 'amount-time']]);
    expect(after.confirmed[0].transferId).toBe(confirmed.lightning!.transfers![0].id);
    expect(after.likely).toEqual([]);
  });

  it('uses the window edge inclusively and never matches two hashed sides by amount', () => {
    const at = Date.parse('2026-05-03T10:00:00Z');
    const later = new Date(at + AMOUNT_TIME_WINDOW_MS).toISOString();
    const workspace = workspaceWith({
      [A]: [
        entry('a1', '2026-05-03T10:00:00Z', -2_000_000),
        entry('a2', '2026-05-05T10:00:00Z', -3_000_000, { paymentHash: hash(5) }),
      ],
      [B]: [
        entry('b1', later, 2_000_000),
        // A different hash proves a different payment.
        entry('b2', '2026-05-05T10:00:01Z', 3_000_000, { paymentHash: hash(6) }),
      ],
    });
    expect(pairs(lightningTransferState(workspace).likely)).toEqual([['a1', 'b1', 'amount-time']]);
  });

  it('makes a rejected amount-and-time pair leave the list for good', () => {
    const workspace = workspaceWith({
      [A]: [entry('a1', '2026-05-03T10:00:00Z', -2_000_000)],
      [B]: [entry('b1', '2026-05-03T10:01:00Z', 2_000_000)],
    });
    const rejected = rejectLightningTransfer(
      workspace,
      { counterpartyId: A, entryId: 'a1' },
      { counterpartyId: B, entryId: 'b1' },
      'amount-time',
      ids,
    );
    valid(rejected);
    const state = lightningTransferState(rejected);
    expect(state.likely).toEqual([]);
    expect(pairs(state.rejected)).toEqual([['a1', 'b1', 'amount-time']]);
  });

  it('leaves out of amount-and-time guesses what the user already answered', () => {
    const workspace = workspaceWith(
      {
        [A]: [entry('a1', '2026-05-03T10:00:00Z', -2_000_000)],
        [B]: [entry('b1', '2026-05-03T10:01:00Z', 2_000_000)],
      },
      [],
      { explanations: [{ counterpartyId: B, entryId: 'b1', senderId: C }] },
    );
    expect(lightningTransferState(workspace).likely).toEqual([]);
  });

  it('confirms a manual pair, refuses a side already in force and a wrong direction', () => {
    const workspace = workspaceWith({
      [A]: [
        entry('a1', '2026-05-03T10:00:00Z', -1_000_000, { paymentHash: hash(7) }),
        entry('a2', '2026-06-01T10:00:00Z', -9_000_000),
      ],
      [B]: [
        entry('b1', '2026-05-03T10:00:01Z', 1_000_000, { paymentHash: hash(7) }),
        entry('b2', '2026-06-03T10:00:00Z', 8_990_000),
      ],
    });
    const a1 = { counterpartyId: A, entryId: 'a1' };
    const a2 = { counterpartyId: A, entryId: 'a2' };
    const b1 = { counterpartyId: B, entryId: 'b1' };
    const b2 = { counterpartyId: B, entryId: 'b2' };
    expect(() => confirmLightningTransfer(workspace, a2, b1, 'manual', ids)).toThrow(
      'already belongs',
    );
    expect(() => confirmLightningTransfer(workspace, b2, a2, 'manual', ids)).toThrow(
      'from a payment',
    );
    expect(() => confirmLightningTransfer(workspace, a2, a1, 'manual', ids)).toThrow(
      'from a payment',
    );
    const manual = confirmLightningTransfer(workspace, a2, b2, 'manual', ids);
    valid(manual);
    expect(pairs(lightningTransferState(manual).confirmed)).toEqual([
      ['a1', 'b1', 'payment-hash'],
      ['a2', 'b2', 'manual'],
    ]);
    // Confirmed and then rejected: one decision per pair.
    const undone = rejectLightningTransfer(manual, a2, b2, 'manual', ids);
    valid(undone);
    expect(undone.lightning!.transfers).toHaveLength(1);
    expect(undone.lightning!.transfers![0]).toMatchObject({ status: 'rejected' });
  });

  it('chains A to B to C and allows a cycle back to A', () => {
    const workspace = workspaceWith({
      [A]: [
        entry('a1', '2026-05-01T10:00:00Z', -5_000_000, { paymentHash: hash(8) }),
        entry('a2', '2026-05-03T10:00:01Z', 1_000_000, { paymentHash: hash(10) }),
      ],
      [B]: [
        entry('b1', '2026-05-01T10:00:01Z', 5_000_000, { paymentHash: hash(8) }),
        entry('b2', '2026-05-02T10:00:00Z', -4_000_000, { paymentHash: hash(9) }),
      ],
      [C]: [
        entry('c1', '2026-05-02T10:00:01Z', 4_000_000, { paymentHash: hash(9) }),
        entry('c2', '2026-05-03T10:00:00Z', -1_000_000, { paymentHash: hash(10) }),
      ],
    });
    expect(pairs(lightningTransferState(workspace).confirmed)).toEqual([
      ['a1', 'b1', 'payment-hash'],
      ['b2', 'c1', 'payment-hash'],
      ['c2', 'a2', 'payment-hash'],
    ]);
  });
});

describe('Exchange Lightning trades in the ladder', () => {
  it('links a Strike Lightning withdrawal to a ledger receipt by its payment hash', () => {
    const workspace = workspaceWith(
      { [A]: [entry('a1', '2026-05-03T10:00:05Z', 99_000_000, { paymentHash: hash(11) })] },
      [
        trade(uuid(50), {
          kind: 'withdrawal',
          occurredAt: '2026-05-03T10:00:00Z',
          sats: 99_000,
          paymentHash: hash(11),
        }),
        // Linked on chain: never a Lightning side.
        trade(uuid(51), {
          kind: 'withdrawal',
          occurredAt: '2026-05-03T10:00:00Z',
          sats: 99_000,
          paymentHash: hash(11),
          txid: hash(99),
        }),
      ],
    );
    const [transfer] = lightningTransferState(workspace).confirmed;
    expect(pairs([transfer])).toEqual([[uuid(50), 'a1', 'payment-hash']]);
    // The venue account's counterparty is the pool the sats leave.
    expect(transfer.from.counterpartyId).toBe(STRIKE);
    expect(transfer.to.counterpartyId).toBe(A);
  });

  it('carries the payment hash of a Strike row from the file to the trade', () => {
    const [draft] = strikeImporter.parse(
      [
        'Reference,Date & Time (UTC),Transaction Type,Amount EUR,Fee EUR,Amount BTC,Fee BTC,BTC Price,Destination,Description,Transaction Hash,Note',
        `out,Mar 09 2026 10:37:13,Send,,,-0.001,0.00001,,someone@example.com,,${hash(15).toUpperCase()},`,
      ].join('\n'),
    ).drafts;
    const saved = tradeFromDraft(draft, { accountId: STRIKE_ACCOUNT }, uuid(55));
    expect(saved).toMatchObject({ kind: 'withdrawal', sats: 99_000, paymentHash: hash(15) });
    expect(saved).not.toHaveProperty('reportedTxid');
  });

  it('reads the hash of a Strike trade imported before the field from its note', () => {
    const old = trade(uuid(52), {
      kind: 'withdrawal',
      occurredAt: '2026-05-03T10:00:00Z',
      sats: 1_000,
      note: `Lightning payment hash ${hash(12)}`,
    });
    expect(tradePaymentHash(old)).toBe(hash(12));
    expect(tradePaymentHash({ ...old, source: 'kraken-ledger' })).toBeUndefined();
    const workspace = workspaceWith(
      { [B]: [entry('b1', '2026-05-03T10:00:01Z', 1_000_000, { paymentHash: hash(12) })] },
      [old],
    );
    expect(pairs(lightningTransferState(workspace).confirmed)).toEqual([
      [uuid(52), 'b1', 'payment-hash'],
    ]);
  });

  it('never pairs two exchange trades, with or without an unrelated ledger', () => {
    const exchangeOnly = [
      trade(uuid(56), {
        kind: 'withdrawal',
        occurredAt: '2026-05-03T10:00:00Z',
        sats: 70_000,
        paymentHash: hash(16),
      }),
      trade(uuid(57), {
        kind: 'deposit',
        occurredAt: '2026-05-03T10:00:03Z',
        sats: 70_000,
        paymentHash: hash(16),
      }),
    ];
    for (const workspace of [
      workspaceWith({}, exchangeOnly),
      workspaceWith(
        { [A]: [entry('a1', '2026-01-01T10:00:00Z', 5_000_000, { paymentHash: hash(17) })] },
        exchangeOnly,
      ),
    ]) {
      const state = lightningTransferState(workspace);
      expect(state.confirmed).toEqual([]);
      expect(state.likely).toEqual([]);
      expect(state.ambiguous).toEqual([]);
      expect(() =>
        confirmLightningTransfer(workspace, { tradeId: uuid(56) }, { tradeId: uuid(57) }, 'manual'),
      ).toThrow();
    }
  });

  it('matches a hashed exchange deposit with an unhashed ledger payment by amount and time', () => {
    const workspace = workspaceWith({ [C]: [entry('c1', '2026-05-03T10:00:00Z', -50_000_000)] }, [
      trade(uuid(53), {
        kind: 'deposit',
        occurredAt: '2026-05-03T10:02:00Z',
        sats: 50_000,
        paymentHash: hash(13),
      }),
      // A date without a clock is never matched by time.
      trade(uuid(54), {
        kind: 'deposit',
        occurredAt: '2026-05-03',
        sats: 50_000,
        paymentHash: hash(14),
      }),
    ]);
    const state = lightningTransferState(workspace);
    expect(pairs(state.likely)).toEqual([['c1', uuid(53), 'amount-time']]);
    const confirmed = confirmLightningTransfer(
      workspace,
      state.likely[0].from.side,
      state.likely[0].to.side,
      'amount-time',
      ids,
    );
    valid(confirmed);
    expect(confirmed.lightning!.transfers![0]).toMatchObject({
      from: { counterpartyId: C, entryId: 'c1' },
      to: { tradeId: uuid(53) },
      basis: 'amount-time',
      status: 'confirmed',
    });
  });
});

describe('Lightning records when a ledger or account goes', () => {
  const transfer = (from: string, to: string, status: LightningTransfer['status']) => ({
    id: ids(),
    from: { counterpartyId: A, entryId: from },
    to: { counterpartyId: B, entryId: to },
    basis: 'manual' as const,
    status,
  });

  it('keeps settings, answers and decisions when the last ledger is removed', () => {
    const workspace = workspaceWith(
      { [A]: [entry('a1', '2026-05-03T10:00:00Z', -1_000_000)] },
      [],
      {
        settings: { ignoreBelowEur: 10 },
        explanations: [{ counterpartyId: A, entryId: 'a1', sentToSomeoneElse: true }],
        transfers: [transfer('a1', 'b1', 'rejected')],
      },
    );
    const removed = removeLightningLedger(workspace, A);
    expect(removed.lightning).toEqual({
      ledgers: [],
      settings: { ignoreBelowEur: 10 },
      explanations: workspace.lightning!.explanations,
      transfers: workspace.lightning!.transfers,
    });
    valid(removed);
    // A ledger from before the threshold existed: off stays written down.
    const bare = workspaceWith({ [A]: [entry('a1', '2026-05-03T10:00:00Z', -1_000_000)] });
    expect(removeLightningLedger(bare, A).lightning).toEqual({
      ledgers: [],
      settings: { ignoreBelowEur: 0 },
    });
  });

  it('drops the answers and decisions about a removed account, and keeps the rest', () => {
    const keep = transfer('a9', 'b9', 'confirmed');
    const records: LightningRecords = {
      ledgers: [{ counterpartyId: A, entries: [] }],
      settings: { ignoreBelowEur: 0 },
      explanations: [
        { counterpartyId: A, entryId: 'a1', sentToSomeoneElse: true },
        { counterpartyId: C, entryId: 'c1', senderId: A },
      ],
      transfers: [
        keep,
        {
          id: ids(),
          from: { counterpartyId: C, entryId: 'c2' },
          to: { tradeId: uuid(60) },
          basis: 'manual',
          status: 'rejected',
        },
      ],
    };
    const next = withoutLightningLedger(records, C, true);
    expect(next).toEqual({
      ledgers: records.ledgers,
      settings: { ignoreBelowEur: 0 },
      explanations: [records.explanations![0]],
      transfers: [keep],
    });
    const workspace = workspaceWith({}, [], {
      transfers: [keep],
      explanations: [{ counterpartyId: B, entryId: 'b1', senderId: C }],
    });
    // Removing account B forgets the decision about b9 and the answer about b1.
    expect(removeCounterparty(workspace, B)).not.toHaveProperty('lightning');
    // Removing C, which only the answer about b1 names, forgets that answer: b1 asks again.
    expect(removeCounterparty(workspace, C).lightning).toEqual({ ledgers: [], transfers: [keep] });
  });
});
