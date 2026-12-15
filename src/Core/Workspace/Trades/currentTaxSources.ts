import { confirmedLightningTransfers } from '../Lightning/transfers';
import {
  isTradeTransferSide,
  lightningEntryKey,
  type LightningEntryRef,
} from '../Lightning/lightningRecords';
import type { Workspace } from '../workspace';
import { withCurrentLightningTrades, type LightningTradeWorkspace } from './taxSources';

const keyOf = (ref: LightningEntryRef) =>
  lightningEntryKey({ counterpartyId: ref.counterpartyId.toLowerCase(), entryId: ref.entryId });

/**
 * The central recheck of confirmed tax sources on Lightning entries (`withCurrentLightningTrades`)
 * against the whole workspace: the ledgers, the answers, the round-trip links and the transfers
 * between own accounts in force (`confirmedLightningTransfers`, the set provenance uses). Every
 * edit that changes one of them applies it: a Lightning import, removing a ledger or an account,
 * an answer, a transfer decision. A sale confirmed from a payment that is now a transfer between
 * own accounts leaves the tax pool; a matched payment's trade whose entry returns counts again.
 * The same workspace when nothing changes.
 */
export function withCurrentTaxSources<
  T extends LightningTradeWorkspace & Partial<Pick<Workspace, 'lightning' | 'trades'>>,
>(workspace: T): T {
  // Built on first use: only a sale confirmed from a payment asks.
  let paying: Set<string> | undefined;
  const isTransfer = (ref: LightningEntryRef) => {
    paying ??= new Set(
      confirmedLightningTransfers(workspace).flatMap(({ from }) =>
        isTradeTransferSide(from.side) ? [] : [keyOf(from.side)],
      ),
    );
    return paying.has(keyOf(ref));
  };
  return withCurrentLightningTrades(workspace, isTransfer);
}
