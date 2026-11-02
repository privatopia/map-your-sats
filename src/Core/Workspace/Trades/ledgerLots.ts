import type { ProvenanceResult } from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { receivedSats, type LedgerRow } from './ledger';
import { computeLots, type LotEvent, type LotResult } from './lots';
import type { CostBasisMethod } from './tradeRecords';
import type { VenueAccountSummary } from './venueAccounts';

/** Pool of all own wallets; a venue account's pool is `account:<id>`. */
export const WALLET_POOL = 'wallets';
export const accountPool = (accountId: string) => `account:${accountId}`;

export interface LedgerLotInput {
  events: LotEvent[];
  /** Rows left out because their date, BTC amount, kind or account is unknown. */
  skipped: LedgerRow[];
  /** Events that come from on-chain activity no trade records, by event ID. */
  unrecorded: ReadonlyMap<string, 'inflow' | 'payment'>;
}

/**
 * Lot events from the ledger, the venue accounts' on-chain movements and, with provenance,
 * the wallets' other inflows (unknown cost) and payments (unknown proceeds), so a sale is
 * matched against what the wallets really held. Swaps and own-account pools a link or a
 * trade already explains are left out; moves between own wallets are not events at all.
 */
export function ledgerLotEvents(
  workspace: Pick<Workspace, 'chainData'>,
  rows: readonly LedgerRow[],
  accounts: readonly VenueAccountSummary[],
  provenance: ProvenanceResult | undefined,
): LedgerLotInput {
  const events: LotEvent[] = [];
  const skipped: LedgerRow[] = [];
  const unrecorded = new Map<string, 'inflow' | 'payment'>();
  const used = new Set<string>();
  for (const row of rows) {
    if (row.trade.txid) used.add(row.trade.txid);
    const at = row.occurredAt;
    if (!row.kind || !at || row.time === undefined) {
      skipped.push(row);
      continue;
    }
    const pool = row.accountId ? accountPool(row.accountId) : WALLET_POOL;
    const eur = row.fiatCurrency === 'EUR';
    if (row.kind === 'fee') {
      if (row.feeSats) events.push({ kind: 'fee', id: row.id, at, pool, sats: row.feeSats });
      continue;
    }
    if (row.sats === undefined) {
      skipped.push(row);
      continue;
    }
    if (row.kind === 'buy')
      events.push({
        kind: 'acquire',
        id: row.id,
        at,
        pool,
        sats: row.sats,
        ...(eur && row.fiatAmount !== undefined
          ? { cost: row.fiatAmount + (row.feeFiat ?? 0) }
          : {}),
      });
    else if (row.kind === 'sell')
      events.push({
        kind: 'dispose',
        id: row.id,
        at,
        pool,
        sats: row.sats,
        ...(eur && row.fiatAmount !== undefined
          ? { proceeds: Math.max(0, row.fiatAmount - (row.feeFiat ?? 0)) }
          : {}),
        ...(row.feeSats ? { feeSats: row.feeSats } : {}),
      });
    else if (!row.accountId) skipped.push(row);
    else
      events.push({
        kind: 'transfer',
        id: row.id,
        at,
        from: row.kind === 'withdrawal' ? pool : WALLET_POOL,
        to: row.kind === 'withdrawal' ? WALLET_POOL : pool,
        sats: row.sats,
        ...(row.feeSats ? { feeSats: row.feeSats } : {}),
      });
  }
  for (const summary of accounts)
    for (const movement of summary.movements) {
      if (movement.tradeId || movement.time === undefined || !movement.txid) continue;
      used.add(movement.txid);
      const pool = accountPool(summary.account.id);
      events.push({
        kind: 'transfer',
        id: movement.id,
        at: new Date(movement.time).toISOString(),
        from: movement.kind === 'withdrawal' ? pool : WALLET_POOL,
        to: movement.kind === 'withdrawal' ? WALLET_POOL : pool,
        sats: Math.abs(movement.sats),
      });
    }
  for (const transaction of provenance?.transactions.values() ?? []) {
    const txid = transaction.transactionId;
    if (used.has(txid) || provenance!.bridges.has(txid)) continue;
    const blockTime = workspace.chainData.transactions[txid]?.status?.blocktime;
    if (blockTime === undefined) continue;
    const at = new Date(blockTime * 1000).toISOString();
    const id = `tx:${txid}`;
    if (transaction.kind === 'inflow') {
      const sats = receivedSats(provenance!, transaction);
      if (!sats) continue;
      events.push({ kind: 'acquire', id, at, pool: WALLET_POOL, sats });
      unrecorded.set(id, 'inflow');
    } else if (transaction.kind === 'outflow') {
      // Value paid into an own account or into a linked swap stays the user's.
      const sats = transaction.externalOutputs.reduce(
        (sum, output) => sum + (output.payable && !output.bridged ? output.valueSats : 0),
        0,
      );
      if (!sats) continue;
      events.push({ kind: 'dispose', id, at, pool: WALLET_POOL, sats });
      unrecorded.set(id, 'payment');
    }
  }
  return { events, skipped, unrecorded };
}

export function computeLedgerLots(
  workspace: Pick<Workspace, 'chainData'>,
  rows: readonly LedgerRow[],
  accounts: readonly VenueAccountSummary[],
  provenance: ProvenanceResult | undefined,
  method: CostBasisMethod,
): LotResult & Omit<LedgerLotInput, 'events'> {
  const { events, ...rest } = ledgerLotEvents(workspace, rows, accounts, provenance);
  return { ...computeLots(events, method), ...rest };
}
