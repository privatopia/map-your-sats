import { isFiatMovement, isBtcCredit } from './tradeKinds';
import type { ProvenanceResult } from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import {
  buildTradeLedger,
  fifoInputRows,
  receivedSats,
  type LedgerRow,
  type PriceAt,
} from './ledger';
import { computeLots, type LotEvent, type LotResult } from './lots';
import {
  computePooledFifo,
  creditFeeBookings,
  creditGrossSats,
  type PooledFifoOptions,
  type PooledFifoResult,
} from './pooledFifo';
import type { CostBasisMethod } from './tradeRecords';
import type { VenueAccountSummary } from './venueAccounts';

/** Pool of all own wallets; a venue account's pool is `account:<id>`. */
export const WALLET_POOL = 'wallets';
export const accountPool = (accountId: string) => `account:${accountId}`;

export type { FifoReview } from './germanFifo';

/** A loaded Liquid transaction that is no Bitcoin one. */
const isLiquidOnly = (workspace: Pick<Workspace, 'chainData'>, txid: string) =>
  !!workspace.chainData.liquid?.transactions[txid] && !workspace.chainData.transactions[txid];

export interface LedgerLotInput {
  events: LotEvent[];
  /** Rows left out because their date, BTC amount, kind or account is unknown. */
  skipped: LedgerRow[];
  /** Events that come from on-chain activity no trade records, by event ID. */
  unrecorded: ReadonlyMap<string, 'inflow' | 'payment'>;
}

/**
 * Moving-average lot events from the ledger, the venue accounts' on-chain movements and,
 * with provenance, the wallets' other inflows (unknown cost) and payments (unknown
 * proceeds), so a sale is matched against what the wallets really held. Swaps and
 * own-account pools a link or a trade already explains are left out, and so is Liquid chain
 * activity no trade records: only a recorded trade (such as a confirmed swap) books it.
 */
export function ledgerLotEvents(
  workspace: Pick<Workspace, 'chainData' | 'trades'>,
  rows: readonly LedgerRow[],
  accounts: readonly VenueAccountSummary[],
  provenance: ProvenanceResult | undefined,
): LedgerLotInput {
  const events: LotEvent[] = [];
  const skipped: LedgerRow[] = [];
  const unrecorded = new Map<string, 'inflow' | 'payment'>();
  const used = new Set<string>();
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  // A BTC fee booking tied to a credit was withheld from its booked net amount, as German FIFO
  // reads it: it moves no further BTC.
  const withheld = creditFeeBookings(fifoInputRows(workspace, rows));
  for (const row of rows) {
    if (isFiatMovement(row.kind) || withheld.has(row.id)) continue;
    if (row.trade.txid) used.add(row.trade.txid);
    const at = row.occurredAt;
    if (!row.kind || !at || row.time === undefined) {
      skipped.push(row);
      continue;
    }
    const transfer = row.kind === 'withdrawal' || row.kind === 'deposit';
    const wallet = transfer && !row.walletIds.length ? undefined : WALLET_POOL;
    const pool = row.accountId ? accountPool(row.accountId) : wallet;
    if (!pool) {
      skipped.push(row);
      continue;
    }
    const paired = row.transferPeerId ? rowsById.get(row.transferPeerId) : undefined;
    if (row.kind === 'fee') {
      if (row.feeSats) events.push({ kind: 'fee', id: row.id, at, pool, sats: row.feeSats });
      continue;
    }
    if (row.sats === undefined) {
      skipped.push(row);
      continue;
    }
    const feeSats = row.feeSats ? { feeSats: row.feeSats } : {};
    if (paired && transfer && row.accountId && paired.accountId) {
      // With simultaneous settlement a single event also fixes the order of the two legs.
      const simultaneous = row.time === paired.time;
      if (simultaneous && row.kind === 'deposit') continue;
      const outgoing = row.kind === 'withdrawal';
      const transit = 'transfer:' + (outgoing ? row.id : paired.id);
      events.push({
        kind: 'transfer',
        id: row.id,
        at,
        sats: row.sats,
        from: outgoing ? pool : transit,
        to: outgoing ? (simultaneous ? accountPool(paired.accountId) : transit) : pool,
        ...feeSats,
      });
      continue;
    }
    const eur = row.fiatCurrency === 'EUR';
    if (isBtcCredit(row.kind)) {
      // The booked quantity is net of a withheld BTC fee. Record the gross receipt
      // and the fee separately. The documented basis already includes applicable fees.
      events.push({
        kind: 'acquire',
        id: row.id,
        at,
        pool,
        sats: row.sats + (row.feeSats ?? 0),
        ...(row.trade.creditBasisEur !== undefined && { cost: row.trade.creditBasisEur }),
      });
      if (row.feeSats)
        events.push({ kind: 'fee', id: row.id + ':fee', at, pool, sats: row.feeSats });
    } else if (row.kind === 'buy')
      events.push({
        kind: 'acquire',
        id: row.id,
        at,
        pool,
        sats: row.trade.source === 'bitvavo' ? row.sats - (row.feeSats ?? 0) : row.sats,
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
          ? { proceeds: row.fiatAmount - (row.feeFiat ?? 0) }
          : {}),
        ...feeSats,
      });
    else if (!row.accountId) skipped.push(row);
    else
      events.push({
        kind: 'transfer',
        id: row.id,
        at,
        from: row.kind === 'withdrawal' ? pool : wallet,
        to: row.kind === 'withdrawal' ? wallet : pool,
        sats: row.sats,
        ...feeSats,
      });
  }
  for (const summary of accounts) {
    for (const movement of summary.movements) {
      if (movement.tradeId || movement.time === undefined || !movement.txid) continue;
      // The wallet pool holds only Bitcoin chain activity and recorded trades: a Liquid
      // movement's other side never entered it, so moving it would shift Bitcoin lots.
      if (isLiquidOnly(workspace, movement.txid)) continue;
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
  }
  for (const transaction of provenance?.transactions.values() ?? []) {
    const txid = transaction.transactionId;
    const blockTime = workspace.chainData.transactions[txid]?.status?.blocktime;
    if (blockTime === undefined || used.has(txid) || provenance!.bridges.has(txid)) continue;
    const at = new Date(blockTime * 1000).toISOString();
    const id = `tx:${txid}`;
    if (transaction.kind === 'inflow') {
      const sats = receivedSats(provenance!, transaction);
      if (!sats) continue;
      events.push({ kind: 'acquire', id, at, pool: WALLET_POOL, sats });
      unrecorded.set(id, 'inflow');
    } else if (transaction.kind === 'outflow') {
      // Value paid into an own account or into a linked swap stays the user's.
      const paid = transaction.externalOutputs.filter(
        (output) => output.payable && !output.bridged,
      );
      // A confidential Liquid payment of unknown amount is no payment of zero; it is left out
      // like any movement whose amount is not known.
      if (paid.some((output) => output.valueUnknown)) continue;
      const sats = paid.reduce((sum, output) => sum + output.valueSats, 0);
      if (!sats) continue;
      events.push({ kind: 'dispose', id, at, pool: WALLET_POOL, sats });
      unrecorded.set(id, 'payment');
    }
  }
  return { events, skipped, unrecorded };
}

export { fifoInputRows };

/**
 * Lots for the selected method. German FIFO runs over one pool of all bitcoin from the
 * recorded trades only (`computePooledFifo`): by default (`scope: 'tax'`) those that count for
 * tax, as the Tax view uses them; `scope: 'all'` takes trades entered by hand too, for the
 * overview's cost basis, realised gain and profit chart. Moving average keeps the location
 * pools and every recorded trade.
 */
export function computeLedgerLots(
  workspace: Pick<Workspace, 'chainData' | 'trades'>,
  rows: readonly LedgerRow[],
  accounts: readonly VenueAccountSummary[],
  provenance: ProvenanceResult | undefined,
  method: CostBasisMethod,
  priceAt?: PriceAt,
  options: PooledFifoOptions = {},
): LotResult & Omit<PooledFifoResult, keyof LotResult> {
  if (method === 'fifo')
    return computePooledFifo(fifoInputRows(workspace, rows), priceAt, undefined, options);
  const { events, ...rest } = ledgerLotEvents(workspace, rows, accounts, provenance);
  return { ...computeLots(events, method), ...rest, review: [], notes: [], marketPriced: [] };
}

/** A BTC credit's gross receipt in the workspace now, as German FIFO values it
 * (`creditGrossSats`): the gross a basis the user types covers. Undefined without a BTC amount. */
export function currentCreditGross(
  workspace: Workspace,
  provenance: ProvenanceResult | undefined,
  tradeId: string,
): number | undefined {
  const { rows } = buildTradeLedger(workspace, provenance);
  return creditGrossSats(fifoInputRows(workspace, rows), tradeId);
}
