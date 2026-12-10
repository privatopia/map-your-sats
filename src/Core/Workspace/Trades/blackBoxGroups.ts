import type { AccountMovement } from './blackBoxes';

/** One row of a black box's movement list: a movement, or several Lightning ledger entries of
 * one day taken together, with the balance right after it. */
export interface MovementRow {
  /** For a group: `lightning-day:<day>:<first movement ID>`, of kind spent or received
   * inside by the sign of its total. */
  movement: AccountMovement;
  /** Ledger entries in the row; 1 for a single movement. */
  count: number;
  /** Balance right after the row, in sats. */
  balanceSats: number;
}

const dayOf = (time: number | undefined) =>
  time === undefined ? undefined : new Date(time).toISOString().slice(0, 10);

/** A movement that is one Lightning ledger entry inside the account (not the part of an
 * on-chain movement the ledger adds, which keeps its transaction). */
const isLedgerEntry = (movement: AccountMovement) =>
  movement.id.startsWith('lightning:') &&
  (movement.kind === 'spent-inside' || movement.kind === 'received-inside');

/**
 * A box's movements in their order, with consecutive Lightning ledger entries of the same UTC
 * day taken together as one row, so a ledger with tens of thousands of payments stays a list
 * of days. Every other movement, and a day with one entry, keeps its own row. Totals and
 * balances are those of the movements; nothing is dropped.
 */
export function groupedMovements(movements: readonly AccountMovement[]): MovementRow[] {
  const rows: MovementRow[] = [];
  let balance = 0;
  let group: { row: MovementRow; day: string; firstId: string } | undefined;
  for (const movement of movements) {
    balance += movement.sats;
    const day = dayOf(movement.time);
    if (!isLedgerEntry(movement) || day === undefined) {
      group = undefined;
      rows.push({ movement, count: 1, balanceSats: balance });
      continue;
    }
    if (group?.day === day) {
      const previous = group.row.movement;
      const sats = previous.sats + movement.sats;
      const feeSats = (previous.feeSats ?? 0) + (movement.feeSats ?? 0);
      const kind = previous.lightningKind === movement.lightningKind && movement.lightningKind;
      group.row.movement = {
        id: `lightning-day:${day}:${group.firstId}`,
        kind: sats < 0 ? 'spent-inside' : 'received-inside',
        time: movement.time,
        sats,
        ...(feeSats ? { feeSats } : {}),
        ...(kind ? { lightningKind: kind } : {}),
      };
      group.row.count++;
      group.row.balanceSats = balance;
      continue;
    }
    const row = { movement, count: 1, balanceSats: balance };
    rows.push(row);
    group = { row, day, firstId: movement.id };
  }
  return rows;
}
