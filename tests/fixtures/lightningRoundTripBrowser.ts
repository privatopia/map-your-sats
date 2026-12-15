import { assignOwnAccountTransaction } from '../../src/Core/Workspace/Counterparties/ownAccounts';
import { importLightningEntries } from '../../src/Core/Workspace/Lightning/ledger';
import type { LightningEntry } from '../../src/Core/Workspace/Lightning/lightningRecords';
import type { Workspace } from '../../src/Core/Workspace/workspace';
import {
  LND_ACCOUNT_ID,
  LND_OPEN_TXID,
  PHOENIX_ACCOUNT_ID,
  SWAP_IN_TXID,
  lightningWorkspace,
} from './lightningBrowser';

export const FRIEND_ID = '74000000-0000-4000-8000-000000000009';

const HASH = 'c3'.repeat(32);

const entry = (
  id: string,
  time: string,
  sats: number,
  extra: Partial<LightningEntry> = {},
): LightningEntry => ({
  id,
  time,
  msat: sats * 1000,
  feeMsat: 0,
  kind: sats > 0 ? 'receipt' : 'payment',
  ...extra,
});

/**
 * The Lightning browser QA workspace with both ledgers imported and the channel funding
 * assigned: Phoenix pays the LND node 10,000 sats with one payment hash on both sides (a transfer
 * in force) and 21,000 sats without a hash two minutes apart (a likely transfer), receives
 * 50,000 sats from someone, and pays 30,000 sats that come back to the LND node as 29,000 sats
 * weeks later (a round trip). The first import writes the default threshold (EUR 100); no prices
 * are loaded. Every value is made up.
 */
export function lightningRoundTripWorkspace(): Workspace {
  let workspace = lightningWorkspace();
  workspace.name = 'Lightning round trip QA';
  workspace.counterparties!.definitions.push({ id: FRIEND_ID });
  workspace.annotations.entities[`party:${FRIEND_ID}`] = {
    label: 'Friend',
    note: '',
    icon: '',
    bookmarked: false,
  };
  workspace = assignOwnAccountTransaction(workspace, PHOENIX_ACCOUNT_ID, SWAP_IN_TXID, 'sent');
  workspace = assignOwnAccountTransaction(workspace, LND_ACCOUNT_ID, LND_OPEN_TXID, 'sent');
  workspace = importLightningEntries(workspace, PHOENIX_ACCOUNT_ID, [
    entry('i1', '2025-11-24T18:00:00Z', 29_800_000, { kind: 'swap-in', txid: SWAP_IN_TXID }),
    entry('p1', '2025-11-25T10:00:00Z', -21_000),
    entry('p2', '2025-11-26T10:00:00Z', -10_000, { paymentHash: HASH }),
    entry('r1', '2025-11-27T10:00:00Z', 50_000, { note: 'Robosats' }),
    entry('p3', '2025-11-28T10:00:00Z', -30_000, { note: 'Swap to XMR' }),
  ]).workspace;
  workspace = importLightningEntries(workspace, LND_ACCOUNT_ID, [
    entry('b1', '2025-11-25T10:02:00Z', 21_000),
    entry('b2', '2025-11-26T10:00:30Z', 10_000, { paymentHash: HASH }),
    entry('b3', '2025-12-20T10:00:00Z', 29_000, { note: 'XMR back' }),
  ]).workspace;
  return workspace;
}
