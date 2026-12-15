import { describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { WorkspaceStore } from '../Session/WorkspaceStore';
import type { Workspace } from '../workspace';
import type { Trade } from '../Trades/tradeRecords';
import type { LightningEntry } from '../Lightning/lightningRecords';
import { emptyAnnotation } from './emptyAnnotation';
import {
  applyImportedNotes,
  collectImportedDescriptions,
  importedDescriptionText,
  planImportedNotes,
} from './importedNotes';
import {
  defaultLabelExportOptions,
  defaultLabelImportOptions,
  inspectLabels,
  planLabelExport,
  planLabelImport,
} from './labels';

// Synthetic references only.
const txA = 'a'.repeat(64),
  txB = 'b'.repeat(64),
  txC = 'c'.repeat(64),
  hash = 'd'.repeat(64);
const accountId = '00000000-0000-4000-8000-000000000001';

function fixture(trades: Partial<Trade>[], entries: Partial<LightningEntry>[] = []): Workspace {
  const workspace = createWorkspace('Imported notes fixture', 'mainnet');
  return {
    ...workspace,
    trades: {
      entries: trades.map((trade, index) => ({ id: `trade-${index}`, ...trade })),
    },
    lightning: entries.length
      ? {
          ledgers: [
            {
              counterpartyId: accountId,
              entries: entries.map((entry, index) => ({
                id: `entry-${index}`,
                time: '2026-01-02T03:04:05Z',
                msat: -1000,
                feeMsat: 0,
                kind: 'channel-open',
                ...entry,
              })),
            },
          ],
        }
      : undefined,
  };
}

const entity = (workspace: Workspace, txid: string) =>
  workspace.annotations.entities[`tx:${txid}`] ?? emptyAnnotation;

describe('imported description filter', () => {
  it.each([
    [`Lightning payment hash ${hash}`, undefined],
    [`Coffee with Bob · Lightning payment hash ${hash}`, 'Coffee with Bob'],
    ['Interest', undefined],
    ['Fee 1.20 CHF', undefined],
    ['Settlement amounts include the Bitcoin.de fee.', undefined],
    ['Rent share · 12.34 EUR', 'Rent share'],
    ['EUR 12,34', undefined],
    ['2100 sats', undefined],
    ['channel_open', undefined],
    ['lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfq', undefined],
    ['Order #12345', 'Order #12345'],
    ['12345-678', undefined],
    ['2 pizzas for Alice', '2 pizzas for Alice'],
    ['Bought 0.002 BTC for €121.99 EUR', undefined],
    ['Sent 0.0015 BTC to bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', undefined],
    ['Sent to Heidi', 'Sent to Heidi'],
    ['Paid 30 for rent', 'Paid 30 for rent'],
    ['Received 3 gifts from Ann', 'Received 3 gifts from Ann'],
    ['Paid 120 EUR rent', 'Paid 120 EUR rent'],
    ['Received 2100 sats', undefined],
    ['Gift from Carol\nLightning', 'Gift from Carol'],
    ['Savings · savings', 'Savings'],
    ['  ', undefined],
  ])('reads %j as %j', (raw, expected) => {
    expect(importedDescriptionText(raw)).toBe(expected);
  });

  it('collects trades and ledger entries that name a transaction, without technical text', () => {
    const workspace = fixture(
      [
        { txid: txA, note: 'Bought from Dave' },
        { txid: txB, note: 'Interest' },
        { note: 'No transaction' },
      ],
      [
        { txid: txC, note: 'Channel to the shop' },
        { txid: txC, note: 'channel_open' },
        { note: 'Lightning only' },
      ],
    );
    expect(collectImportedDescriptions(workspace)).toEqual([
      { txid: txA, text: 'Bought from Dave', origin: 'trade', sourceId: 'trade-0' },
      {
        txid: txC,
        text: 'Channel to the shop',
        origin: 'lightning',
        sourceId: `${accountId}:entry-0`,
      },
    ]);
  });
});

describe('reviewed take-over of imported descriptions', () => {
  it('fills an empty label and leaves note, icon and bookmark alone', () => {
    const workspace = fixture([{ txid: txA, note: 'Bought from Dave' }]);
    workspace.annotations.entities[`tx:${txA}`] = {
      ...emptyAnnotation,
      note: 'My own note',
      icon: 'star',
      bookmarked: true,
    };
    const plan = planImportedNotes(workspace);
    expect(plan.transactionCount).toBe(1);
    // The label now carries the text, so the note is left as it is.
    expect(plan.changes).toEqual([
      {
        id: `tx:${txA}`,
        target: 'label',
        before: '',
        after: 'Bought from Dave',
        original: 'Bought from Dave',
      },
    ]);
    const next = applyImportedNotes(workspace, plan);
    expect(entity(next, txA)).toEqual({
      label: 'Bought from Dave',
      note: 'My own note',
      icon: 'star',
      bookmarked: true,
    });
    expect(entity(workspace, txA).label).toBe('');
    // Taking over again changes nothing.
    expect(planImportedNotes(next).changes).toEqual([]);
  });

  it('never changes a user label; the text goes to the note once', () => {
    const workspace = fixture([{ txid: txA, note: 'Bought from Dave' }]);
    workspace.annotations.entities[`tx:${txA}`] = { ...emptyAnnotation, label: 'My label' };
    const plan = planImportedNotes(workspace);
    expect(plan.changes.map((change) => change.target)).toEqual(['note']);
    const next = applyImportedNotes(workspace, plan);
    expect(entity(next, txA)).toMatchObject({ label: 'My label', note: 'Bought from Dave' });
    expect(planImportedNotes(next).changes).toEqual([]);
  });

  it('does not duplicate text the label or the note already holds', () => {
    const workspace = fixture([
      { txid: txA, note: 'Bought from Dave' },
      { txid: txB, note: 'Lunch  with Erin' },
    ]);
    workspace.annotations.entities[`tx:${txA}`] = {
      ...emptyAnnotation,
      label: 'bought from dave',
    };
    workspace.annotations.entities[`tx:${txB}`] = {
      ...emptyAnnotation,
      label: 'Food',
      note: 'Paid back. lunch with erin, Friday',
    };
    expect(planImportedNotes(workspace).changes).toEqual([]);
  });

  it('joins distinct descriptions of one transaction from several imports', () => {
    const workspace = fixture(
      [
        { txid: txC, note: 'Channel to the shop' },
        { txid: txC, note: 'Channel to the shop' },
      ],
      [{ txid: txC, note: 'Opened for the shop · 5.00 EUR' }],
    );
    const plan = planImportedNotes(workspace);
    expect(plan.sources[`tx:${txC}`]).toEqual(['trade', 'lightning']);
    expect(entity(applyImportedNotes(workspace, plan), txC).label).toBe(
      'Channel to the shop · Opened for the shop',
    );
  });

  it('clamps a long label without splitting a surrogate pair and keeps the full text in the note', () => {
    const text = 'a'.repeat(254) + '😀 and more';
    const workspace = fixture([{ txid: txA, note: text }]);
    const next = applyImportedNotes(workspace, planImportedNotes(workspace));
    expect(entity(next, txA).label).toBe('a'.repeat(254));
    expect(entity(next, txA).note).toBe(text);
  });

  it('skips the note when it is full, without touching the user label', () => {
    const workspace = fixture([{ txid: txA, note: 'Bought from Dave' }]);
    workspace.annotations.entities[`tx:${txA}`] = {
      ...emptyAnnotation,
      label: 'Mine',
      note: 'x'.repeat(10_000),
    };
    const plan = planImportedNotes(workspace);
    expect(plan.changes).toEqual([]);
    expect(plan.issues).toEqual([{ id: `tx:${txA}`, reason: 'note-full' }]);
  });

  it('accepts descriptions of other records, such as confirmed outside-payment matches', () => {
    const workspace = fixture([]);
    const plan = planImportedNotes(workspace, [
      { txid: txB.toUpperCase(), text: 'From Frank', origin: 'outside-payment', sourceId: 'p1' },
    ]);
    expect(plan.sources).toEqual({ [`tx:${txB}`]: ['outside-payment'] });
    expect(entity(applyImportedNotes(workspace, plan), txB).label).toBe('From Frank');
  });

  it('refuses a plan made before the workspace changed', () => {
    const workspace = fixture([{ txid: txA, note: 'Bought from Dave' }]);
    const plan = planImportedNotes(workspace);
    const edited: Workspace = {
      ...workspace,
      annotations: {
        ...workspace.annotations,
        entities: { [`tx:${txA}`]: { ...emptyAnnotation, label: 'Typed meanwhile' } },
      },
    };
    expect(() => applyImportedNotes(edited, plan)).toThrow('Workspace changed');
    const moreTrades: Workspace = { ...workspace, trades: { entries: [] } };
    expect(() => applyImportedNotes(moreTrades, plan)).toThrow('Workspace changed');
  });

  it('is one session edit that Undo reverts', async () => {
    const persistence = {
      initialError: '',
      list: () => [],
      assertCurrent: () => {},
      save: vi.fn(async () => []),
      load: vi.fn(),
      remove: vi.fn(),
      readFile: vi.fn(),
      exportFile: vi.fn(),
    };
    const workspace = fixture([
      { txid: txA, note: 'Bought from Dave' },
      { txid: txB, note: 'Sold to Grace' },
    ]);
    const store = new WorkspaceStore(persistence);
    store.open(workspace, 'public test password');
    const session = store.getUnlocked(workspace.id)!;
    const plan = planImportedNotes(session.data);
    session.edit((current) => applyImportedNotes(current, plan));
    const applied = store.getUnlocked(workspace.id)!;
    expect(applied.undoRevision).toBe(1);
    expect(entity(applied.data, txA).label).toBe('Bought from Dave');
    expect(entity(applied.data, txB).label).toBe('Sold to Grace');
    applied.undo();
    expect(store.getUnlocked(workspace.id)!.data.annotations).toEqual(workspace.annotations);
    await store.getUnlocked(workspace.id)!.lock();
  });

  it('round trips a taken-over label through BIP-329 export and import', () => {
    const workspace = fixture([{ txid: txA, note: `Bought from Dave 😀 · Fee 2.00 CHF` }]);
    const labelled = applyImportedNotes(workspace, planImportedNotes(workspace));
    const exported = planLabelExport(labelled, defaultLabelExportOptions());
    expect(exported.recordCount).toBe(1);
    const fresh = createWorkspace('Round trip fixture', 'mainnet');
    const imported = planLabelImport(
      fresh,
      inspectLabels(exported.content, 'mainnet'),
      defaultLabelImportOptions('mainnet'),
    );
    expect(imported.next.annotations.entities[`tx:${txA}`].label).toBe('Bought from Dave 😀');
  });
});
