import { describe, expect, it } from 'vitest';
import type { AccountMovement } from './blackBoxes';
import { groupedMovements } from './blackBoxGroups';

const DAY = 86_400_000;
const START = Date.parse('2026-01-01T00:00:00Z');

const entry = (index: number, time: number, sats: number): AccountMovement => ({
  id: `lightning:phoenix:${index}`,
  kind: sats < 0 ? 'spent-inside' : 'received-inside',
  time,
  sats,
  feeSats: sats < 0 ? 1 : 0,
  lightningEntryIds: [`phoenix:${index}`],
  lightningKind: sats < 0 ? 'payment' : 'receipt',
});

describe('grouped black box movements', () => {
  it('keeps a 50,000-entry ledger to one row per day with the same balance and totals', () => {
    const movements: AccountMovement[] = [
      { id: 'tx:open', kind: 'deposit', time: START, sats: 100_000_000, txid: 'aa'.repeat(32) },
    ];
    for (let index = 0; index < 50_000; index++)
      movements.push(entry(index, START + 1 + Math.floor(index / 500) * DAY, index % 2 ? -3 : 2));
    movements.push({
      id: 'tx:close',
      kind: 'withdrawal',
      time: START + 200 * DAY,
      sats: -50_000_000,
      txid: 'bb'.repeat(32),
    });
    const rows = groupedMovements(movements);
    // The deposit, 100 days of 500 entries, the withdrawal.
    expect(rows).toHaveLength(102);
    expect(rows.slice(1, -1).every((row) => row.count === 500)).toBe(true);
    const total = movements.reduce((sum, movement) => sum + movement.sats, 0);
    expect(rows.at(-1)!.balanceSats).toBe(total);
    expect(rows.reduce((sum, row) => sum + row.movement.sats, 0)).toBe(total);
    expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(movements.length);
    // 250 payments of 3 sats against 250 receipts of 2 sats: spent inside, fees kept.
    expect(rows[1].movement).toMatchObject({ kind: 'spent-inside', sats: -250, feeSats: 250 });
    expect(rows[1].movement.lightningKind).toBeUndefined();
    expect(rows[0].movement.id).toBe('tx:open');
    expect(rows.at(-1)!.movement.id).toBe('tx:close');
  });

  it('keeps movements apart that are not ledger entries of the same day', () => {
    const movements: AccountMovement[] = [
      entry(1, START + 1000, 5),
      { id: 'check:2026-01-01', kind: 'spent-inside', time: START + 2000, sats: -1 },
      entry(2, START + 3000, 7),
      entry(3, START + 4000, 9),
      entry(4, START + DAY + 1, -4),
      {
        id: `lightning-tx:${'cc'.repeat(32)}`,
        kind: 'spent-inside',
        time: START + DAY + 2,
        sats: -2,
        txid: 'cc'.repeat(32),
      },
    ];
    const rows = groupedMovements(movements);
    expect(rows.map((row) => [row.movement.kind, row.movement.sats, row.count])).toEqual([
      ['received-inside', 5, 1],
      ['spent-inside', -1, 1],
      ['received-inside', 16, 2],
      ['spent-inside', -4, 1],
      ['spent-inside', -2, 1],
    ]);
    expect(rows[2].movement.lightningKind).toBe('receipt');
    expect(rows.map((row) => row.balanceSats)).toEqual([5, 4, 20, 16, 14]);
    // A single entry keeps its own movement, with its ID.
    expect(rows[0].movement).toBe(movements[0]);
  });
});
