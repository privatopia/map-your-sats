import {
  inflowChainOf,
  outflowChainOf,
  type BridgeChain,
  type BridgeLink,
  type BridgeMedium,
  type BridgeProvider,
} from '../Annotations/bridges';
import { lightningEntryKey } from '../Lightning/lightningRecords';
import { guardAt } from '../Lightning/smallPayments';
import {
  EMPTY_LIGHTNING_PLAN,
  lightningPlanActive,
  type LightningEvent,
  type LightningPoolPlan,
} from './lightningPools';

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
 *
 * Lightning (version 11, `lightningPools.ts`): transfers between own accounts, explained
 * receipts and Lightning link sides add members to an account's pool at the time of their
 * ledger entry. A withdrawal inherits the members up to its block time (all of them while it
 * is unconfirmed; none, and it is incomplete, when a confirmed one has no block time). A member
 * that is a transfer from another account carries that account's pool just before it: its
 * deposits up to the entry's time and its own earlier members. Without a Lightning plan nothing
 * here changes.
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
  /** Lightning events between own accounts; empty without Lightning data. */
  readonly lightning: LightningPoolPlan;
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
  /** Lightning events a withdrawal or linked inflow can see: those up to its block time. */
  lightningLimit: (txid: string) => number | 'unordered';
  /** Block time of a confirmed transaction in ms, when known. */
  blockTimeMs: (txid: string) => number | undefined;
  /** Confirmed deposits of known block time per account, both chains, in time order (ms). */
  timedDeposits: ReadonlyMap<string, readonly TimedDeposit[]>;
  /** Accounts with a confirmed deposit of unknown block time: not ordered against Lightning. */
  untimedDeposits: ReadonlySet<string>;
}

interface TimedDeposit {
  txid: string;
  /** Block time in ms. */
  time: number;
  outputIds: readonly string[];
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
  /** Version 11: Lightning events between own accounts. */
  lightning?: LightningPoolPlan;
}): PlanState {
  const { ownAccountIds, links } = input;
  const lightning =
    input.lightning && lightningPlanActive(input.lightning)
      ? input.lightning
      : EMPTY_LIGHTNING_PLAN;
  const lightningActive = lightning !== EMPTY_LIGHTNING_PLAN;
  const active = ownAccountIds.size > 0 || links.length > 0 || lightningActive;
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
      lightning,
      pools,
      liquidPools,
      payments,
      chainOf,
      crossChainMembers: () => NO_CROSS_CHAIN,
      lightningLimit: () => 0,
      blockTimeMs: () => undefined,
      timedDeposits: new Map(),
      untimedDeposits: new Set(),
    };
  for (const link of links) {
    // A link that does not inherit (version 11) leaves its inflows fresh: they ask for a sender
    // like any other inflow. Its outflows are still linked: they need no recipient.
    if (link.inherit !== false)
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
  // Lightning: deposits of known block time per account (both chains), in time order, and
  // the accounts with a confirmed deposit whose block time is unknown.
  const timedDeposits = new Map<string, TimedDeposit[]>();
  const untimedDeposits = new Set<string>();
  const eventTimes = lightning.events.map((event) => event.time);
  /** Number of Lightning events at or before `time` (ms). */
  const eventsUntil = (time: number) => {
    let low = 0;
    let high = eventTimes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (eventTimes[middle] <= time) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const lightningLimit = (txid: string): number | 'unordered' => {
    if (!confirmedRank(ranks.get(txid) ?? UNCONFIRMED_RANK)) return lightning.events.length;
    const time = times.get(txid);
    return time === undefined ? 'unordered' : eventsUntil(time * 1000);
  };
  const linkById = new Map<string, BridgeLink>(links.map((link) => [link.id, link]));
  const linkOutflowTransactions = (link: BridgeLink) => {
    const chain = outflowChainOf(link);
    return link.outflowOutputIds
      .map((id) => id.slice(4, 68))
      .filter((id) => ranks.has(id) && chainOf(id) === chain);
  };
  /**
   * Chain transactions the Lightning members an account holds before `limit` read: deposits
   * of every account they reach, up to the time each is read at, and the outflows of links
   * whose receipts they are. Mirrors what the resolver evaluates.
   */
  const lightningDependencies = (
    start: readonly { account: string; limit: number; time?: number }[],
  ): string[] => {
    const reach = new Map<string, number>();
    const cutoff = new Map<string, number>();
    const linked = new Set<string>();
    const stack = [...start];
    while (stack.length) {
      const { account, limit, time } = stack.pop()!;
      if (time !== undefined) cutoff.set(account, Math.max(cutoff.get(account) ?? -Infinity, time));
      const done = reach.get(account) ?? 0;
      if (limit <= done) continue;
      reach.set(account, limit);
      for (const index of lightning.members.get(account) ?? []) {
        if (index < done) continue;
        if (index >= limit) break;
        const event = lightning.events[index];
        const source = event.source!;
        if (source.kind === 'account')
          stack.push({ account: source.counterpartyId, limit: index, time: event.time });
        else if (source.kind === 'link') {
          linked.add(source.bridgeId);
          for (const paid of lightning.linkedPayments.get(source.bridgeId) ?? [])
            if (paid < index) {
              const payment = lightning.events[paid];
              stack.push({ account: payment.account, limit: paid, time: payment.time });
            }
        }
      }
    }
    const result: string[] = [];
    for (const [account, time] of cutoff)
      for (const deposit of timedDeposits.get(account) ?? []) {
        if (deposit.time > time) break;
        result.push(deposit.txid);
      }
    for (const id of linked) {
      const link = linkById.get(id);
      if (link) result.push(...linkOutflowTransactions(link));
    }
    return result;
  };
  if (lightningActive) {
    for (const chainPools of [pools, liquidPools])
      for (const [party, members] of chainPools)
        for (const member of members) {
          if (!confirmedRank(member.rank)) continue;
          const time = times.get(member.txid);
          if (time === undefined) {
            untimedDeposits.add(party);
            continue;
          }
          const list = timedDeposits.get(party) ?? [];
          list.push({ txid: member.txid, time: time * 1000, outputIds: member.outputIds });
          timedDeposits.set(party, list);
        }
    for (const list of timedDeposits.values())
      list.sort((a, b) => a.time - b.time || a.txid.localeCompare(b.txid));
  }
  /** Lightning dependencies of a withdrawal or linked inflow, without the transaction itself
   * and the deposits that carry its own value on. */
  const lightningDependenciesOf = (
    fact: BridgeTransactionFacts,
    start: readonly { account: string; limit: number; time?: number }[],
  ) => {
    if (!start.length) return [];
    const time = times.get(fact.txid);
    const carried =
      confirmedRank(fact.rank) && time !== undefined ? descendantsOf(fact.txid, time) : undefined;
    return lightningDependencies(start).filter((txid) => txid !== fact.txid && !carried?.has(txid));
  };
  for (const fact of facts) {
    const link = linkByInflow.get(chainKey(fact.chain, fact.txid));
    if (link) {
      const chain = outflowChainOf(link);
      const linkedEntries = lightningActive
        ? (lightning.linkedPayments.get(link.id) ?? []).map((index) => {
            const payment = lightning.events[index];
            return { account: payment.account, limit: index, time: payment.time };
          })
        : [];
      dependencies.set(fact.txid, [
        ...new Set([
          ...link.outflowOutputIds
            .map((id) => id.slice(4, 68))
            .filter((id) => id !== fact.txid && ranks.has(id) && chainOf(id) === chain),
          ...lightningDependenciesOf(fact, linkedEntries),
        ]),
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
    if (lightningActive && fact.senderIds.length) {
      const limit = lightningLimit(fact.txid);
      if (limit !== 'unordered') {
        const start = fact.senderIds
          .filter((party) => ownAccountIds.has(party) && lightning.members.has(party))
          .map((account) => ({ account, limit }));
        for (const txid of lightningDependenciesOf(fact, start))
          if (!parents.includes(txid)) parents.push(txid);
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
    lightning,
    pools,
    liquidPools,
    payments,
    chainOf,
    crossChainMembers,
    lightningLimit,
    blockTimeMs: (txid) => {
      const time = times.get(txid);
      return time === undefined ? undefined : time * 1000;
    },
    timedDeposits,
    untimedDeposits,
  };
}

/** Operations on the engine's profile type that resolving a bridge needs. */
export interface BridgeProfiles<P> {
  union: (parts: readonly P[]) => P;
  /** A profile for funding that is not available: missing data, incomplete. */
  missing: () => P;
  kyc: (profile: P) => boolean;
  noKyc: (profile: P) => boolean;
  incomplete: (profile: P) => boolean;
  sourceIds: (parts: readonly P[]) => readonly string[];
  /** The derived profile of a wallet output on this chain, when it is one. */
  output: (outputId: string, chain: BridgeChain) => P | undefined;
  /** A counterparty as a source with its own tags, as an inflow sender. Unclassified unless
   * tagged, or unless value is `inherited` through it (an own account passing a pool on). */
  party: (counterpartyId: string, inherited: boolean) => P;
  /** An account's "small unclassified receipts" pseudo-source (unclassified). */
  small: (counterpartyId: string) => P;
  /** A workspace tag as a profile without a source; undefined when the tag is gone. */
  tag: (tagId: string) => P | undefined;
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
  /** A round trip (version 11): what the value was in between, and the user's name for it. */
  medium?: BridgeMedium;
  mediumName?: string;
  /** A round trip's tag, which the inflow carries on top of what it inherits. */
  tagId?: string;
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

  // ---- Lightning (version 11) ---------------------------------------------------------------
  const lightning = plan.lightning;
  const { events } = lightning;
  /** What each `into` event brought into its account. */
  const memberValues = new Map<number, P>();
  /** Running unions of each account's evaluated members, in order. */
  const memberPrefixes = new Map<string, P[]>();
  /** Running unions of each account's timed deposits, while derived. */
  const depositPrefixes = new Map<string, P[]>();
  /** Linked payments by link and entry. */
  const linkedPayment = new Map<string, number>();
  for (const [bridgeId, indexes] of lightning.linkedPayments)
    for (const index of indexes)
      linkedPayment.set(`${bridgeId}|${lightningEntryKey(events[index].entry!)}`, index);

  /** How many of an account's members come before event `limit`. */
  const countBefore = (account: string, limit: number) => {
    const list = lightning.members.get(account);
    if (!list) return 0;
    let low = 0;
    let high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (list[middle] < limit) low = middle + 1;
      else high = middle;
    }
    return low;
  };

  /** An account's deposits of known block time up to `time` (ms), and missing data for those
   * whose block time is unknown. */
  const depositsUntil = (account: string, time: number): P[] => {
    const parts: P[] = [];
    const list = plan.timedDeposits.get(account) ?? [];
    let low = 0;
    let high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (list[middle].time <= time) low = middle + 1;
      else high = middle;
    }
    const last = low - 1;
    if (last >= 0) {
      let cache = depositPrefixes.get(account);
      if (!cache) depositPrefixes.set(account, (cache = []));
      while (cache.length <= last) {
        const profile = funded.get(list[cache.length].txid);
        if (!profile) break;
        cache.push(cache.length ? profiles.union([cache[cache.length - 1], profile]) : profile);
      }
      parts.push(
        cache.length > last
          ? cache[last]
          : profiles.union(
              list
                .slice(0, last + 1)
                .map((deposit) => funded.get(deposit.txid) ?? profiles.missing()),
            ),
      );
    }
    if (plan.untimedDeposits.has(account)) parts.push(profiles.missing());
    return parts;
  };

  /** The union of the members an account holds before event `limit`; they must be evaluated. */
  const heldBefore = (account: string, limit: number): P | undefined => {
    const count = countBefore(account, limit);
    if (!count) return undefined;
    const prefix = memberPrefixes.get(account) ?? [];
    return prefix.length >= count ? prefix[count - 1] : profiles.missing();
  };

  const smallAt = (account: string, time: number | undefined): P[] =>
    guardAt(lightning.guards.get(account), time) ? [profiles.small(account)] : [];

  /** What leaves an own account at event `limit` (time in ms): the account as a source with its
   * tags, its deposits up to then and the members it held before. */
  const accountValue = (account: string, limit: number, time: number): P => {
    const held = heldBefore(account, limit);
    const contents = [
      ...depositsUntil(account, time),
      ...(held ? [held] : []),
      ...smallAt(account, time),
    ];
    return profiles.union([profiles.party(account, contents.length > 0), ...contents]);
  };

  /** Parts a link's Lightning payments carry into it, for a receiver at event `limit`. */
  const linkedPaymentParts = (bridge: BridgeLink, limit: number): P[] =>
    (bridge.outflowEntries ?? []).map((ref) => {
      const index = linkedPayment.get(`${bridge.id}|${lightningEntryKey(ref)}`);
      // A payment that is not in a ledger, or that does not come first: missing data.
      if (index === undefined || index >= limit) return profiles.missing();
      const payment = events[index];
      return accountValue(payment.account, index, payment.time);
    });

  const memberValue = (event: LightningEvent): P => {
    const source = event.source!;
    if (source.kind === 'party') return profiles.party(source.counterpartyId, false);
    if (source.kind === 'account')
      return accountValue(source.counterpartyId, event.index, event.time);
    const bridge = lightning.links.get(source.bridgeId)!;
    const parts = [
      ...chainLinkPartsOf(bridge).parts.map((part) => part.profile),
      ...linkedPaymentParts(bridge, event.index),
    ];
    const tag = bridge.tagId ? profiles.tag(bridge.tagId) : undefined;
    return profiles.union([
      ...(parts.length ? parts : [profiles.missing()]),
      ...(tag ? [tag] : []),
    ]);
  };

  /**
   * Evaluates, in event order, every member the given reads need and no earlier read did. A
   * member only reads members of earlier events, so each is ready when its turn comes.
   */
  const ensure = (start: readonly { account: string; limit: number }[]) => {
    const needed: number[] = [];
    const reached = new Map<string, number>();
    const stack = [...start];
    while (stack.length) {
      const { account, limit } = stack.pop()!;
      const list = lightning.members.get(account);
      if (!list) continue;
      const count = countBefore(account, limit);
      const done = Math.max(reached.get(account) ?? 0, memberPrefixes.get(account)?.length ?? 0);
      if (count <= done) continue;
      reached.set(account, count);
      for (let position = done; position < count; position++) {
        const index = list[position];
        needed.push(index);
        const source = events[index].source!;
        if (source.kind === 'account') stack.push({ account: source.counterpartyId, limit: index });
        else if (source.kind === 'link')
          for (const paid of lightning.linkedPayments.get(source.bridgeId) ?? [])
            if (paid < index) stack.push({ account: events[paid].account, limit: paid });
      }
    }
    needed.sort((a, b) => a - b);
    for (const index of needed) {
      const event = events[index];
      let prefix = memberPrefixes.get(event.account);
      if (!prefix) memberPrefixes.set(event.account, (prefix = []));
      const value = memberValue(event);
      memberValues.set(index, value);
      prefix.push(prefix.length ? profiles.union([prefix[prefix.length - 1], value]) : value);
    }
  };

  /** What a withdrawal from `party` inherits through Lightning, beyond its deposits. */
  const lightningParts = (party: string, txid: string): P[] | undefined => {
    const members = lightning.members.has(party);
    const guard = lightning.guards.has(party);
    if (!members && !guard) return undefined;
    const limit = plan.lightningLimit(txid);
    // A confirmed withdrawal without a block time cannot be ordered against the ledger.
    if (limit === 'unordered') return [profiles.missing()];
    const parts: P[] = [];
    if (members) {
      ensure([{ account: party, limit }]);
      const held = heldBefore(party, limit);
      if (held) parts.push(held);
    }
    parts.push(...smallAt(party, plan.blockTimeMs(txid)));
    return parts.length ? parts : undefined;
  };

  function pool(party: string, rank: number, txid: string): BridgeInheritance<P> {
    const liquid = plan.chainOf(txid) === 'liquid';
    const members = (liquid ? plan.liquidPools : plan.pools).get(party) ?? [];
    const last = lastAtOrBefore(members, rank);
    const skipped = plan.poolExclusions(txid);
    const crossChain = plan.crossChainMembers(party, txid);
    const extra = lightningParts(party, txid);
    if (skipped?.size || crossChain.members.length || crossChain.unordered.length || extra) {
      // Rare: the shared running unions include a member this inflow must not inherit, or
      // deposits on the other chain or Lightning take part.
      const included = [
        ...members.slice(0, last + 1).filter((member) => !skipped?.has(member.txid)),
        ...crossChain.members,
      ];
      const all = [
        ...included.map((member) => ({
          profile: funded.get(member.txid) ?? profiles.missing(),
          outputIds: member.outputIds,
        })),
        ...(extra ?? []).map((profile) => ({ profile, outputIds: NONE })),
      ];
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
        incomplete:
          unordered.length > 0 ||
          included.some((member) => !funded.has(member.txid)) ||
          (extra ?? []).some(profiles.incomplete),
        emptyPoolIds: all.length || unordered.length ? NONE : [party],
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

  /** The chain outflows of a link, grouped by transaction, with their derived funding. */
  function chainLinkPartsOf(bridge: BridgeLink) {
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
    return { parts, incomplete, transactionIds: [...byTransaction.keys()] };
  }

  function link(bridge: BridgeLink): BridgeInheritance<P> {
    const chain = chainLinkPartsOf(bridge);
    const parts = [...chain.parts];
    let incomplete = chain.incomplete;
    if (bridge.outflowEntries?.length) {
      // Lightning payments on the outgoing side carry their account's pool at their time.
      const starts = (lightning.linkedPayments.get(bridge.id) ?? []).map((index) => ({
        account: events[index].account,
        limit: index,
      }));
      ensure(starts);
      for (const profile of linkedPaymentParts(bridge, events.length)) {
        if (profiles.incomplete(profile)) incomplete = true;
        parts.push({ profile, outputIds: NONE });
      }
    }
    const tag = bridge.tagId ? profiles.tag(bridge.tagId) : undefined;
    const union = profiles.union(parts.map((part) => part.profile));
    return {
      kind: 'link',
      parts: [...parts.map((part) => part.profile), ...(tag ? [tag] : [])],
      counterpartyIds: NONE,
      bridgeId: bridge.id,
      provider: bridge.provider,
      ...(bridge.medium ? { medium: bridge.medium } : {}),
      ...(bridge.mediumName ? { mediumName: bridge.mediumName } : {}),
      ...(bridge.tagId ? { tagId: bridge.tagId } : {}),
      fundingTransactionIds: chain.transactionIds,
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
    /**
     * Lightning, read after every transaction was derived: what an event moved (an `into`
     * event's member, or what an `out` event carried out of its account), and what each
     * account's Lightning members and small receipts add to it in the end.
     */
    lightningEvent: (index: number): P => {
      const event = events[index];
      if (event.direction === 'into') {
        ensure([{ account: event.account, limit: index + 1 }]);
        return memberValues.get(index) ?? profiles.missing();
      }
      ensure([{ account: event.account, limit: index }]);
      return accountValue(event.account, index, event.time);
    },
    lightningHeld: (account: string): P | undefined => {
      ensure([{ account, limit: events.length }]);
      const held = heldBefore(account, events.length);
      const parts = [...(held ? [held] : []), ...smallAt(account, undefined)];
      return parts.length ? profiles.union(parts) : undefined;
    },
  };
}
