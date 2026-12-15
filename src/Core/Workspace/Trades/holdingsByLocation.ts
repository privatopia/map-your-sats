import { addressToScriptHash } from '../../Bitcoin';
import { loadedWalletTransactions } from '../Wallets/walletRelationships';
import type { WalletUtxoRecord } from '../Wallets/walletRecords';
import { readWalletUtxoCheck } from '../Wallets/WalletUtxos/walletUtxoCheck';
import { reconcileWalletUtxos } from '../Wallets/WalletUtxos/walletUtxoObservation';
import type { Workspace } from '../workspace';
import type { VenueAccountSummary } from './venueAccounts';
import { bitcoinWalletViews } from '../Wallets/walletKinds';

export interface HoldingLocation {
  id: string;
  name: string;
  kind: 'venue' | 'wallet';
  status: 'recorded' | 'partial' | 'unavailable';
  sats?: number;
  /** Latest dated account movement/balance check or oldest contributing wallet observation. */
  asOf?: string;
  /** At least one observed coin also appears in another wallet. */
  shared?: boolean;
}

function venueHolding(account: VenueAccountSummary): HoldingLocation {
  const hasData = account.movements.length > 0 || account.checks.length > 0;
  const dated = account.movements.every((movement) => movement.time !== undefined);
  const time = Math.max(
    account.series.at(-1)?.time ?? -Infinity,
    account.checks.at(-1)?.time ?? -Infinity,
  );
  const status =
    account.incomplete || !dated || account.balanceSats < 0
      ? 'partial'
      : hasData
        ? 'recorded'
        : 'unavailable';
  return {
    id: account.account.id,
    kind: 'venue',
    name: account.name,
    status,
    ...(account.balanceSats > 0 || status === 'recorded' ? { sats: account.balanceSats } : {}),
    ...(dated && Number.isFinite(time) && { asOf: new Date(time).toISOString() }),
  };
}

const outpoint = (record: WalletUtxoRecord) => record.txid + ':' + record.vout;

/** Per-location BTC evidence. Two wallet definitions can describe the same coins. */
export function holdingsByLocation(
  workspace: Workspace,
  accounts: readonly VenueAccountSummary[],
): HoldingLocation[] {
  const wallets = bitcoinWalletViews(workspace.wallets).map((wallet) => ({
    id: wallet.id,
    name: wallet.name,
    complete: wallet.scanComplete === true && !wallet.historyLimitAddresses?.length,
    check: readWalletUtxoCheck(workspace, wallet),
  }));
  for (const decision of workspace.annotations.ownWallets ?? []) {
    if (decision.status !== 'confirmed') continue;
    const addresses = decision.addresses.map((address) => ({
      address,
      scripthash: addressToScriptHash(address, workspace.network),
    }));
    wallets.push({
      id: 'own:' + decision.id,
      name: decision.name ?? '',
      complete: false,
      check: readWalletUtxoCheck(workspace, { addresses }),
    });
  }

  const records = new Map<string, WalletUtxoRecord>();
  const shared = new Set<string>();
  const conflicts = new Set<string>();
  for (const { check } of wallets) {
    for (const record of check?.records ?? []) {
      const key = outpoint(record);
      const previous = records.get(key);
      if (previous) {
        shared.add(key);
        if (
          previous.scripthash !== record.scripthash ||
          previous.valueSats !== record.valueSats ||
          previous.height !== record.height
        )
          conflicts.add(key);
      } else records.set(key, record);
    }
  }
  const loaded = loadedWalletTransactions(workspace);
  const inactive = new Set<string>();
  for (const [id, tx] of loaded)
    if (tx.status?.kind === 'inactive') {
      inactive.add(id);
      loaded.delete(id);
    }
  const reconciled = reconcileWalletUtxos([...records.values()], loaded, workspace.network);
  const current = new Set(
    reconciled.current
      .filter((r) => !inactive.has(r.txid) && !conflicts.has(outpoint(r)))
      .map(outpoint),
  );
  const result = accounts.map(venueHolding);
  for (const { id, name, check, complete } of wallets) {
    const row: HoldingLocation = { id, name, kind: 'wallet', status: 'unavailable' };
    if (check) {
      const coins = check.records.filter((r) => current.has(outpoint(r)));
      const amount = coins.reduce((sum, r) => sum + r.valueSats, 0);
      const partial =
        !complete ||
        !!check.failed ||
        check.checkedAddresses < check.totalAddresses ||
        coins.length !== check.records.length;
      row.status = partial ? 'partial' : 'recorded';
      if (amount > 0 || !partial) row.sats = amount;
      row.asOf = check.checkedAt;
      if (coins.some((r) => shared.has(outpoint(r)))) row.shared = true;
    }
    result.push(row);
  }
  return result;
}
