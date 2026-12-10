import {
  inflowChainOf,
  outflowChainOf,
  type BridgeChain,
  type BridgeLink,
  type BridgeProvider,
} from '../Annotations/bridges';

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
 *
 * Transactions are on Bitcoin or Liquid. Transaction IDs are unique across both chains (the
 * engine leaves out a Liquid transaction whose ID is also a Bitcoin one), and a link applies
 * only to transactions and outputs on the chains it names. Inside a chain, pools order by
 * block height as before. Across chains a deposit counts for a withdrawal only when the order
 * is known: both block times are known and the deposit's is not later, or the deposit is
 * confirmed with a known block time and the withdrawal is not confirmed. When the order cannot be told (a missing block time,
 * or both unconfirmed) the deposit is not inherited and the withdrawal is incomplete. A
 * deposit that spends the withdrawal's own value (through spends and links) is left out, as
 * inside a chain.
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
  /** Transactions whose wallet outputs it spends. */
  parents: readonly string[];
  /** Absent means Bitcoin. */
  chain?: BridgeChain;
  /** Block time of a confirmed transaction, when known; orders pools across chains. */
  time?: number;
}

export interface BridgePlan {
  /** False when the workspace has neither own accounts nor links: every query is empty. */
  readonly active: boolean;
  isOwnAccount: (counterpartyId: string) => boolean;
  /** Transactions that must be derived first: linked outflows, or the pool so far. */
  dependencies: (txid: string) => readonly string[];
  linkOfInflow: (txid: string, chain?: BridgeChain) => BridgeLink | undefined;
  linkOfOutput: (outputId: string, chain?: BridgeChain) => BridgeLink | undefined;
  /** Pool members an inflow does not inherit because they spend its own value (a withdrawal
   * deposited again in the same block). */
  poolExclusions: (txid: string) => ReadonlySet<string> | undefined;
}

interface PoolMember {
  txid: string;
  rank: number;
  outputIds: readonly string[];
}

const NONE_MEMBERS: readonly PoolMember[] = Object.freeze([]);
const UNCONFIRMED_RANK = Number.MAX_SAFE_INTEGER - 1;
const confirmedRank = (rank: number) => rank < UNCONFIRMED_RANK;
const chainKey = (chain: BridgeChain | undefined, id: string) =>
  chain === 'liquid' ? `liquid|${id}` : id;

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
  /** Bitcoin deposits per own account, in rank order. */
  pools: ReadonlyMap<string, readonly PoolMember[]>;
  /** Liquid deposits per own account, in rank order. Empty without Liquid data. */
  liquidPools: ReadonlyMap<string, readonly PoolMember[]>;
  payments: ReadonlyMap<string, ReadonlySet<string>>;
  chainOf: (txid: string) => BridgeChain;
  /** Deposits on the other chain that a withdrawal inherits, and those whose order against
   * it cannot be told. Empty without Liquid data. */
  crossChainMembers: (party: string, txid: string) => CrossChainMembers;
}

interface CrossChainMembers {
  /** Deposits known to come before the withdrawal: it inherits them. */
  members: readonly PoolMember[];
  /** Deposits whose order against the withdrawal is unknown: it is incomplete. */
  unordered: readonly PoolMember[];
}

const NO_CROSS_CHAIN: CrossChainMembers = Object.freeze({
  members: NONE_MEMBERS,
  unordered: NONE_MEMBERS,
});
/** How far a block time may lag behind the one of a transaction it descends from. Bitcoin
 * block times are only roughly monotonic (two hours ahead, the median of eleven blocks
 * behind); a day is far beyond that. */
const BLOCK_TIME_SLACK_SECONDS = 24 * 60 * 60;

export function planBridges(input: {
  ownAccountIds: ReadonlySet<string>;
  links: readonly BridgeLink[];
  transactions: () => Iterable<BridgeTransactionFacts>;
}): PlanState {
  const { ownAccountIds, links } = input;
  const active = ownAccountIds.size > 0 || links.length > 0;
  const pools = new Map<string, PoolMember[]>();
  const liquidPools = new Map<string, PoolMember[]>();
  const payments = new Map<string, Set<string>>();
  const chains = new Map<string, BridgeChain>();
  const times = new Map<string, number>();
  const chainOf = (txid: string): BridgeChain => chains.get(txid) ?? 'bitcoin';
  const linkByInflow = new Map<string, BridgeLink>();
  const linkByOutput = new Map<string, BridgeLink>();
  const dependencies = new Map<string, readonly string[]>();
  const exclusions = new Map<string, Set<string>>();
  if (!active)
    return {
      active,
      isOwnAccount: () => false,
      dependencies: () => NONE,
      linkOfInflow: () => undefined,
      linkOfOutput: () => undefined,
      poolExclusions: () => undefined,
      pools,
      liquidPools,
      payments,
      chainOf,
      crossChainMembers: () => NO_CROSS_CHAIN,
    };
  for (const link of links) {
    for (const id of link.inflowTransactionIds)
      linkByInflow.set(chainKey(inflowChainOf(link), id), link);
    for (const id of link.outflowOutputIds)
      linkByOutput.set(chainKey(outflowChainOf(link), id), link);
  }
  const facts = [...input.transactions()];
  const ranks = new Map<string, number>();
  const parentsOf = new Map<string, readonly string[]>();
  for (const fact of facts) {
    ranks.set(fact.txid, fact.rank);
    parentsOf.set(fact.txid, fact.parents);
    if (fact.chain === 'liquid') chains.set(fact.txid, 'liquid');
    if (fact.time !== undefined) times.set(fact.txid, fact.time);
    if (fact.payments.length)
      payments.set(fact.txid, new Set(fact.payments.map((payment) => payment.outputId)));
    if (!ownAccountIds.size) continue;
    const paid = new Map<string, string[]>();
    for (const payment of fact.payments)
      for (const party of payment.recipientIds)
        // A linked output comes back through its link, not through the account's pool.
        if (ownAccountIds.has(party) && !linkByOutput.has(chainKey(fact.chain, payment.outputId)))
          paid.set(party, [...(paid.get(party) ?? []), payment.outputId]);
    const chainPools = fact.chain === 'liquid' ? liquidPools : pools;
    for (const [party, outputIds] of paid) {
      const members = chainPools.get(party) ?? [];
      members.push({ txid: fact.txid, rank: fact.rank, outputIds });
      chainPools.set(party, members);
    }
  }
  for (const chainPools of [pools, liquidPools])
    for (const members of chainPools.values())
      members.sort((a, b) => a.rank - b.rank || a.txid.localeCompare(b.txid));
  // Transactions that spend a transaction's wallet outputs or inherit its outflows through a
  // link, built on first use: the edges along which value moves on to a later transaction.
  let childrenOf: Map<string, string[]> | undefined;
  const children = () => {
    if (childrenOf) return childrenOf;
    const map = new Map<string, string[]>();
    const add = (parent: string, child: string) => {
      const list = map.get(parent);
      if (list) list.push(child);
      else map.set(parent, [child]);
    };
    for (const fact of facts) {
      for (const parent of fact.parents) add(parent, fact.txid);
      const link = linkByInflow.get(chainKey(fact.chain, fact.txid));
      if (link)
        for (const id of link.outflowOutputIds) {
          const outflow = id.slice(4, 68);
          if (outflow !== fact.txid && chainOf(outflow) === outflowChainOf(link))
            add(outflow, fact.txid);
        }
    }
    return (childrenOf = map);
  };
  // Confirmed transactions that carry value of a confirmed withdrawal on, up to a day past its
  // block time: later ones cannot be deposits it inherits.
  const descendants = new Map<string, ReadonlySet<string>>();
  const descendantsOf = (txid: string, time: number): ReadonlySet<string> => {
    let found = descendants.get(txid);
    if (found) return found;
    const reached = new Set<string>();
    const stack = [txid];
    while (stack.length)
      for (const child of children().get(stack.pop()!) ?? []) {
        if (reached.has(child) || !confirmedRank(ranks.get(child) ?? UNCONFIRMED_RANK)) continue;
        const childTime = times.get(child);
        if (childTime !== undefined && childTime > time + BLOCK_TIME_SLACK_SECONDS) continue;
        reached.add(child);
        stack.push(child);
      }
    descendants.set(txid, (found = reached));
    return found;
  };
  // Deposits on the other chain a withdrawal inherits: those known to come first by block
  // time (not later), or confirmed ones of known block time for an unconfirmed withdrawal.
  // Unconfirmed deposits are later than a confirmed withdrawal. Any other pair cannot be ordered: the deposit is not
  // inherited, and the withdrawal is incomplete. A deposit that carries the withdrawal's own
  // value on is left out, as inside a chain.
  const crossChainMembers = (party: string, txid: string): CrossChainMembers => {
    if (!chains.size) return NO_CROSS_CHAIN;
    const pool = (chainOf(txid) === 'liquid' ? pools : liquidPools).get(party);
    if (!pool?.length) return NO_CROSS_CHAIN;
    const members: PoolMember[] = [];
    const unordered: PoolMember[] = [];
    const rank = ranks.get(txid) ?? Number.MAX_SAFE_INTEGER;
    if (!confirmedRank(rank)) {
      // A confirmed deposit whose block time is unknown is not known to come first either.
      for (const member of pool)
        (confirmedRank(member.rank) && times.get(member.txid) !== undefined
          ? members
          : unordered
        ).push(member);
      return { members, unordered };
    }
    const time = times.get(txid);
    for (const member of pool) {
      if (!confirmedRank(member.rank)) continue;
      const memberTime = times.get(member.txid);
      if (time === undefined || memberTime === undefined) unordered.push(member);
      else if (memberTime <= time && !descendantsOf(txid, time).has(member.txid))
        members.push(member);
    }
    return { members, unordered };
  };
  // Whether `txid` spends value of `ancestor`, following spends within one rank: a descendant
  // cannot sit at a lower height than its ancestor.
  const descendsFrom = (txid: string, ancestor: string, rank: number) => {
    const stack = [txid];
    const seen = new Set(stack);
    while (stack.length)
      for (const parent of parentsOf.get(stack.pop()!) ?? []) {
        if (parent === ancestor) return true;
        if (!seen.has(parent) && ranks.get(parent) === rank) {
          seen.add(parent);
          stack.push(parent);
        }
      }
    return false;
  };
  for (const fact of facts) {
    const link = linkByInflow.get(chainKey(fact.chain, fact.txid));
    if (link) {
      const chain = outflowChainOf(link);
      dependencies.set(fact.txid, [
        ...new Set(
          link.outflowOutputIds
            .map((id) => id.slice(4, 68))
            .filter((id) => id !== fact.txid && ranks.has(id) && chainOf(id) === chain),
        ),
      ]);
      continue;
    }
    const parents: string[] = [];
    for (const party of fact.senderIds) {
      for (const member of crossChainMembers(party, fact.txid).members) parents.push(member.txid);
      const members = (fact.chain === 'liquid' ? liquidPools : pools).get(party);
      if (!members) continue;
      const last = lastAtOrBefore(members, fact.rank);
      for (let index = 0; index <= last; index++) {
        const member = members[index];
        if (member.rank === fact.rank && descendsFrom(member.txid, fact.txid, fact.rank)) {
          const skipped = exclusions.get(fact.txid) ?? new Set<string>();
          skipped.add(member.txid);
          exclusions.set(fact.txid, skipped);
        } else parents.push(member.txid);
      }
    }
    if (parents.length) dependencies.set(fact.txid, parents);
  }
  return {
    active,
    isOwnAccount: (id) => ownAccountIds.has(id),
    dependencies: (txid) => dependencies.get(txid) ?? NONE,
    linkOfInflow: (txid, chain) => linkByInflow.get(chainKey(chain, txid)),
    linkOfOutput: (id, chain) => linkByOutput.get(chainKey(chain, id)),
    poolExclusions: (txid) => exclusions.get(txid),
    pools,
    liquidPools,
    payments,
    chainOf,
    crossChainMembers,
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
  /** The derived profile of a wallet output on this chain, when it is one. */
  output: (outputId: string, chain: BridgeChain) => P | undefined;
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

  function pool(party: string, rank: number, txid: string): BridgeInheritance<P> {
    const liquid = plan.chainOf(txid) === 'liquid';
    const members = (liquid ? plan.liquidPools : plan.pools).get(party) ?? [];
    const last = lastAtOrBefore(members, rank);
    const skipped = plan.poolExclusions(txid);
    const crossChain = plan.crossChainMembers(party, txid);
    if (skipped?.size || crossChain.members.length || crossChain.unordered.length) {
      // Rare: the shared running unions include a member this inflow must not inherit, or
      // deposits on the other chain take part.
      const included = [
        ...members.slice(0, last + 1).filter((member) => !skipped?.has(member.txid)),
        ...crossChain.members,
      ];
      const all = included.map((member) => ({
        profile: funded.get(member.txid) ?? profiles.missing(),
        outputIds: member.outputIds,
      }));
      // A deposit that cannot be ordered against this withdrawal may or may not be in it:
      // missing data.
      const unordered = crossChain.unordered.length ? [profiles.missing()] : [];
      const union =
        all.length || unordered.length
          ? profiles.union([...all.map((part) => part.profile), ...unordered])
          : undefined;
      return {
        kind: 'own-account',
        parts: union ? [union] : [],
        counterpartyIds: [party],
        fundingTransactionIds: included.map((member) => member.txid),
        fundingOutputIds: included.flatMap((member) => member.outputIds),
        incomplete: unordered.length > 0 || included.some((member) => !funded.has(member.txid)),
        emptyPoolIds: included.length || unordered.length ? NONE : [party],
        merge: union ? mergeOf(`pool:${party}`, union, all) : undefined,
      };
    }
    const included = members.slice(0, last + 1);
    // Running unions over the pool in rank order, shared by every later withdrawal.
    const cacheKey = liquid ? `liquid|${party}` : party;
    let cache = prefixes.get(cacheKey);
    if (!cache) prefixes.set(cacheKey, (cache = { profiles: [], anyMixed: [] }));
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
    const chain = outflowChainOf(bridge);
    const byTransaction = new Map<string, string[]>();
    for (const id of bridge.outflowOutputIds) {
      const txid = id.slice(4, 68);
      byTransaction.set(txid, [...(byTransaction.get(txid) ?? []), id]);
    }
    let incomplete = false;
    const parts: { profile: P; outputIds: readonly string[] }[] = [];
    for (const [txid, outputIds] of byTransaction) {
      const paid =
        plan.chainOf(txid) === chain
          ? outputIds.filter((id) => plan.payments.get(txid)?.has(id))
          : [];
      if (paid.length) {
        const profile = funded.get(txid);
        if (!profile) incomplete = true;
        parts.push({ profile: profile ?? profiles.missing(), outputIds: paid });
      }
      // A linked output that is no payment is unknown, unless it has since been confirmed as
      // an own wallet output: then it carries its own derived provenance.
      for (const id of outputIds) {
        if (paid.includes(id)) continue;
        const own = profiles.output(id, chain);
        if (!own) incomplete = true;
        parts.push({ profile: own ?? profiles.missing(), outputIds: [id] });
      }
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
      const bridge = plan.linkOfInflow(txid, plan.chainOf(txid));
      if (bridge) return link(bridge);
      const venues = senderIds.filter(plan.isOwnAccount);
      if (!venues.length) return undefined;
      const pooled = venues.map((party) => pool(party, rank, txid));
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
