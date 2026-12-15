import type { Transaction } from '../../ChainData';
import type { LiquidTransaction } from '../../ChainData/liquidTransaction';
import { outpointReference } from '../entityReferences';
import {
  canonicalTransactionId,
  loadedWalletTransactions,
  validOutputIndex,
} from '../Wallets/walletRelationships';

/** Block height for confirmed transactions, then mempool, then unplaced. */
export function transactionRank(transaction: Pick<Transaction, 'status'>): number {
  const height = transaction.status?.blockHeight;
  const mempool = transaction.status?.kind === 'mempool';
  if (Number.isSafeInteger(height) && height! >= 0 && !mempool) return height!;
  return mempool ? Number.MAX_SAFE_INTEGER - 1 : Number.MAX_SAFE_INTEGER;
}

const spentOutpoints = (transaction: Transaction): string[] => {
  const outpoints: string[] = [];
  for (const input of transaction.vin) {
    const parent = canonicalTransactionId(input.txid);
    if (input.coinbase === undefined && parent && validOutputIndex(input.vout))
      outpoints.push(outpointReference(parent, input.vout));
  }
  return outpoints;
};

/**
 * Loaded transactions that can all be valid together, for the provenance engines. A transaction
 * the chain no longer includes (`inactive`, replaced or reorganized out) is left out. When
 * several loaded transactions spend the same output, one wins deterministically: confirmed
 * before mempool before unplaced, lower height first, then the smaller txid. The others, and
 * every loaded descendant of a transaction left out, are left out too. The result does not
 * depend on the order transactions were stored in.
 */
export function activeTransactions(workspace: {
  chainData: { transactions: Record<string, Transaction> };
}): Map<string, Transaction> {
  const loaded = loadedWalletTransactions(workspace);
  const excluded = new Set<string>();
  const claimed = new Set<string>();
  const ordered = [...loaded].sort(
    ([a, x], [b, y]) => transactionRank(x) - transactionRank(y) || a.localeCompare(b),
  );
  for (const [txid, transaction] of ordered) {
    const outpoints = spentOutpoints(transaction);
    if (
      transaction.status?.kind === 'inactive' ||
      outpoints.some((outpoint) => claimed.has(outpoint))
    ) {
      excluded.add(txid);
      continue;
    }
    for (const outpoint of outpoints) claimed.add(outpoint);
  }
  if (!excluded.size) return loaded;
  // Descendants of a transaction that is left out cannot be valid either.
  const children = new Map<string, string[]>();
  for (const [txid, transaction] of loaded)
    for (const outpoint of spentOutpoints(transaction)) {
      const parent = outpoint.slice(4, 68);
      const list = children.get(parent) ?? [];
      list.push(txid);
      children.set(parent, list);
    }
  const queue = [...excluded];
  while (queue.length)
    for (const child of children.get(queue.pop()!) ?? [])
      if (!excluded.has(child)) {
        excluded.add(child);
        queue.push(child);
      }
  const active = new Map<string, Transaction>();
  for (const [txid, transaction] of loaded) if (!excluded.has(txid)) active.set(txid, transaction);
  return active;
}

/**
 * Liquid transactions that can be valid together, by the rule `activeTransactions` applies to
 * Bitcoin: inactive ones are left out, of several spending one output (or claiming one peg-in)
 * the first by placement wins, and descendants of a left-out transaction are left out. A Liquid
 * transaction whose ID is also a loaded Bitcoin transaction is left out, so IDs stay unique.
 * Provenance, swap detection and the tax pool all read this one resolution, so a transaction
 * replaced by a conflicting spend is never a swap, a sale or a source, even while a stale
 * history keeps it from being marked inactive. Its record stays in the workspace.
 */
export function activeLiquidTransactions(
  transactions: Readonly<Record<string, LiquidTransaction>>,
  bitcoin: Readonly<Record<string, Transaction>>,
): Map<string, LiquidTransaction> {
  const claims = (transaction: LiquidTransaction) =>
    transaction.vin.map((input) =>
      input.pegin ? `pegin:${input.pegin.txid}:${input.pegin.vout}` : `${input.txid}:${input.vout}`,
    );
  const ordered = Object.entries(transactions).sort(
    ([a, x], [b, y]) => transactionRank(x) - transactionRank(y) || a.localeCompare(b),
  );
  const claimed = new Set<string>();
  const excluded = new Set<string>();
  for (const [txid, transaction] of ordered) {
    const spent = claims(transaction);
    if (
      transaction.status?.kind === 'inactive' ||
      Object.hasOwn(bitcoin, txid) ||
      spent.some((claim) => claimed.has(claim))
    ) {
      excluded.add(txid);
      continue;
    }
    for (const claim of spent) claimed.add(claim);
  }
  if (excluded.size) {
    const children = new Map<string, string[]>();
    for (const [txid, transaction] of ordered)
      for (const input of transaction.vin)
        if (!input.pegin) children.set(input.txid, [...(children.get(input.txid) ?? []), txid]);
    const queue = [...excluded];
    while (queue.length)
      for (const child of children.get(queue.pop()!) ?? [])
        if (!excluded.has(child)) {
          excluded.add(child);
          queue.push(child);
        }
  }
  return new Map(ordered.filter(([txid]) => !excluded.has(txid)));
}
