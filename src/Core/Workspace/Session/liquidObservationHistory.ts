import { assertWorkspaceBudget, WorkspaceValidationError } from '../budgets';
import type { LiquidChainData } from '../chainData';
import type { LiquidWallet } from '../Wallets/wallets';
import type { WorkspaceDocument } from '../workspace';

/** The fields of a Liquid wallet a scan writes. Name, colour and descriptor are human edits. */
const SCAN_FIELDS = [
  'addresses',
  'scannedAt',
  'refreshedAt',
  'scanComplete',
  'scanLimit',
  'scanGap',
  'historyLimitScripts',
] as const satisfies readonly (keyof LiquidWallet)[];

function carryRecord<T>(
  snapshot: Record<string, T> | undefined,
  before: Record<string, T> | undefined,
  after: Record<string, T> | undefined,
): Record<string, T> | undefined {
  if (before === after) return snapshot;
  let result = snapshot;
  for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    if (before?.[key] === after?.[key]) continue;
    if (result === snapshot) result = { ...snapshot };
    if (after?.[key] !== undefined) result![key] = after[key];
    else delete result![key];
  }
  return result;
}

function only<T>(
  record: Record<string, T> | undefined,
  keep: (key: string) => boolean,
): Record<string, T> | undefined {
  return record && Object.fromEntries(Object.entries(record).filter(([key]) => keep(key)));
}

/**
 * Carry Liquid chain data into a history entry, limited to what the entry's own Liquid wallets
 * observe: the histories of their scripts and the transactions those histories list. Data of a
 * wallet the entry does not hold stays out, and without any Liquid wallet the entry holds no
 * Liquid data at all, as `removeLiquidWallet` leaves it.
 */
function carryChain(
  snapshot: LiquidChainData | undefined,
  before: LiquidChainData | undefined,
  after: LiquidChainData | undefined,
  wallets: readonly LiquidWallet[] | undefined,
): LiquidChainData | undefined {
  if (!wallets?.length) return undefined;
  if (before === after || !after) return snapshot;
  if (snapshot && snapshot.network !== after.network) return snapshot;
  const scripthashes = new Set(
    wallets.flatMap((wallet) => wallet.addresses.map((address) => address.scripthash)),
  );
  const owned = (scripthash: string) => scripthashes.has(scripthash);
  const histories = carryRecord(
    snapshot?.histories,
    only(before?.histories, owned),
    only(after.histories, owned),
  );
  const listed = new Set(
    Object.values(histories ?? {}).flatMap((observation) =>
      observation.history.map((entry) => entry.tx_hash),
    ),
  );
  const held = snapshot?.transactions ?? {};
  const relevant = (txid: string) => listed.has(txid) || Object.hasOwn(held, txid);
  let transactions = carryRecord(
    held,
    only(before?.transactions, relevant),
    only(after.transactions, relevant),
  )!;
  // A transaction a carried history lists may be one the entry never held although the scan
  // did not change it (another wallet's scan loaded it first): it comes along as well.
  for (const txid of listed)
    if (!Object.hasOwn(transactions, txid) && Object.hasOwn(after.transactions, txid)) {
      if (transactions === held) transactions = { ...held };
      transactions[txid] = after.transactions[txid];
    }
  return {
    network: after.network,
    transactions,
    ...(histories && { histories }),
  };
}

/**
 * Carry an accepted Liquid scan into an older history entry: the Liquid counterpart of
 * `carryAcceptedObservations`. Liquid chain data and the scan-owned fields of a Liquid wallet
 * are observations, so Undo and Redo never roll a scan back. Adding or removing a Liquid wallet
 * and its name, colour and descriptor stay human edits: a wallet the entry does not hold, or
 * holds with another descriptor, gets nothing. An entry the carried data would push over the
 * workspace's Liquid budgets keeps its own Liquid data instead, so Undo and Redo never restore
 * a workspace that cannot be saved; its next scan loads what it lacks.
 */
export function carryLiquidObservations(
  snapshot: WorkspaceDocument,
  before: WorkspaceDocument,
  after: WorkspaceDocument,
): WorkspaceDocument {
  const chainChanged = before.chainData.liquid !== after.chainData.liquid;
  const walletsChanged = before.wallets.liquid !== after.wallets.liquid;
  if (!chainChanged && !walletsChanged) return snapshot;
  let wallets = snapshot.wallets.liquid;
  if (walletsChanged && wallets?.length) {
    const previous = new Map((before.wallets.liquid ?? []).map((wallet) => [wallet.id, wallet]));
    const latest = new Map((after.wallets.liquid ?? []).map((wallet) => [wallet.id, wallet]));
    let changed = false;
    const carried = wallets.map((wallet) => {
      const next = latest.get(wallet.id);
      const old = previous.get(wallet.id);
      if (!next || next === old || next.descriptor !== wallet.descriptor) return wallet;
      if (SCAN_FIELDS.every((field) => next[field] === old?.[field])) return wallet;
      changed = true;
      const updated: LiquidWallet = { ...wallet };
      for (const field of SCAN_FIELDS) {
        if (next[field] === undefined) delete updated[field];
        else Object.assign(updated, { [field]: next[field] });
      }
      return updated;
    });
    if (changed) wallets = carried;
  }
  const liquid = chainChanged
    ? carryChain(
        snapshot.chainData.liquid,
        before.chainData.liquid,
        after.chainData.liquid,
        wallets,
      )
    : snapshot.chainData.liquid;
  if (liquid === snapshot.chainData.liquid && wallets === snapshot.wallets.liquid) return snapshot;
  try {
    assertWorkspaceBudget({ chainData: { liquid }, wallets: { liquid: wallets } });
  } catch (error) {
    if (error instanceof WorkspaceValidationError) return snapshot;
    throw error;
  }
  const { liquid: _dropped, ...otherChainData } = snapshot.chainData;
  return {
    ...snapshot,
    chainData: liquid ? { ...snapshot.chainData, liquid } : otherChainData,
    wallets: wallets ? { ...snapshot.wallets, liquid: wallets } : snapshot.wallets,
  };
}
