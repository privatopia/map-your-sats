import type { ProvenanceResult } from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { blackBoxes, type BlackBox } from './blackBoxes';
import { counterpartyLabel, type LedgerRow } from './ledger';
import type { VenueAccount } from './tradeRecords';

/**
 * Venue accounts are the user's own custodial accounts that trades are booked on. Each belongs
 * to an `own-account` counterparty, so it is one of the black boxes (`blackBoxes.ts`): its
 * on-chain deposits and withdrawals are the ones provenance already pools for that
 * counterparty, and trades booked on the account add what was bought and sold there.
 */

export type { AccountMovement } from './blackBoxes';

/** A black box with a venue account. */
export type VenueAccountSummary = BlackBox & { account: VenueAccount };

type AccountWorkspace = Pick<
  Workspace,
  'annotations' | 'counterparties' | 'trades' | 'chainData' | 'wallets'
>;

export function venueAccountName(workspace: AccountWorkspace, account: VenueAccount): string {
  return counterpartyLabel(workspace, account.counterpartyId) ?? 'Unnamed account';
}

/** Balances, movements and inherited class of every venue account, in the stored order. */
export function venueAccountSummaries(
  workspace: AccountWorkspace,
  rows: readonly LedgerRow[],
  provenance: ProvenanceResult | undefined,
): VenueAccountSummary[] {
  const boxes = new Map(
    blackBoxes(workspace, rows, provenance).map((box) => [box.account?.id, box]),
  );
  return (workspace.trades?.venueAccounts ?? []).map(
    (account) => boxes.get(account.id) as VenueAccountSummary,
  );
}
