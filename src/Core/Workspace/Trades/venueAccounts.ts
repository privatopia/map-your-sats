import {
  provenanceStatus,
  transactionProvenanceStatus,
  type ProvenanceResult,
  type ProvenanceStatus,
} from '../Provenance/provenance';
import { counterpartyClass } from '../Counterparties/rampProfiles';
import type { Workspace } from '../workspace';
import { counterpartyLabel, receivedSats, type LedgerRow } from './ledger';
import type { VenueAccount } from './tradeRecords';

/**
 * Venue accounts are the user's own custodial accounts. Each belongs to an `own-account`
 * counterparty, so on-chain deposits and withdrawals are the ones provenance already pools
 * for that counterparty. Trades booked on the account add what was bought and sold there.
 */

export interface AccountMovement {
  /** Trade ID, or `tx:<txid>` for an on-chain movement no trade describes. */
  id: string;
  kind: 'buy' | 'sell' | 'fee' | 'deposit' | 'withdrawal';
  time?: number;
  /** Signed change of the account balance in sats. */
  sats: number;
  /** BTC fee charged on top, in sats (already included in `sats`). */
  feeSats?: number;
  txid?: string;
  tradeId?: string;
}

export interface VenueAccountSummary {
  account: VenueAccount;
  name: string;
  /** Balance from trades and on-chain movements, in sats. */
  balanceSats: number;
  /** More left the account than the records explain: buys or deposits are missing. */
  overdrawn: boolean;
  /** Trades on the account whose BTC amount is unknown, so the balance is incomplete. */
  unknownAmounts: number;
  boughtSats: number;
  soldSats: number;
  depositedSats: number;
  withdrawnSats: number;
  /** Class the account carries: the venue's own class combined with every deposit's. */
  status: ProvenanceStatus;
  movements: AccountMovement[];
}

type AccountWorkspace = Pick<
  Workspace,
  'annotations' | 'counterparties' | 'trades' | 'chainData' | 'wallets'
>;

export function venueAccountName(workspace: AccountWorkspace, account: VenueAccount): string {
  return counterpartyLabel(workspace, account.counterpartyId) ?? 'Unnamed account';
}

/** Balances, movements and inherited class of every venue account. */
export function venueAccountSummaries(
  workspace: AccountWorkspace,
  rows: readonly LedgerRow[],
  provenance: ProvenanceResult | undefined,
): VenueAccountSummary[] {
  return (workspace.trades?.venueAccounts ?? []).map((account) => {
    const movements: AccountMovement[] = [];
    const tradeTxids = new Set<string>();
    let unknownAmounts = 0;
    for (const row of rows) {
      if (row.accountId !== account.id || !row.kind) continue;
      if (row.trade.txid) tradeTxids.add(row.trade.txid);
      const fee = row.feeSats ?? 0;
      if (row.kind !== 'fee' && row.sats === undefined) {
        unknownAmounts++;
        continue;
      }
      const sats = row.sats ?? 0;
      // Buys and deposits credit the BTC amount; sells and withdrawals debit it plus a BTC fee.
      const change =
        row.kind === 'buy' || row.kind === 'deposit'
          ? sats
          : row.kind === 'fee'
            ? -fee
            : -(sats + fee);
      movements.push({
        id: row.id,
        kind: row.kind,
        time: row.time,
        sats: change,
        ...(fee ? { feeSats: fee } : {}),
        ...(row.trade.txid ? { txid: row.trade.txid } : {}),
        tradeId: row.id,
      });
    }
    for (const transaction of provenance?.transactions.values() ?? []) {
      if (tradeTxids.has(transaction.transactionId)) continue;
      const blockTime =
        workspace.chainData.transactions[transaction.transactionId]?.status?.blocktime;
      const time = blockTime === undefined ? undefined : blockTime * 1000;
      const deposited = transaction.externalOutputs.reduce(
        (sum, output) =>
          sum +
          (output.payable && output.recipientIds.includes(account.counterpartyId)
            ? output.valueSats
            : 0),
        0,
      );
      if (deposited)
        movements.push({
          id: `tx:${transaction.transactionId}`,
          kind: 'deposit',
          time,
          sats: deposited,
          txid: transaction.transactionId,
        });
      if (
        transaction.kind === 'inflow' &&
        transaction.assignedSenderIds.includes(account.counterpartyId)
      )
        movements.push({
          id: `tx:${transaction.transactionId}`,
          kind: 'withdrawal',
          time,
          sats: -receivedSats(provenance!, transaction),
          txid: transaction.transactionId,
        });
    }
    movements.sort(
      (a, b) =>
        (a.time ?? Number.POSITIVE_INFINITY) - (b.time ?? Number.POSITIVE_INFINITY) ||
        a.id.localeCompare(b.id),
    );
    const total = (kind: AccountMovement['kind']) =>
      movements.reduce((sum, entry) => sum + (entry.kind === kind ? Math.abs(entry.sats) : 0), 0);
    let balanceSats = 0;
    let overdrawn = false;
    for (const entry of movements) {
      balanceSats += entry.sats;
      overdrawn ||= balanceSats < 0;
    }
    // The venue's class (KYC venue: every withdrawal is KYC) plus what was deposited.
    const venue = counterpartyClass(workspace, account.counterpartyId);
    // An untagged account passes deposits through; what was bought there has no class.
    const combined = {
      kyc: venue === 'kyc',
      noKyc: venue === 'noKyc',
      unclassified: !venue && movements.some((entry) => entry.kind === 'buy'),
    };
    for (const entry of movements) {
      if (entry.kind !== 'deposit' || !entry.txid || !provenance) continue;
      const status = transactionProvenanceStatus(provenance, entry.txid, 'sent');
      combined.kyc ||= status === 'kyc' || status === 'kyc+unknown' || status === 'mixed';
      combined.noKyc ||= status === 'nokyc' || status === 'nokyc+unknown' || status === 'mixed';
      combined.unclassified ||= !status || status === 'unknown' || status.endsWith('+unknown');
    }
    if (venue) combined.unclassified = false;
    return {
      account,
      name: venueAccountName(workspace, account),
      balanceSats,
      overdrawn,
      unknownAmounts,
      boughtSats: total('buy'),
      soldSats: total('sell'),
      depositedSats: total('deposit'),
      withdrawnSats: total('withdrawal'),
      status: provenanceStatus(combined),
      movements,
    };
  });
}
