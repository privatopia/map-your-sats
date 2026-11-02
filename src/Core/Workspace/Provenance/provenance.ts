import { isOpReturn, outputScriptHash, sats, type TxOutput } from '../../Bitcoin';
import { indexPreviousOutputs, type Transaction } from '../../ChainData';
import { detectTransactionCoinJoin, type CoinJoinKind } from '../../ChainData/coinJoin';
import { short } from '../../Formatting';
import { canonicalAddress, outpointReference } from '../entityReferences';
import {
  createCounterpartyLookup,
  type WalletTransactionSubject,
} from '../Counterparties/counterparties';
import type { CounterpartyLink } from '../Counterparties/counterpartyRecords';
import { verifiedWalletAddresses } from '../Wallets/walletRecords';
import { canonicalTransactionId, validOutputIndex } from '../Wallets/walletRelationships';
import { createWalletOutputEvidenceResolver } from '../Wallets/walletOutputEvidence';
import { readWalletUtxoCheck } from '../Wallets/WalletUtxos/walletUtxoCheck';
import { reconcileWalletUtxos } from '../Wallets/WalletUtxos/walletUtxoObservation';
import type { Workspace } from '../workspace';
import { isUnknownWalletId } from '../Annotations/ownWallets';
import { addConfirmedOwnWallets } from './unknownWallets';
import type { BridgeProvider } from '../Annotations/bridges';
import { createBridgeResolver, planBridges, type BridgeInheritance } from './bridgeProvenance';
import { activeTransactions, transactionRank } from './activeTransactions';

/** The single place that decides which tag names express a KYC classification. */
export const PROVENANCE_TAG_CLASSES = Object.freeze({
  noKyc: /^(no[-_ ]?kyc|non[-_ ]?kyc)$/i,
  kyc: /^kyc$/i,
});

export function classifyProvenanceTag(name: string): 'kyc' | 'noKyc' | undefined {
  const value = name.trim();
  if (PROVENANCE_TAG_CLASSES.noKyc.test(value)) return 'noKyc';
  if (PROVENANCE_TAG_CLASSES.kyc.test(value)) return 'kyc';
  return undefined;
}

export type ProvenanceStatus =
  'kyc' | 'nokyc' | 'mixed' | 'kyc+unknown' | 'nokyc+unknown' | 'unknown';

export type ProvenanceSourceKind =
  /** An explicitly assigned sender counterparty. */
  | 'counterparty'
  /** Inflow without a sender, named by its output or transaction label text. */
  | 'label'
  /** Inflow without a sender or label. */
  | 'unlabeled-inflow'
  /** Inputs from non-wallet scripts spent together with wallet inputs. */
  | 'outside-inputs'
  /** A wallet input whose funding transaction is not loaded. */
  | 'missing-data';

export interface ProvenanceSource {
  /** `party:<uuid>`, `label:<lowercase text>`, `unlabeled:<txid>:<vout>`, `outside:<txid>` or `missing`. */
  id: string;
  kind: ProvenanceSourceKind;
  /** Display name: counterparty name, label text or a short descriptive fallback. */
  name: string;
  counterpartyId?: string;
  /** Originating transaction for unlabeled-inflow and outside-inputs sources. */
  transactionId?: string;
  outputId?: string;
  /** Outside inputs co-spent in a transaction whose structure matches a CoinJoin. */
  likelyCoinJoin?: boolean;
  /** Tags on the counterparty identity itself; they are inherited with this source. */
  tags: readonly string[];
  /** Recipient counterparties of outflows funded, directly or through internal transfers, by
   * outputs carrying this source. Own accounts are not recipients: see `depositedOwnAccountIds`. */
  reachedRecipientIds: readonly string[];
  /** Own-account counterparties this source's value was deposited into. The value stays the
   * user's and comes back through the account's pool. */
  depositedOwnAccountIds: readonly string[];
  /** Payable outflow outputs funded by this source that have no recipient or link yet.
   * `listOutflowsFundedBy` lists them on demand. */
  unassignedOutflowCount: number;
}

export interface OutputProvenance {
  /** `out:<txid>:<vout>` */
  outputId: string;
  transactionId: string;
  vout: number;
  walletIds: readonly string[];
  address?: string;
  valueSats: number;
  /** Source IDs in first-appearance order. Keys of `ProvenanceResult.sources`. */
  sourceIds: readonly string[];
  /** Tag names, sorted. Accumulated from upstream plus direct tags on this output, its address and transaction. */
  tags: readonly string[];
  status: ProvenanceStatus;
  kyc: boolean;
  noKyc: boolean;
  /** Some upstream contribution had no KYC/noKYC classification. */
  unclassified: boolean;
  /** Some upstream evidence is missing; the sets may be larger in reality. */
  incomplete: boolean;
  /** Loaded spending transaction, when one is loaded. */
  spentBy?: string;
}

export type ProvenanceTransactionKind = 'inflow' | 'outflow' | 'internal' | 'mixed';

export interface ProvenanceExternalOutput {
  outputId: string;
  vout: number;
  address?: string;
  valueSats: number;
  /** Zero-value or OP_RETURN outputs need no recipient. */
  payable: boolean;
  recipientIds: readonly string[];
  /** Value that stays the user's: paid into an own account, or linked to a later inflow. */
  bridged?: 'own-account' | 'link';
}

export interface TransactionProvenance {
  transactionId: string;
  /**
   * inflow: wallet outputs and no wallet inputs. internal: wallet inputs fund only wallet outputs.
   * outflow: wallet inputs pay at least one non-wallet output. mixed: wallet inputs spent together
   * with non-wallet inputs (payjoin, collaborative or CoinJoin).
   */
  kind: ProvenanceTransactionKind;
  height?: number;
  mempool: boolean;
  coinbase: boolean;
  /** Wallets whose outputs this transaction spends. */
  inputWalletIds: readonly string[];
  /** Wallets that received outputs (the wallet side of receivers). */
  outputWalletIds: readonly string[];
  ownInputIds: readonly string[];
  ownOutputIds: readonly string[];
  foreignInputIds: readonly string[];
  /** Inputs whose previous output is not available; they might be wallet inputs. */
  unknownInputCount: number;
  /** Non-wallet outputs funded with wallet inputs. Empty for inflows (the sender's own outputs). */
  externalOutputs: readonly ProvenanceExternalOutput[];
  /** Derived senders: assigned or fallback inflow sources, or the union of the wallet inputs' sources. */
  senderSourceIds: readonly string[];
  /** Counterparties directly assigned as sender (inflow and mixed transactions only). */
  assignedSenderIds: readonly string[];
  /** Union of recipients assigned to external outputs. */
  recipientIds: readonly string[];
  /** Wallet inputs spent with outside inputs in a transaction shaped like a CoinJoin. */
  likelyCoinJoin: boolean;
  /** The CoinJoin implementation the structure matches, when `likelyCoinJoin`. */
  coinJoinKind?: CoinJoinKind;
  incomplete: boolean;
}

export interface ContaminationEvent {
  transactionId: string;
  height?: number;
  walletIds: readonly string[];
  /** Sources carried by the wallet inputs that were KYC. */
  kycSourceIds: readonly string[];
  /** Sources carried by the wallet inputs that were noKYC. */
  noKycSourceIds: readonly string[];
  kycInputIds: readonly string[];
  noKycInputIds: readonly string[];
  /** Set when the merge happened inside an own-account pool or a link; the input IDs are
   * then the outflow outputs that carried the value into it. */
  bridge?: { kind: 'own-account' | 'link'; counterpartyIds: readonly string[]; bridgeId?: string };
  /** Set when a KYC or noKYC tag on the transaction or on these wallet outputs, rather than
   * the inputs, combined both classes. One side of the sources and inputs may then be empty. */
  taggedOutputIds?: readonly string[];
}

/** noKYC value paid to a counterparty tagged KYC: the venue now knows those coins. */
export interface DisclosureEvent {
  transactionId: string;
  height?: number;
  walletIds: readonly string[];
  /** KYC counterparties among the recipients. */
  counterpartyIds: readonly string[];
  /** The payable outputs paid to them. */
  outputIds: readonly string[];
  noKycSourceIds: readonly string[];
}

/** How an inflow's provenance was carried across value that left the wallets and returned. */
export interface ProvenanceBridge {
  transactionId: string;
  kind: 'own-account' | 'link';
  /** Own-account counterparties that sent the inflow (pool). */
  counterpartyIds: readonly string[];
  bridgeId?: string;
  provider?: BridgeProvider;
  /** Outflows whose funding the inflow inherits. */
  fundingTransactionIds: readonly string[];
  fundingOutputIds: readonly string[];
  /** Some pooled or linked outflow is not derived; more sources may apply. */
  incomplete: boolean;
  /** Own accounts that sent the inflow before anything was paid into them: nothing is
   * inherited from them, so the inflow keeps asking for a class unless it has one. */
  emptyPoolIds: readonly string[];
}

/** One receiving wallet's anchored relationship, ready for the existing counterparty editors. */
export type ProvenanceSubject = WalletTransactionSubject;

export interface InflowWorkItem {
  transactionId: string;
  height?: number;
  walletIds: readonly string[];
  ownOutputIds: readonly string[];
  valueSats: number;
  missingSender: boolean;
  outputsMissingSender: readonly string[];
  missingClassification: boolean;
  /** Pass one of these to `setCounterpartySelection` / `CounterpartyPicker`. */
  subjects: readonly ProvenanceSubject[];
}

export interface OutflowWorkItem {
  transactionId: string;
  height?: number;
  walletIds: readonly string[];
  /** Payable external outputs with no recipient. */
  outputIds: readonly string[];
  valueSats: number;
  /** True for mixed-role transactions, where an external output may belong to a co-spender. */
  collaborative: boolean;
  subjects: readonly ProvenanceSubject[];
}

export interface ProvenanceCoin extends Omit<OutputProvenance, 'spentBy'> {
  /** `unspent-at-check`: a saved coin check listed it and no loaded transaction spends it.
   * `unknown`: no loaded spender and no applicable coin check. */
  spendState: 'unspent-at-check' | 'unknown';
  checkedAt?: string;
}

export interface ProvenanceRecipient {
  counterpartyId: string;
  name: string;
  /** Sources whose value reached this recipient. */
  sourceIds: readonly string[];
}

export interface ProvenanceResult {
  network: Workspace['network'];
  /** Every source referenced anywhere, in order of first appearance (deterministic). */
  sources: ReadonlyMap<string, ProvenanceSource>;
  /** Wallet outputs of loaded transactions, in transaction order then output order. */
  outputs: ReadonlyMap<string, OutputProvenance>;
  /** Wallet-related loaded transactions in block-height order, parents before children. */
  transactions: ReadonlyMap<string, TransactionProvenance>;
  recipients: ReadonlyMap<string, ProvenanceRecipient>;
  /** Own-account counterparties paid by outflows, with the sources deposited into each. */
  deposits: ReadonlyMap<string, ProvenanceRecipient>;
  contaminationEvents: readonly ContaminationEvent[];
  disclosureEvents: readonly DisclosureEvent[];
  /** Inflows that inherit through an own-account pool or a link, keyed by txid. */
  bridges: ReadonlyMap<string, ProvenanceBridge>;
  worklists: { inflows: readonly InflowWorkItem[]; outflows: readonly OutflowWorkItem[] };
  coins: readonly ProvenanceCoin[];
  /** Any output or coin is incomplete. */
  incomplete: boolean;
}

export type ProvenanceWorkspace = Pick<Workspace, 'network' | 'counterparties'> & {
  chainData: Pick<Workspace['chainData'], 'transactions' | 'addressUtxos'>;
  wallets: Pick<Workspace['wallets'], 'definitions'>;
  annotations: Pick<Workspace['annotations'], 'entities' | 'tags' | 'ownWallets' | 'bridges'>;
};

export const MISSING_SOURCE_ID = 'missing';

/** Internal set representation: sources are indexes into the registry, sorted ascending. */
interface Profile {
  readonly sources: readonly number[];
  readonly tags: readonly string[];
  readonly kyc: boolean;
  readonly noKyc: boolean;
  readonly unclassified: boolean;
  readonly incomplete: boolean;
}

interface OwnInput {
  id: string;
  parent: string;
  walletIds: readonly string[];
}

interface OwnOutput {
  id: string;
  vout: number;
  scripthash: string;
  walletIds: readonly string[];
  address?: string;
  valueSats: number;
}

interface Facts {
  txid: string;
  transaction: Transaction;
  coinbase: boolean;
  ownInputs: OwnInput[];
  foreignInputs: { id: string; output: TxOutput }[];
  unknownInputCount: number;
  ownOutputs: OwnOutput[];
  externalOutputs: {
    id: string;
    vout: number;
    address?: string;
    valueSats: number;
    payable: boolean;
  }[];
}

const EMPTY: readonly string[] = Object.freeze([]);
const sortedUnique = (values: Iterable<string>): readonly string[] => {
  const result = [...new Set(values)].sort();
  return result.length ? result : EMPTY;
};
const shortTransaction = (txid: string) => short(txid);

const NO_SOURCES: readonly number[] = Object.freeze([]);
const sortedIndexes = (values: Iterable<number>): readonly number[] => {
  const result = [...new Set(values)].sort((a, b) => a - b);
  return result.length ? result : NO_SOURCES;
};

/** Union of two sorted, duplicate-free arrays. Returns an input unchanged when it already contains the other. */
function mergeSorted<T extends string | number>(
  left: readonly T[],
  right: readonly T[],
): readonly T[] {
  if (left === right || right.length === 0) return left;
  if (left.length === 0) return right;
  const merged: T[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      merged.push(left[i++]);
      j++;
    } else if (left[i] < right[j]) merged.push(left[i++]);
    else merged.push(right[j++]);
  }
  while (i < left.length) merged.push(left[i++]);
  while (j < right.length) merged.push(right[j++]);
  if (merged.length === left.length) return left;
  if (merged.length === right.length) return right;
  return merged;
}

function placement(transaction: Transaction): { height?: number; mempool: boolean; rank: number } {
  const rank = transactionRank(transaction);
  const mempool = transaction.status?.kind === 'mempool';
  return rank < Number.MAX_SAFE_INTEGER - 1 ? { height: rank, mempool, rank } : { mempool, rank };
}

/**
 * Derive provenance for every wallet output from the user's own counterparty assignments and
 * tags plus verified wallet membership. Pure function of its input; nothing is persisted.
 * Derived provenance is inherited context, never proof of ownership. Missing evidence is
 * reported as unknown/incomplete, never as an empty set.
 */
/**
 * One counterparty subject per workspace wallet among `anchors` (wallet outputs received, or
 * wallet inputs spent), as the worklist rows carry them. Confirmed unknown wallets have none.
 */
export function provenanceSubjects(
  txid: string,
  direction: 'received' | 'sent',
  anchors: readonly { id: string; walletIds: readonly string[] }[],
): ProvenanceSubject[] {
  const byWallet = new Map<string, string[]>();
  for (const anchor of anchors)
    for (const walletId of anchor.walletIds) {
      // Counterparty relationships belong to workspace wallets, not confirmed unknown ones.
      if (isUnknownWalletId(walletId)) continue;
      const ids = byWallet.get(walletId) ?? [];
      ids.push(anchor.id);
      byWallet.set(walletId, ids);
    }
  return [...byWallet].map(([walletId, ids]) => ({
    kind: 'wallet-transaction',
    walletId,
    transactionId: txid,
    direction,
    walletOutputIds: [...new Set(ids)].sort(),
  }));
}

export function computeProvenance(workspace: ProvenanceWorkspace): ProvenanceResult {
  const network = workspace.network;
  const inspect = createWalletOutputEvidenceResolver(network);
  // Replaced and conflicting transactions are left out: they never spend or pay anything.
  const loaded = activeTransactions(workspace);
  const prevouts = indexPreviousOutputs({
    network,
    transactions: workspace.chainData.transactions,
  });

  // Verified wallet scripts, as in buildWalletMatches/verifiedWalletAddresses.
  const walletsByScript = new Map<string, string[]>();
  const walletAddressByScript = new Map<string, string>();
  for (const wallet of workspace.wallets.definitions)
    for (const address of verifiedWalletAddresses(wallet, network)) {
      const ids = walletsByScript.get(address.scripthash) ?? [];
      if (!ids.includes(wallet.id)) ids.push(wallet.id);
      walletsByScript.set(address.scripthash, ids);
      walletAddressByScript.set(address.scripthash, address.address);
    }
  // Wallet order in the document never changes the result.
  for (const ids of walletsByScript.values()) ids.sort();
  addConfirmedOwnWallets(
    walletsByScript,
    walletAddressByScript,
    workspace.annotations.ownWallets,
    network,
  );
  // Script hashes decide wallet membership; addresses are decoded only where they are used.
  const hashes = new Map<string, string | undefined>();
  const hashOf = (output: TxOutput): string | undefined => {
    const hex = output.scriptPubKey.hex?.toLowerCase();
    if (hex === undefined) return inspect(output).scripthash;
    if (!hashes.has(hex)) hashes.set(hex, outputScriptHash(output, network));
    return hashes.get(hex);
  };
  const addressOf = (output: TxOutput | undefined) => inspect(output).address;
  const previousOutputOf = (input: { txid?: string; vout?: number }) => {
    const parent = canonicalTransactionId(input.txid);
    const resolution = parent ? prevouts.get(`${parent}:${input.vout}`) : undefined;
    return resolution?.status === 'loaded' || resolution?.status === 'attached'
      ? resolution.output
      : undefined;
  };

  // Tag membership index mirroring Annotations/tagMembership.listTagsForNode:
  // address membership extends to its outputs, never to transactions.
  const tagIndex = new Map<string, string[]>();
  for (const tag of workspace.annotations.tags ?? [])
    for (const id of tag.nodeIds) {
      const names = tagIndex.get(id) ?? [];
      names.push(tag.name);
      tagIndex.set(id, names);
    }
  const addressTags = [...tagIndex.keys()].some((id) => id.startsWith('addr:'));
  const outputTags = (id: string, address?: string): string[] => [
    ...(tagIndex.get(id) ?? []),
    ...(addressTags && address ? (tagIndex.get(`addr:${canonicalAddress(address)}`) ?? []) : []),
  ];
  const labelOf = (id: string) => workspace.annotations.entities[id]?.label.trim() || undefined;

  const counterparties = createCounterpartyLookup(workspace);
  const sentLinks = new Map<string, (CounterpartyLink & WalletTransactionSubject)[]>();
  for (const link of workspace.counterparties?.links ?? [])
    if (link.kind === 'wallet-transaction' && link.direction === 'sent') {
      const links = sentLinks.get(link.transactionId) ?? [];
      links.push(link);
      sentLinks.set(link.transactionId, links);
    }
  const partyName = (id: string) => labelOf(`party:${id}`) ?? 'Unnamed counterparty';
  const entityLinks = (workspace.counterparties?.links ?? []).some(
    (link) => link.kind === 'entity',
  );
  const entityParties = (ids: Iterable<string | undefined>) => {
    const result: string[] = [];
    if (!entityLinks) return result;
    for (const id of ids)
      if (id) for (const party of counterparties.forEntity(id)) result.push(party.id);
    return result;
  };
  // Senders named by entity links on non-wallet input outputs/addresses (Review's "related" sources).
  const inputEntityIds = (input: Facts['foreignInputs'][number]) => {
    if (!entityLinks) return [];
    const address = addressOf(input.output);
    return [input.id, address ? `addr:${canonicalAddress(address)}` : undefined];
  };
  const foreignInputParties = (foreignInputs: Facts['foreignInputs']) =>
    entityParties(foreignInputs.flatMap(inputEntityIds));
  const receivedPartiesOf = (txid: string, output: OwnOutput) => [
    ...counterparties
      .forRelationship({
        transactionId: txid,
        direction: 'received',
        walletOutputIds: [output.id],
      })
      .map((party) => party.id),
    ...entityParties([
      output.id,
      output.address ? `addr:${canonicalAddress(output.address)}` : undefined,
    ]),
  ];
  // Recipients of external outputs: anchored payment links (with optional output scope)
  // plus reusable entity links on the output or its address.
  const recipientsOf = (txid: string, ownInputIds: ReadonlySet<string>) => {
    const links = (sentLinks.get(txid) ?? []).filter((link) =>
      link.walletOutputIds.some((id) => ownInputIds.has(id)),
    );
    return (output: { id: string; address?: string }) =>
      sortedUnique([
        ...links
          .filter((link) => !link.outputIds || link.outputIds.includes(output.id))
          .map((link) => link.counterpartyId),
        ...entityParties([
          output.id,
          output.address ? `addr:${canonicalAddress(output.address)}` : undefined,
        ]),
      ]);
  };

  // Sources registry. Internally sources are integer indexes in order of first appearance,
  // which keeps the set unions of large consolidation histories cheap.
  type SourceDraft = Omit<
    ProvenanceSource,
    'reachedRecipientIds' | 'depositedOwnAccountIds' | 'unassignedOutflowCount'
  >;
  const registry: SourceDraft[] = [];
  const registryIndex = new Map<string, number>();
  const addSource = (source: SourceDraft) => {
    let index = registryIndex.get(source.id);
    if (index === undefined) {
      index = registry.length;
      registry.push(source);
      registryIndex.set(source.id, index);
    }
    return index;
  };
  const partySource = (counterpartyId: string) => {
    const id = `party:${counterpartyId}`;
    return (
      registryIndex.get(id) ??
      addSource({
        id,
        kind: 'counterparty',
        name: partyName(counterpartyId),
        counterpartyId,
        tags: sortedUnique(tagIndex.get(id) ?? []),
      })
    );
  };
  const missingSource = () =>
    addSource({
      id: MISSING_SOURCE_ID,
      kind: 'missing-data',
      name: 'Unknown (missing data)',
      tags: EMPTY,
    });
  const idsOfIndexes = (indexes: readonly number[]): readonly string[] =>
    indexes.length ? indexes.map((index) => registry[index].id) : EMPTY;
  const profileIds = new WeakMap<Profile, readonly string[]>();
  const idsOf = (value: Profile) => {
    let ids = profileIds.get(value);
    if (!ids) profileIds.set(value, (ids = idsOfIndexes(value.sources)));
    return ids;
  };

  const build = (
    sourceIds: readonly number[],
    tags: readonly string[],
    unclassified: boolean,
    incomplete: boolean,
  ): Profile => {
    let kyc = false;
    let noKyc = false;
    for (const tag of tags) {
      const kind = classifyProvenanceTag(tag);
      if (kind === 'kyc') kyc = true;
      else if (kind === 'noKyc') noKyc = true;
    }
    return Object.freeze({ sources: sourceIds, tags, kyc, noKyc, unclassified, incomplete });
  };
  const profile = (
    sourceIds: Iterable<number>,
    tagNames: Iterable<string>,
    unclassified: boolean,
    incomplete: boolean,
  ): Profile => build(sortedIndexes(sourceIds), sortedUnique(tagNames), unclassified, incomplete);
  // Linear merges of sorted sets. A result equal to an existing part reuses that part, so
  // coins that move without gaining provenance share one profile object.
  const union = (parts: readonly Profile[], extraTags: readonly string[] = EMPTY): Profile => {
    if (parts.length === 0) return profile(NO_SOURCES, extraTags, true, false);
    let sourceIds = parts[0].sources;
    let tags = parts[0].tags;
    let unclassified = false;
    let incomplete = false;
    for (const part of parts) {
      sourceIds = mergeSorted(sourceIds, part.sources);
      tags = mergeSorted(tags, part.tags);
      unclassified ||= part.unclassified;
      incomplete ||= part.incomplete;
    }
    if (extraTags.length) tags = mergeSorted(tags, sortedUnique(extraTags));
    const same = parts.find(
      (part) =>
        part.sources === sourceIds &&
        part.tags === tags &&
        part.unclassified === unclassified &&
        part.incomplete === incomplete,
    );
    return same ?? build(sourceIds, tags, unclassified, incomplete);
  };
  const tagsOfSources = (indexes: readonly number[]) =>
    indexes.flatMap((index) => registry[index].tags);
  const isClassified = (tags: readonly string[]) => tags.some((tag) => classifyProvenanceTag(tag));

  // Facts for wallet-related transactions.
  const facts = new Map<string, Facts>();
  const spentBy = new Map<string, string>();
  for (const [txid, transaction] of loaded) {
    const coinbase =
      transaction.vin.length > 0 && transaction.vin.every((input) => input.coinbase !== undefined);
    const ownInputs: OwnInput[] = [];
    const foreignInputs: Facts['foreignInputs'] = [];
    let unknownInputCount = 0;
    const seenInputs = new Set<string>();
    for (const input of transaction.vin) {
      if (input.coinbase !== undefined) continue;
      const parent = canonicalTransactionId(input.txid);
      if (!parent || !validOutputIndex(input.vout)) {
        unknownInputCount++;
        continue;
      }
      const id = outpointReference(parent, input.vout);
      if (seenInputs.has(id)) continue;
      seenInputs.add(id);
      if (!spentBy.has(id)) spentBy.set(id, txid);
      const resolution = prevouts.get(`${parent}:${input.vout}`);
      if (resolution?.status !== 'loaded' && resolution?.status !== 'attached') {
        unknownInputCount++;
        continue;
      }
      const walletIds = walletsByScript.get(hashOf(resolution.output) ?? '');
      if (walletIds) ownInputs.push({ id, parent, walletIds });
      else foreignInputs.push({ id, output: resolution.output });
    }
    const ownOutputs: OwnOutput[] = [];
    const externalOutputs: Facts['externalOutputs'] = [];
    const seenOutputs = new Set<number>();
    for (const output of transaction.vout) {
      if (!validOutputIndex(output.n) || seenOutputs.has(output.n)) continue;
      seenOutputs.add(output.n);
      const id = outpointReference(txid, output.n);
      const valueSats = Number.isFinite(output.value) ? sats(output.value) : 0;
      const scripthash = hashOf(output);
      const walletIds = scripthash ? walletsByScript.get(scripthash) : undefined;
      if (walletIds && scripthash)
        ownOutputs.push({
          id,
          vout: output.n,
          scripthash,
          walletIds,
          address: addressOf(output),
          valueSats,
        });
      // Non-wallet outputs matter only when wallet inputs fund them.
      else if (ownInputs.length)
        externalOutputs.push({
          id,
          vout: output.n,
          address: addressOf(output),
          valueSats,
          payable: valueSats > 0 && !isOpReturn(output.scriptPubKey.hex),
        });
    }
    if (!ownInputs.length && !ownOutputs.length) continue;
    facts.set(txid, {
      txid,
      transaction,
      coinbase,
      ownInputs,
      foreignInputs,
      unknownInputCount,
      ownOutputs,
      externalOutputs,
    });
  }

  const outputProfiles = new Map<string, Profile>();
  // Own-account pools and confirmed links add ordering edges: a bridged inflow is derived
  // after the outflows it inherits from.
  const bridgePlan = planBridges({
    ownAccountIds: new Set(
      (workspace.counterparties?.definitions ?? [])
        .filter((party) => party.rampKind === 'own-account')
        .map((party) => party.id),
    ),
    links: workspace.annotations.bridges ?? [],
    transactions: function* () {
      for (const fact of facts.values()) {
        const recipientsFor = recipientsOf(
          fact.txid,
          new Set(fact.ownInputs.map((input) => input.id)),
        );
        yield {
          txid: fact.txid,
          rank: placement(fact.transaction).rank,
          payments: fact.ownInputs.length
            ? fact.externalOutputs
                .filter((output) => output.payable)
                .map((output) => ({ outputId: output.id, recipientIds: recipientsFor(output) }))
            : [],
          parents: fact.ownInputs.map((input) => input.parent),
          senderIds: fact.ownInputs.length
            ? []
            : [
                ...new Set([
                  ...fact.ownOutputs.flatMap((output) => receivedPartiesOf(fact.txid, output)),
                  ...foreignInputParties(fact.foreignInputs),
                ]),
              ],
        };
      }
    },
  });
  const bridging = createBridgeResolver(bridgePlan, {
    union: (parts) => union(parts),
    missing: () => profile([missingSource()], EMPTY, true, true),
    kyc: (value) => value.kyc,
    noKyc: (value) => value.noKyc,
    sourceIds: (parts) => idsOfIndexes(sortedIndexes(parts.flatMap((part) => part.sources))),
    output: (id) => outputProfiles.get(id),
  });
  // A bridged inflow's senders pass value through: they add their own tags and appear as
  // sources, but leave it unclassified only when nothing is inherited, or when an ordinary
  // (not own-account) sender is unclassified as well.
  const bridgedInflowProfile = (
    output: OwnOutput,
    parties: readonly string[],
    inherited: BridgeInheritance<Profile>,
    txTags: readonly string[],
    incomplete: boolean,
  ): Profile => {
    const sourceIds = parties.map(partySource);
    const tags = [...txTags, ...outputTags(output.id, output.address), ...tagsOfSources(sourceIds)];
    const opaque =
      inherited.kind === 'own-account' && parties.some((id) => !bridgePlan.isOwnAccount(id));
    const unclassified = !isClassified(tags) && (!inherited.parts.length || opaque);
    return union([
      profile(sourceIds, tags, unclassified, incomplete || inherited.incomplete),
      ...inherited.parts,
    ]);
  };
  const mergeBridge = (
    txid: string,
    previous: ProvenanceBridge | undefined,
    inherited: BridgeInheritance<Profile>,
  ): ProvenanceBridge => ({
    transactionId: txid,
    kind: inherited.kind,
    counterpartyIds: sortedUnique([
      ...(previous?.counterpartyIds ?? []),
      ...inherited.counterpartyIds,
    ]),
    ...(inherited.bridgeId ? { bridgeId: inherited.bridgeId, provider: inherited.provider } : {}),
    fundingTransactionIds: [
      ...new Set([...(previous?.fundingTransactionIds ?? []), ...inherited.fundingTransactionIds]),
    ],
    fundingOutputIds: [
      ...new Set([...(previous?.fundingOutputIds ?? []), ...inherited.fundingOutputIds]),
    ],
    incomplete: (previous?.incomplete ?? false) || inherited.incomplete,
    emptyPoolIds: sortedUnique([...(previous?.emptyPoolIds ?? []), ...inherited.emptyPoolIds]),
  });
  // A recipient is a KYC venue when it is tagged KYC itself, or when an inflow it sent is
  // classified KYC directly (on the transaction, the received output or its address).
  const isKycTag = (name: string) => classifyProvenanceTag(name) === 'kyc';
  const kycVenues = new Set<string>();
  if (tagIndex.size)
    for (const fact of facts.values()) {
      if (fact.ownInputs.length) continue;
      const txTags = tagIndex.get(`tx:${fact.txid}`) ?? EMPTY;
      let inputParties: string[] | undefined;
      for (const output of fact.ownOutputs) {
        if (!txTags.some(isKycTag) && !outputTags(output.id, output.address).some(isKycTag))
          continue;
        inputParties ??= foreignInputParties(fact.foreignInputs);
        for (const party of [...receivedPartiesOf(fact.txid, output), ...inputParties])
          kycVenues.add(party);
      }
    }
  const partyIsKyc = (id: string) =>
    kycVenues.has(id) || (tagIndex.get(`party:${id}`) ?? []).some(isKycTag);
  const parentsOf = (node: Facts): readonly string[] => {
    const parents = node.ownInputs.map((input) => input.parent);
    const extra = bridgePlan.dependencies(node.txid);
    return extra.length ? [...parents, ...extra] : parents;
  };

  // Deterministic order: block height (mempool, then unknown last), txid; parents before children.
  const base = [...facts.values()].sort(
    (a, b) =>
      placement(a.transaction).rank - placement(b.transaction).rank || a.txid.localeCompare(b.txid),
  );
  const order: Facts[] = [];
  const state = new Map<string, 1 | 2>();
  for (const root of base) {
    if (state.has(root.txid)) continue;
    const stack: { node: Facts; parents: readonly string[]; next: number }[] = [
      { node: root, parents: parentsOf(root), next: 0 },
    ];
    state.set(root.txid, 1);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (frame.next < frame.parents.length) {
        const parent = facts.get(frame.parents[frame.next++]);
        // A visiting parent indicates a cycle; it is skipped and resolved as missing data.
        if (parent && !state.has(parent.txid)) {
          state.set(parent.txid, 1);
          stack.push({ node: parent, parents: parentsOf(parent), next: 0 });
        }
        continue;
      }
      stack.pop();
      state.set(frame.node.txid, 2);
      order.push(frame.node);
    }
  }

  const outputScripts = new Map<string, string>();
  const outputs = new Map<string, OutputProvenance>();
  const transactions = new Map<string, TransactionProvenance>();
  const contaminationEvents: ContaminationEvent[] = [];
  const disclosureEvents: DisclosureEvent[] = [];
  const bridges = new Map<string, ProvenanceBridge>();
  const inflows: InflowWorkItem[] = [];
  const outflows: OutflowWorkItem[] = [];
  // Outflow funding grouped by the funding profile; expanded per source once at the end.
  const funding = new Map<
    Profile,
    { recipients: Set<string>; deposits: Set<string>; unassigned: number }
  >();

  const fundingFor = (value: Profile) => {
    let entry = funding.get(value);
    if (!entry)
      funding.set(value, (entry = { recipients: new Set(), deposits: new Set(), unassigned: 0 }));
    return entry;
  };

  for (const fact of order) {
    const { txid, transaction, ownInputs, ownOutputs } = fact;
    const where = placement(transaction);
    const txTags = tagIndex.get(`tx:${txid}`) ?? EMPTY;
    const inputWalletIds = sortedUnique(ownInputs.flatMap((input) => input.walletIds));
    const outputWalletIds = sortedUnique(ownOutputs.flatMap((output) => output.walletIds));
    const ownInputIds = new Set(ownInputs.map((input) => input.id));
    const coinJoinKind =
      ownInputs.length > 0 && fact.foreignInputs.length > 0
        ? detectTransactionCoinJoin(transaction, network, previousOutputOf)
        : undefined;
    const likelyCoinJoin = coinJoinKind !== undefined;
    const inputParties = foreignInputParties(fact.foreignInputs);
    const receivedParties = (output: OwnOutput) => receivedPartiesOf(txid, output);

    let kind: ProvenanceTransactionKind;
    let senderSourceIds: readonly string[];
    let assignedSenderIds: readonly string[] = EMPTY;
    let txIncomplete = fact.unknownInputCount > 0;
    let inputUnion: Profile | undefined;
    let fundingParts: readonly Profile[] = [];

    if (!ownInputs.length) {
      kind = 'inflow';
      const assigned: string[] = [];
      const missingSender: string[] = [];
      let missingClassification = false;
      let bridged: ProvenanceBridge | undefined;
      for (const output of ownOutputs) {
        const parties = [...new Set([...receivedParties(output), ...inputParties])];
        assigned.push(...parties);
        const inherited = bridging.inherit(txid, where.rank, parties);
        if (inherited) {
          const derived = bridgedInflowProfile(output, parties, inherited, txTags, txIncomplete);
          if (!derived.kyc && !derived.noKyc) missingClassification = true;
          outputProfiles.set(output.id, derived);
          bridged = mergeBridge(txid, bridged, inherited);
          if (inherited.merge)
            contaminationEvents.push({
              transactionId: txid,
              height: where.height,
              walletIds: outputWalletIds,
              ...inherited.merge,
              bridge: {
                kind: inherited.kind,
                counterpartyIds: inherited.counterpartyIds,
                ...(inherited.bridgeId ? { bridgeId: inherited.bridgeId } : {}),
              },
            });
          continue;
        }
        let sourceIds: number[];
        if (parties.length) sourceIds = parties.map(partySource);
        else {
          missingSender.push(output.id);
          const label = labelOf(output.id) ?? labelOf(`tx:${txid}`);
          sourceIds = [
            label
              ? addSource({
                  id: `label:${label.toLowerCase()}`,
                  kind: 'label',
                  name: label,
                  tags: EMPTY,
                })
              : addSource({
                  id: `unlabeled:${txid}:${output.vout}`,
                  kind: 'unlabeled-inflow',
                  name: `Unlabelled inflow ${shortTransaction(txid)}:${output.vout}`,
                  transactionId: txid,
                  outputId: output.id,
                  tags: EMPTY,
                }),
          ];
        }
        const tags = [
          ...txTags,
          ...outputTags(output.id, output.address),
          ...tagsOfSources(sourceIds),
        ];
        const classified = isClassified(tags);
        if (!classified) missingClassification = true;
        outputProfiles.set(output.id, profile(sourceIds, tags, !classified, txIncomplete));
      }
      assignedSenderIds = sortedUnique(assigned);
      senderSourceIds = idsOfIndexes(
        sortedIndexes(ownOutputs.flatMap((output) => outputProfiles.get(output.id)!.sources)),
      );
      if (bridged) bridges.set(txid, bridged);
      // A linked inflow is explained by its link unless the link cannot be resolved and leaves
      // it unclassified; a pooled one still needs a class when the pool and its sender leave it
      // unclassified.
      const linkExplains =
        bridged?.kind === 'link' && !(bridged.incomplete && missingClassification);
      if (!fact.coinbase && !linkExplains && (missingSender.length || missingClassification))
        inflows.push({
          transactionId: txid,
          height: where.height,
          walletIds: outputWalletIds,
          ownOutputIds: ownOutputs.map((output) => output.id),
          valueSats: ownOutputs.reduce((sum, output) => sum + output.valueSats, 0),
          missingSender: missingSender.length > 0,
          outputsMissingSender: missingSender,
          missingClassification,
          subjects: provenanceSubjects(txid, 'received', ownOutputs),
        });
    } else {
      kind = fact.foreignInputs.length
        ? 'mixed'
        : fact.externalOutputs.length
          ? 'outflow'
          : 'internal';
      const parts: Profile[] = [];
      const inputProfiles: { id: string; profile: Profile }[] = [];
      for (const input of ownInputs) {
        let inherited = outputProfiles.get(input.id);
        if (!inherited) {
          // Funding output not loaded or not yet derived (defensive cycle handling).
          inherited = profile([missingSource()], EMPTY, true, true);
          txIncomplete = true;
        }
        parts.push(inherited);
        inputProfiles.push({ id: input.id, profile: inherited });
      }
      if (fact.foreignInputs.length) {
        const received = ownOutputs.flatMap((output) => receivedParties(output));
        const parties = [...new Set([...received, ...inputParties])];
        assignedSenderIds = sortedUnique(parties);
        // Entity links name the owner of one outside input each. A sender assigned to the
        // wallet side covers every outside input, except in a likely CoinJoin, where the other
        // participants stay unknown whatever the user calls the transaction.
        const covered =
          (!likelyCoinJoin && received.length > 0) ||
          fact.foreignInputs.every((input) => entityParties(inputEntityIds(input)).length > 0);
        if (parties.length) {
          const sourceIds = parties.map(partySource);
          const tags = tagsOfSources(sourceIds);
          parts.push(profile(sourceIds, tags, !isClassified(tags), false));
        }
        if (!covered) {
          const outsideId = addSource({
            id: `outside:${txid}`,
            kind: 'outside-inputs',
            name: `Coins from people outside your wallets (${shortTransaction(txid)})`,
            transactionId: txid,
            likelyCoinJoin,
            tags: EMPTY,
          });
          parts.push(profile([outsideId], EMPTY, true, false));
        }
      }
      if (fact.unknownInputCount) parts.push(profile([missingSource()], EMPTY, true, true));
      inputUnion = union(parts);
      fundingParts = parts;
      bridging.record(txid, inputUnion);
      senderSourceIds = idsOf(inputUnion);
      for (const output of ownOutputs)
        outputProfiles.set(
          output.id,
          union([inputUnion], [...txTags, ...outputTags(output.id, output.address)]),
        );

      if (inputUnion.kyc && inputUnion.noKyc && !parts.some((part) => part.kyc && part.noKyc)) {
        const kycInputs = inputProfiles.filter((entry) => entry.profile.kyc);
        const noKycInputs = inputProfiles.filter((entry) => entry.profile.noKyc);
        contaminationEvents.push({
          transactionId: txid,
          height: where.height,
          walletIds: sortedUnique([...inputWalletIds, ...outputWalletIds]),
          kycSourceIds: idsOfIndexes(
            sortedIndexes(parts.filter((part) => part.kyc).flatMap((part) => part.sources)),
          ),
          noKycSourceIds: idsOfIndexes(
            sortedIndexes(parts.filter((part) => part.noKyc).flatMap((part) => part.sources)),
          ),
          kycInputIds: kycInputs.map((entry) => entry.id),
          noKycInputIds: noKycInputs.map((entry) => entry.id),
        });
      } else if (!(inputUnion.kyc && inputUnion.noKyc)) {
        // A KYC or noKYC tag on this transaction or on one of its wallet outputs adds the
        // other class to coins that carried only one: the merge happens here, by the tag.
        const tagged = ownOutputs.filter((output) => {
          const derived = outputProfiles.get(output.id)!;
          return derived.kyc && derived.noKyc;
        });
        if (tagged.length)
          contaminationEvents.push({
            transactionId: txid,
            height: where.height,
            walletIds: sortedUnique([...inputWalletIds, ...outputWalletIds]),
            kycSourceIds: idsOfIndexes(
              sortedIndexes(parts.filter((part) => part.kyc).flatMap((part) => part.sources)),
            ),
            noKycSourceIds: idsOfIndexes(
              sortedIndexes(parts.filter((part) => part.noKyc).flatMap((part) => part.sources)),
            ),
            kycInputIds: inputProfiles.filter((entry) => entry.profile.kyc).map((e) => e.id),
            noKycInputIds: inputProfiles.filter((entry) => entry.profile.noKyc).map((e) => e.id),
            taggedOutputIds: tagged.map((output) => output.id),
          });
      }
    }

    const recipientsFor = recipientsOf(txid, ownInputIds);
    const externalOutputs: ProvenanceExternalOutput[] = fact.externalOutputs.map((output) => {
      const recipientIds = ownInputs.length ? recipientsFor(output) : EMPTY;
      const bridged =
        !output.payable || !bridgePlan.active
          ? undefined
          : bridgePlan.linkOfOutput(output.id)
            ? 'link'
            : recipientIds.some(bridgePlan.isOwnAccount)
              ? 'own-account'
              : undefined;
      return {
        outputId: output.id,
        vout: output.vout,
        address: output.address,
        valueSats: output.valueSats,
        payable: output.payable,
        recipientIds,
        ...(bridged ? { bridged } : {}),
      };
    });
    if (inputUnion) {
      const missing: string[] = [];
      for (const output of externalOutputs) {
        if (!output.payable) continue;
        const entry = fundingFor(inputUnion);
        if (!output.recipientIds.length) {
          // Linked value comes back as an inflow: it needs no recipient.
          if (output.bridged) continue;
          missing.push(output.outputId);
          entry.unassigned++;
        } else
          for (const recipient of output.recipientIds)
            // A deposit into an own account is not a payment to a recipient.
            (bridgePlan.isOwnAccount(recipient) ? entry.deposits : entry.recipients).add(recipient);
      }
      if (missing.length)
        outflows.push({
          transactionId: txid,
          height: where.height,
          walletIds: inputWalletIds,
          outputIds: missing,
          valueSats: externalOutputs
            .filter((output) => missing.includes(output.outputId))
            .reduce((sum, output) => sum + output.valueSats, 0),
          collaborative: kind === 'mixed',
          subjects: provenanceSubjects(txid, 'sent', ownInputs),
        });
      if (inputUnion.noKyc) {
        const disclosed = externalOutputs.filter(
          (output) => output.payable && output.recipientIds.some(partyIsKyc),
        );
        if (disclosed.length)
          disclosureEvents.push({
            transactionId: txid,
            height: where.height,
            walletIds: inputWalletIds,
            counterpartyIds: sortedUnique(
              disclosed.flatMap((output) => output.recipientIds.filter(partyIsKyc)),
            ),
            outputIds: disclosed.map((output) => output.outputId),
            noKycSourceIds: idsOfIndexes(
              sortedIndexes(
                fundingParts.filter((part) => part.noKyc).flatMap((part) => part.sources),
              ),
            ),
          });
      }
    }

    for (const output of ownOutputs) {
      outputScripts.set(output.id, output.scripthash);
      const derived = outputProfiles.get(output.id)!;
      txIncomplete ||= derived.incomplete;
      outputs.set(output.id, {
        outputId: output.id,
        transactionId: txid,
        vout: output.vout,
        walletIds: output.walletIds,
        address: output.address,
        valueSats: output.valueSats,
        sourceIds: idsOf(derived),
        tags: derived.tags,
        status: provenanceStatus(derived),
        kyc: derived.kyc,
        noKyc: derived.noKyc,
        unclassified: derived.unclassified,
        incomplete: derived.incomplete,
        spentBy: spentBy.get(output.id),
      });
    }
    transactions.set(txid, {
      transactionId: txid,
      kind,
      height: where.height,
      mempool: where.mempool,
      coinbase: fact.coinbase,
      inputWalletIds,
      outputWalletIds,
      ownInputIds: ownInputs.map((input) => input.id),
      ownOutputIds: ownOutputs.map((output) => output.id),
      foreignInputIds: fact.foreignInputs.map((input) => input.id),
      unknownInputCount: fact.unknownInputCount,
      externalOutputs,
      senderSourceIds,
      assignedSenderIds,
      recipientIds: sortedUnique(externalOutputs.flatMap((output) => output.recipientIds)),
      likelyCoinJoin,
      ...(coinJoinKind ? { coinJoinKind } : {}),
      incomplete: txIncomplete,
    });
  }

  // Current coins: saved coin checks reconciled against loaded spenders (Wallets' rule),
  // plus loaded wallet outputs with no loaded spender whose spend state is not observed.
  const coins: ProvenanceCoin[] = [];
  const coinIds = new Set<string>();
  const observedUnspent = new Map<
    string,
    {
      checkedAt: string;
      scripthash: string;
      valueSats: number;
      address: string;
      walletIds: string[];
      height: number;
    }
  >();
  const walletsById = [...workspace.wallets.definitions].sort((a, b) => a.id.localeCompare(b.id));
  for (const wallet of walletsById) {
    const check = readWalletUtxoCheck(workspace, wallet);
    if (!check) continue;
    for (const record of reconcileWalletUtxos(check.records, loaded, network).current) {
      const id = outpointReference(record.txid, record.vout);
      const checkedAt =
        workspace.chainData.addressUtxos?.[record.address]?.checkedAt ?? check.checkedAt;
      const existing = observedUnspent.get(id);
      if (existing) {
        if (!existing.walletIds.includes(wallet.id)) existing.walletIds.push(wallet.id);
        continue;
      }
      observedUnspent.set(id, {
        checkedAt,
        scripthash: record.scripthash,
        valueSats: record.valueSats,
        address: record.address,
        walletIds: [wallet.id],
        height: record.height,
      });
    }
  }
  const coinRow = (
    id: string,
    derived: Profile,
    base: Pick<OutputProvenance, 'transactionId' | 'vout' | 'walletIds' | 'address' | 'valueSats'>,
    spendState: ProvenanceCoin['spendState'],
    checkedAt?: string,
  ): ProvenanceCoin => ({
    outputId: id,
    ...base,
    sourceIds: idsOf(derived),
    tags: derived.tags,
    status: provenanceStatus(derived),
    kyc: derived.kyc,
    noKyc: derived.noKyc,
    unclassified: derived.unclassified,
    incomplete: derived.incomplete,
    spendState,
    ...(checkedAt ? { checkedAt } : {}),
  });
  for (const output of outputs.values()) {
    if (output.spentBy) continue;
    const observed = observedUnspent.get(output.outputId);
    const derived = outputProfiles.get(output.outputId)!;
    if (observed) {
      coins.push(coinRow(output.outputId, derived, output, 'unspent-at-check', observed.checkedAt));
      coinIds.add(output.outputId);
      continue;
    }
    // A check of this address made after the output confirmed that does not list it means the
    // output is no longer current. Without such a check the spend state stays unknown.
    const walletAddress = walletAddressByScript.get(outputScripts.get(output.outputId)!);
    const observation = walletAddress
      ? workspace.chainData.addressUtxos?.[walletAddress]
      : undefined;
    const time = loaded.get(output.transactionId)?.status?.blocktime;
    if (
      observation?.network === network &&
      time !== undefined &&
      Date.parse(observation.checkedAt) > time * 1000
    )
      continue;
    coins.push(coinRow(output.outputId, derived, output, 'unknown'));
    coinIds.add(output.outputId);
  }
  const unloadedCoins = [...observedUnspent].filter(([id]) => !coinIds.has(id));
  unloadedCoins.sort(
    ([a, x], [b, y]) =>
      (x.height || Number.MAX_SAFE_INTEGER) - (y.height || Number.MAX_SAFE_INTEGER) ||
      a.localeCompare(b),
  );
  for (const [id, observed] of unloadedCoins) {
    if (outputs.has(id)) continue;
    const match = /^out:([0-9a-f]{64}):(\d+)$/.exec(id)!;
    coins.push(
      coinRow(
        id,
        profile([missingSource()], EMPTY, true, true),
        {
          transactionId: match[1],
          vout: Number(match[2]),
          walletIds: observed.walletIds,
          address: observed.address,
          valueSats: observed.valueSats,
        },
        'unspent-at-check',
        observed.checkedAt,
      ),
    );
  }

  const reached: (Set<string> | undefined)[] = [];
  const deposited: (Set<string> | undefined)[] = [];
  const unassigned: number[] = [];
  const recipientSources = new Map<string, Set<number>>();
  const depositSources = new Map<string, Set<number>>();
  const collect = (
    parties: ReadonlySet<string>,
    index: number,
    forward: (Set<string> | undefined)[],
    back: Map<string, Set<number>>,
  ) => {
    if (!parties.size) return;
    const set = (forward[index] ??= new Set());
    for (const party of parties) {
      set.add(party);
      let sources = back.get(party);
      if (!sources) back.set(party, (sources = new Set()));
      sources.add(index);
    }
  };
  for (const [value, entry] of funding)
    for (const index of value.sources) {
      collect(entry.recipients, index, reached, recipientSources);
      collect(entry.deposits, index, deposited, depositSources);
      if (entry.unassigned) unassigned[index] = (unassigned[index] ?? 0) + entry.unassigned;
    }
  const finalSources = new Map<string, ProvenanceSource>();
  registry.forEach((source, index) =>
    finalSources.set(source.id, {
      ...source,
      reachedRecipientIds: sortedUnique(reached[index] ?? []),
      depositedOwnAccountIds: sortedUnique(deposited[index] ?? []),
      unassignedOutflowCount: unassigned[index] ?? 0,
    }),
  );
  const reverse = (back: Map<string, Set<number>>) => {
    const parties = new Map<string, ProvenanceRecipient>();
    for (const id of [...back.keys()].sort())
      parties.set(id, {
        counterpartyId: id,
        name: partyName(id),
        sourceIds: idsOfIndexes(sortedIndexes(back.get(id)!)),
      });
    return parties;
  };

  return {
    network,
    sources: finalSources,
    outputs,
    transactions,
    recipients: reverse(recipientSources),
    deposits: reverse(depositSources),
    contaminationEvents,
    disclosureEvents,
    bridges,
    worklists: { inflows, outflows },
    coins,
    incomplete:
      [...outputs.values()].some((output) => output.incomplete) ||
      coins.some((coin) => coin.incomplete),
  };
}

export function provenanceStatus(
  value: Pick<Profile, 'kyc' | 'noKyc' | 'unclassified'>,
): ProvenanceStatus {
  if (value.kyc && value.noKyc) return 'mixed';
  if (value.kyc) return value.unclassified ? 'kyc+unknown' : 'kyc';
  if (value.noKyc) return value.unclassified ? 'nokyc+unknown' : 'nokyc';
  return 'unknown';
}

/** Class of the coins a wallet transaction received (its own outputs) or spent (its wallet
 * inputs), combined like a consolidation. A spent coin missing from the result counts as
 * unclassified. Undefined when the transaction has no such coins in the result. */
export function transactionProvenanceStatus(
  result: Pick<ProvenanceResult, 'transactions' | 'outputs'>,
  transactionId: string,
  direction: 'received' | 'sent',
): ProvenanceStatus | undefined {
  const transaction = result.transactions.get(transactionId);
  const ids = direction === 'received' ? transaction?.ownOutputIds : transaction?.ownInputIds;
  if (!ids?.length) return undefined;
  const combined = { kyc: false, noKyc: false, unclassified: false };
  for (const id of ids) {
    const output = result.outputs.get(id);
    combined.kyc ||= !!output?.kyc;
    combined.noKyc ||= !!output?.noKyc;
    combined.unclassified ||= !output || output.unclassified;
  }
  return provenanceStatus(combined);
}

export interface FundedOutflow {
  transactionId: string;
  output: ProvenanceExternalOutput;
}

/** Payable external outputs whose spending transaction carries `sourceId` among its derived
 * senders, in transaction order. Computed on demand for one selected source. */
export function listOutflowsFundedBy(
  result: Pick<ProvenanceResult, 'transactions'>,
  sourceId: string,
  options: { unassignedOnly?: boolean } = {},
): FundedOutflow[] {
  const funded: FundedOutflow[] = [];
  for (const transaction of result.transactions.values()) {
    if (!transaction.ownInputIds.length || !transaction.senderSourceIds.includes(sourceId))
      continue;
    for (const output of transaction.externalOutputs)
      if (output.payable && (!options.unassignedOnly || !output.recipientIds.length))
        funded.push({ transactionId: transaction.transactionId, output });
  }
  return funded;
}
