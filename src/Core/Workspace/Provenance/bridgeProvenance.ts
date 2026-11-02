import type { BridgeLink, BridgeProvider } from '../Annotations/bridges';

/**
 * Bridges carry provenance across value that leaves the wallets and comes back off-chain:
 *
 * - **Own-account pool.** A counterparty of kind `own-account` (an exchange account, a
 *   Lightning or custodial wallet) holds whatever the wallets sent it. An inflow it sends
 *   inherits the union of every outflow paid to it at or before the inflow's block height.
 *   Conservative: once a coin entered the pool, every later withdrawal may carry it.
 * - **Link.** The user confirmed that specific outflow outputs came back as specific inflows
 *   (a swap or peg). Those inflows inherit exactly the linked outflows, never a pool.
 *
 * This module plans the extra ordering edges and resolves inherited profiles. It is generic
 * over the engine's internal profile type so `computeProvenance` keeps its representation.
 */

/** What planning needs to know about one wallet-related transaction. */
export interface BridgeTransactionFacts {
  txid: string;
  /** Processing rank: block height, then mempool, then unplaced. */
  rank: number;
  /** Payable external outputs funded by wallet inputs, with their assigned recipients. */
  payments: readonly { outputId: string; recipientIds: readonly string[] }[];
  /** Counterparties assigned as senders to its wallet outputs (inflows only). */
  senderIds: readonly string[];
}

export interface BridgePlan {
  /** False when the workspace has neither own accounts nor links: every query is empty. */
  readonly active: boolean;
  isOwnAccount: (counterpartyId: string) => boolean;
  /** Transactions that must be derived first: linked outflows, or the pool so far. */
  dependencies: (txid: string) => readonly string[];
  linkOfInflow: (txid: string) => BridgeLink | undefined;
  linkOfOutput: (outputId: string) => BridgeLink | undefined;
}

interface PoolMember {
  txid: string;
  rank: number;
  outputIds: readonly string[];
}

const NONE: readonly string[] = Object.freeze([]);

function lastAtOrBefore(members: readonly PoolMember[], rank: number): number {
  let low = 0;
  let high = members.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (members[middle].rank <= rank) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

interface PlanState extends BridgePlan {
  pools: ReadonlyMap<string, readonly PoolMember[]>;
  payments: ReadonlyMap<string, ReadonlySet<string>>;
}

export function planBridges(input: {
  ownAccountIds: ReadonlySet<string>;
  links: readonly BridgeLink[];
  transactions: () => Iterable<BridgeTransactionFacts>;
}): PlanState {
  const { ownAccountIds, links } = input;
  const active = ownAccountIds.size > 0 || links.length > 0;
  const pools = new Map<string, PoolMember[]>();
  const payments = new Map<string, Set<string>>();
  const linkByInflow = new Map<string, BridgeLink>();
  const linkByOutput = new Map<string, BridgeLink>();
  const dependencies = new Map<string, readonly string[]>();
  if (!active)
    return {
      active,
      isOwnAccount: () => false,
      dependencies: () => NONE,
      linkOfInflow: () => undefined,
      linkOfOutput: () => undefined,
      pools,
      payments,
    };
  for (const link of links) {
    for (const id of link.inflowTransactionIds) linkByInflow.set(id, link);
    for (const id of link.outflowOutputIds) linkByOutput.set(id, link);
  }
  const facts = [...input.transactions()];
  const ranks = new Map<string, number>();
  for (const fact of facts) {
    ranks.set(fact.txid, fact.rank);
    if (fact.payments.length)
      payments.set(fact.txid, new Set(fact.payments.map((payment) => payment.outputId)));
    if (!ownAccountIds.size) continue;
    const paid = new Map<string, string[]>();
    for (const payment of fact.payments)
      for (const party of payment.recipientIds)
        if (ownAccountIds.has(party))
          paid.set(party, [...(paid.get(party) ?? []), payment.outputId]);
    for (const [party, outputIds] of paid) {
      const members = pools.get(party) ?? [];
      members.push({ txid: fact.txid, rank: fact.rank, outputIds });
      pools.set(party, members);
    }
  }
  for (const members of pools.values())
    members.sort((a, b) => a.rank - b.rank || a.txid.localeCompare(b.txid));
  for (const fact of facts) {
    const link = linkByInflow.get(fact.txid);
    if (link) {
      dependencies.set(fact.txid, [
        ...new Set(
          link.outflowOutputIds
            .map((id) => id.slice(4, 68))
            .filter((id) => id !== fact.txid && ranks.has(id)),
        ),
      ]);
      continue;
    }
    const parents: string[] = [];
    for (const party of fact.senderIds) {
      const members = pools.get(party);
      if (!members) continue;
      const last = lastAtOrBefore(members, fact.rank);
      for (let index = 0; index <= last; index++) parents.push(members[index].txid);
    }
    if (parents.length) dependencies.set(fact.txid, parents);
  }
  return {
    active,
    isOwnAccount: (id) => ownAccountIds.has(id),
    dependencies: (txid) => dependencies.get(txid) ?? NONE,
    linkOfInflow: (txid) => linkByInflow.get(txid),
    linkOfOutput: (id) => linkByOutput.get(id),
    pools,
    payments,
  };
}

/** Operations on the engine's profile type that resolving a bridge needs. */
export interface BridgeProfiles<P> {
  union: (parts: readonly P[]) => P;
  /** A profile for funding that is not available: missing data, incomplete. */
  missing: () => P;
  kyc: (profile: P) => boolean;
  noKyc: (profile: P) => boolean;
  sourceIds: (parts: readonly P[]) => readonly string[];
}

/** A merge of KYC and noKYC value that happened inside a pool or a link. */
export interface BridgeMerge {
  kycSourceIds: readonly string[];
  noKycSourceIds: readonly string[];
  /** Outflow outputs that carried the KYC or noKYC value into the bridge. */
  kycInputIds: readonly string[];
  noKycInputIds: readonly string[];
}

export interface BridgeInheritance<P> {
  kind: 'own-account' | 'link';
  /** Profiles of the outflows this inflow inherits from; empty for an empty pool. */
  parts: readonly P[];
  counterpartyIds: readonly string[];
  bridgeId?: string;
  provider?: BridgeProvider;
  fundingTransactionIds: readonly string[];
  fundingOutputIds: readonly string[];
  /** Some linked or pooled outflow could not be derived. */
  incomplete: boolean;
  /** Own accounts sending the inflow that had nothing paid in at or before it. */
  emptyPoolIds: readonly string[];
  /** Present the first time this pool or link combines KYC and noKYC value. */
  merge?: BridgeMerge;
}

/**
 * Resolves what bridged inflows inherit. `record` stores each outflow's funding profile as
 * the engine derives it; the plan's dependencies make sure that happens first.
 */
export function createBridgeResolver<P>(plan: PlanState, profiles: BridgeProfiles<P>) {
  const funded = new Map<string, P>();
  const prefixes = new Map<string, { profiles: P[]; anyMixed: boolean[] }>();
  const merged = new Set<string>();
  const mixed = (profile: P) => profiles.kyc(profile) && profiles.noKyc(profile);

  const mergeOf = (
    key: string,
    union: P,
    parts: readonly { profile: P; outputIds: readonly string[] }[],
  ): BridgeMerge | undefined => {
    if (merged.has(key) || !mixed(union) || parts.some((part) => mixed(part.profile)))
      return undefined;
    merged.add(key);
    const kyc = parts.filter((part) => profiles.kyc(part.profile));
    const noKyc = parts.filter((part) => profiles.noKyc(part.profile));
    return {
      kycSourceIds: profiles.sourceIds(kyc.map((part) => part.profile)),
      noKycSourceIds: profiles.sourceIds(noKyc.map((part) => part.profile)),
      kycInputIds: kyc.flatMap((part) => part.outputIds),
      noKycInputIds: noKyc.flatMap((part) => part.outputIds),
    };
  };

  function pool(party: string, rank: number): BridgeInheritance<P> {
    const members = plan.pools.get(party) ?? [];
    const last = lastAtOrBefore(members, rank);
    const included = members.slice(0, last + 1);
    // Running unions over the pool in rank order, shared by every later withdrawal.
    let cache = prefixes.get(party);
    if (!cache) prefixes.set(party, (cache = { profiles: [], anyMixed: [] }));
    while (cache.profiles.length <= last) {
      const index = cache.profiles.length;
      const profile = funded.get(members[index].txid);
      if (!profile) break;
      cache.profiles.push(index ? profiles.union([cache.profiles[index - 1], profile]) : profile);
      cache.anyMixed.push((index > 0 && cache.anyMixed[index - 1]) || mixed(profile));
    }
    const parts = () =>
      included.map((member) => ({
        profile: funded.get(member.txid) ?? profiles.missing(),
        outputIds: member.outputIds,
      }));
    const incomplete = last >= 0 && cache.profiles.length <= last;
    let union: P | undefined;
    let merge: BridgeMerge | undefined;
    if (last < 0) union = undefined;
    else if (!incomplete) {
      union = cache.profiles[last];
      if (!merged.has(`pool:${party}`) && mixed(union) && !cache.anyMixed[last])
        merge = mergeOf(`pool:${party}`, union, parts());
    } else {
      // An outflow paid into the pool is not derived yet (a spend cycle): it counts as missing.
      const all = parts();
      union = profiles.union(all.map((part) => part.profile));
      merge = mergeOf(`pool:${party}`, union, all);
    }
    return {
      kind: 'own-account',
      parts: union ? [union] : [],
      counterpartyIds: [party],
      fundingTransactionIds: included.map((member) => member.txid),
      fundingOutputIds: included.flatMap((member) => member.outputIds),
      incomplete,
      emptyPoolIds: included.length ? NONE : [party],
      merge,
    };
  }

  function link(bridge: BridgeLink): BridgeInheritance<P> {
    const byTransaction = new Map<string, string[]>();
    for (const id of bridge.outflowOutputIds) {
      const txid = id.slice(4, 68);
      byTransaction.set(txid, [...(byTransaction.get(txid) ?? []), id]);
    }
    let incomplete = false;
    const parts: { profile: P; outputIds: readonly string[] }[] = [];
    for (const [txid, outputIds] of byTransaction) {
      const profile = funded.get(txid);
      // A linked output must be a payment of a derived outflow; anything else is unknown.
      const valid = outputIds.every((id) => plan.payments.get(txid)?.has(id));
      if (!profile || !valid) incomplete = true;
      parts.push({ profile: profile && valid ? profile : profiles.missing(), outputIds });
    }
    const union = profiles.union(parts.map((part) => part.profile));
    return {
      kind: 'link',
      parts: parts.map((part) => part.profile),
      counterpartyIds: NONE,
      bridgeId: bridge.id,
      provider: bridge.provider,
      fundingTransactionIds: [...byTransaction.keys()],
      fundingOutputIds: bridge.outflowOutputIds,
      incomplete,
      emptyPoolIds: NONE,
      merge: mergeOf(`link:${bridge.id}`, union, parts),
    };
  }

  return {
    record: (txid: string, profile: P) => {
      if (plan.active) funded.set(txid, profile);
    },
    /** What an inflow inherits through its link, or else through its own-account senders. */
    inherit: (
      txid: string,
      rank: number,
      senderIds: readonly string[],
    ): BridgeInheritance<P> | undefined => {
      if (!plan.active) return undefined;
      const bridge = plan.linkOfInflow(txid);
      if (bridge) return link(bridge);
      const venues = senderIds.filter(plan.isOwnAccount);
      if (!venues.length) return undefined;
      const pooled = venues.map((party) => pool(party, rank));
      if (pooled.length === 1) return pooled[0];
      return {
        kind: 'own-account',
        parts: pooled.flatMap((entry) => entry.parts),
        counterpartyIds: venues,
        fundingTransactionIds: [...new Set(pooled.flatMap((entry) => entry.fundingTransactionIds))],
        fundingOutputIds: pooled.flatMap((entry) => entry.fundingOutputIds),
        incomplete: pooled.some((entry) => entry.incomplete),
        emptyPoolIds: pooled.flatMap((entry) => entry.emptyPoolIds),
        merge: pooled.find((entry) => entry.merge)?.merge,
      };
    },
  };
}
