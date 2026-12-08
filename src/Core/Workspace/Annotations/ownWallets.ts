import { z } from 'zod';
import { addressToScriptHash, type Network } from '../../Bitcoin';
import { canonicalAddress } from '../entityReferences';

/**
 * Human decisions about possible own wallets: addresses outside the workspace wallets that
 * Provenance found between them. Suggestions are recomputed from loaded transactions and never
 * stored; only the decision is. A confirmed decision makes its addresses count as an own,
 * unknown wallet in Provenance. A rejected decision hides every later suggestion that shares an
 * address with it. Neither is proof of ownership; removing the decision restores the suggestion.
 */
export type OwnWalletDecisionStatus = 'confirmed' | 'rejected';

export interface OwnWalletDecision {
  /** Stable key: the smallest canonical address of the decided cluster. */
  id: string;
  status: OwnWalletDecisionStatus;
  /** Optional name for a confirmed wallet. */
  name?: string;
  /** Canonical addresses, sorted and unique. */
  addresses: string[];
}

export const MAX_OWN_WALLET_DECISIONS = 1000;
export const MAX_OWN_WALLET_ADDRESSES = 1000;
export const MAX_OWN_WALLET_NAME_LENGTH = 100;

const decisionSchema = z.object({
  id: z.string().min(1).max(100),
  status: z.enum(['confirmed', 'rejected']),
  name: z.string().trim().min(1).max(MAX_OWN_WALLET_NAME_LENGTH).optional(),
  addresses: z.array(z.string().min(1).max(100)).min(1).max(MAX_OWN_WALLET_ADDRESSES),
});

/** Optional since workspace version 8; older documents simply have none. */
export const ownWalletDecisionsSchema = z.array(decisionSchema).max(MAX_OWN_WALLET_DECISIONS);

/** Network-aware validation after the schema: valid, canonical, non-overlapping decisions. */
export function parseOwnWalletDecisions(
  decisions: readonly OwnWalletDecision[],
  network: Network,
): OwnWalletDecision[] {
  const seen = new Set<string>();
  const ids = new Set<string>();
  return decisions.map((decision) => {
    const addresses = normalizedAddresses(decision.addresses, network);
    if (ids.has(decision.id) || decision.id !== addresses[0])
      throw new Error('Workspace contains an invalid own wallet decision.');
    ids.add(decision.id);
    for (const address of addresses) {
      if (seen.has(address))
        throw new Error('Workspace contains overlapping own wallet decisions.');
      seen.add(address);
    }
    return { ...decision, addresses };
  });
}

function normalizedAddresses(addresses: readonly string[], network: Network): string[] {
  const result = [...new Set(addresses.map(canonicalAddress))].sort();
  for (const address of result) addressToScriptHash(address, network);
  return result;
}

type WithDecisions = { network: Network; annotations: { ownWallets?: OwnWalletDecision[] } };

/** Pseudo-wallet IDs never collide with wallet UUIDs. */
const UNKNOWN_WALLET_PREFIX = 'unknown:';

export function unknownWalletId(decision: Pick<OwnWalletDecision, 'id'>): string {
  return `${UNKNOWN_WALLET_PREFIX}${decision.id}`;
}

export function isUnknownWalletId(id: string): boolean {
  return id.startsWith(UNKNOWN_WALLET_PREFIX);
}

/** Display name of a confirmed unknown wallet. */
export function unknownWalletName(
  decisions: readonly OwnWalletDecision[] | undefined,
  walletId: string,
): string | undefined {
  if (!isUnknownWalletId(walletId)) return undefined;
  const decision = decisions?.find((entry) => unknownWalletId(entry) === walletId);
  if (!decision) return undefined;
  return decision.name ?? `Unknown wallet ${shortAddress(decision.id)}`;
}

const shortAddress = (address: string) =>
  address.length > 16 ? `${address.slice(0, 8)}...${address.slice(-6)}` : address;

/** The decision that shares an address with `addresses`, if any. */
export function ownWalletDecisionFor(
  decisions: readonly OwnWalletDecision[] | undefined,
  addresses: readonly string[],
): OwnWalletDecision | undefined {
  if (!decisions?.length) return undefined;
  const wanted = new Set(addresses.map(canonicalAddress));
  return decisions.find((decision) => decision.addresses.some((address) => wanted.has(address)));
}

function withDecisions<T extends WithDecisions>(workspace: T, decisions: OwnWalletDecision[]): T {
  const annotations = { ...workspace.annotations };
  if (decisions.length) annotations.ownWallets = decisions;
  else delete annotations.ownWallets;
  return { ...workspace, annotations };
}

/**
 * Confirm or reject a cluster of addresses in one update. Decisions sharing an address with the
 * cluster are replaced by one decision over the union of their addresses, keeping an existing
 * name unless a new one is given.
 */
export function decideOwnWallet<T extends WithDecisions>(
  workspace: T,
  change: { addresses: readonly string[]; status: OwnWalletDecisionStatus; name?: string },
): T {
  const current = workspace.annotations.ownWallets ?? [];
  const wanted = new Set(change.addresses.map(canonicalAddress));
  const overlapping = current.filter((decision) =>
    decision.addresses.some((address) => wanted.has(address)),
  );
  const addresses = normalizedAddresses(
    [...wanted, ...overlapping.flatMap((decision) => decision.addresses)],
    workspace.network,
  );
  if (!addresses.length) return workspace;
  if (addresses.length > MAX_OWN_WALLET_ADDRESSES)
    throw new Error(`An own wallet can hold at most ${MAX_OWN_WALLET_ADDRESSES} addresses.`);
  const name = change.name?.trim() || overlapping.find((decision) => decision.name)?.name;
  const decision: OwnWalletDecision = {
    id: addresses[0],
    status: change.status,
    ...(name && change.status === 'confirmed' ? { name } : {}),
    addresses,
  };
  decisionSchema.parse(decision);
  const rest = current.filter((entry) => !overlapping.includes(entry));
  if (rest.length >= MAX_OWN_WALLET_DECISIONS)
    throw new Error(`Workspace supports at most ${MAX_OWN_WALLET_DECISIONS} own wallet decisions.`);
  return withDecisions(workspace, [...rest, decision]);
}

/** Rename a confirmed unknown wallet; an empty name restores the default. */
export function renameOwnWallet<T extends WithDecisions>(
  workspace: T,
  id: string,
  name: string,
): T {
  const current = workspace.annotations.ownWallets ?? [];
  const index = current.findIndex((decision) => decision.id === id);
  if (index < 0 || current[index].status !== 'confirmed') return workspace;
  const trimmed = name.trim().slice(0, MAX_OWN_WALLET_NAME_LENGTH);
  if ((current[index].name ?? '') === trimmed) return workspace;
  const { name: _previous, ...rest } = current[index];
  const next = [...current];
  next[index] = trimmed ? { ...rest, name: trimmed } : rest;
  return withDecisions(workspace, next);
}

/** Remove a decision; its addresses become suggestions again when the evidence still holds. */
export function removeOwnWalletDecision<T extends WithDecisions>(workspace: T, id: string): T {
  const current = workspace.annotations.ownWallets ?? [];
  if (!current.some((decision) => decision.id === id)) return workspace;
  return withDecisions(
    workspace,
    current.filter((decision) => decision.id !== id),
  );
}

/**
 * Script hashes of confirmed unknown wallets, each with its pseudo-wallet ID. Addresses that do
 * not decode for the network are skipped.
 */
export function confirmedOwnWalletScripts(
  decisions: readonly OwnWalletDecision[] | undefined,
  network: Network,
): Map<string, { walletId: string; address: string }> {
  const scripts = new Map<string, { walletId: string; address: string }>();
  for (const decision of decisions ?? []) {
    if (decision.status !== 'confirmed') continue;
    const walletId = unknownWalletId(decision);
    for (const address of decision.addresses)
      try {
        scripts.set(addressToScriptHash(address, network), { walletId, address });
      } catch {
        // Validated on load; an address of another network cannot be an own script here.
      }
  }
  return scripts;
}

/** Edit exactly the selected addresses. A shared answer does not make them one wallet. */
export function setAddressOwnership<T extends WithDecisions>(
  workspace: T,
  selected: readonly string[],
  status: OwnWalletDecisionStatus | 'unknown',
): T {
  const pending = new Set(normalizedAddresses(selected, workspace.network));
  if (!pending.size) return workspace;
  const current = workspace.annotations.ownWallets ?? [];
  const next: OwnWalletDecision[] = [];
  let changed = false;
  for (const decision of current) {
    if (decision.status === status) {
      for (const address of decision.addresses) pending.delete(address);
      next.push(decision);
      continue;
    }
    const rest = decision.addresses.filter((address) => !pending.has(address));
    if (rest.length === decision.addresses.length) next.push(decision);
    else {
      changed = true;
      if (rest.length) next.push({ ...decision, id: rest[0], addresses: rest });
    }
  }
  if (status !== 'unknown') {
    for (const address of pending) next.push({ id: address, status, addresses: [address] });
    changed ||= pending.size > 0;
  }
  if (next.length > MAX_OWN_WALLET_DECISIONS)
    throw new Error('There are too many address decisions for this workspace.');
  return changed ? withDecisions(workspace, next) : workspace;
}
