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

function carryChain(
  snapshot: LiquidChainData | undefined,
  before: LiquidChainData | undefined,
  after: LiquidChainData | undefined,
): LiquidChainData | undefined {
  if (before === after || !after) return snapshot;
  if (snapshot && snapshot.network !== after.network) return snapshot;
  const transactions = carryRecord(
    snapshot?.transactions ?? {},
    before?.transactions,
    after.transactions,
  )!;
  const histories = carryRecord(snapshot?.histories, before?.histories, after.histories);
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
 * holds with another descriptor, gets nothing.
 */
export function carryLiquidObservations(
  snapshot: WorkspaceDocument,
  before: WorkspaceDocument,
  after: WorkspaceDocument,
): WorkspaceDocument {
  const chainChanged = before.chainData.liquid !== after.chainData.liquid;
  const walletsChanged = before.wallets.liquid !== after.wallets.liquid;
  if (!chainChanged && !walletsChanged) return snapshot;
  const liquid = chainChanged
    ? carryChain(snapshot.chainData.liquid, before.chainData.liquid, after.chainData.liquid)
    : snapshot.chainData.liquid;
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
  if (liquid === snapshot.chainData.liquid && wallets === snapshot.wallets.liquid) return snapshot;
  return {
    ...snapshot,
    chainData: liquid ? { ...snapshot.chainData, liquid } : snapshot.chainData,
    wallets: wallets ? { ...snapshot.wallets, liquid: wallets } : snapshot.wallets,
  };
}
