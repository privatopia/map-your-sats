import {
  isOpReturn,
  outputScriptAddress,
  outputScriptHash,
  outputScriptType,
  sats,
  type TxOutput,
} from '../../Bitcoin';
import { indexPreviousOutputs, type Transaction } from '../../ChainData';
import { detectTransactionCoinJoin } from '../../ChainData/coinJoin';
import { canonicalAddress } from '../entityReferences';
import { verifiedWalletAddresses } from '../Wallets/walletRecords';
import { canonicalTransactionId, validOutputIndex } from '../Wallets/walletRelationships';
import { ownWalletDecisionFor } from '../Annotations/ownWallets';
import type { Workspace } from '../workspace';
import { addConfirmedOwnWallets } from './unknownWallets';
import { activeTransactions } from './activeTransactions';
import { MAX_CONTEXT_HOPS } from './possibleOwnWalletsDeepSearchRecords';
import { bitcoinWalletViews } from '../Wallets/walletViews';

/**
 * Possible own wallets, Tier 0: transfers between known wallets through addresses outside them,
 * found in transactions already loaded in the workspace. Nothing is fetched and nothing is
 * stored; the result is a pure function of the snapshot and is recomputed on demand. Every
 * cluster is a hypothesis with its evidence, never proof of ownership.
 *
 * The deep search (`possibleOwnWalletsDeepSearch.ts`) supplies extra read-only context
 * transactions it fetched from the node. They take part exactly like loaded ones; a path that
 * passes one is marked as found by the deep search.
 */

/** Traversal limits. Transactions past a limit, or shaped like a CoinJoin, end a path. */
export const POSSIBLE_OWN_WALLET_LIMITS = Object.freeze({
  /** Intermediate addresses between two known wallets. */
  maxHops: 3,
  maxInputs: 20,
  maxOutputs: 10,
});

export type OwnWalletFactorId =
  | 'traced-inputs'
  | 'forwarded'
  | 'same-script-type'
  | 'fast'
  | 'outside-input'
  | 'outside-output'
  | 'payjoin-like'
  | 'unknown-input'
  | 'round-amount';

export interface OwnWalletFactor {
  id: OwnWalletFactorId;
  label: string;
  /** Contribution to the log-odds score. */
  logOdds: number;
}

/**
 * Log-odds weights. Without `forwarded` a path scores at most prior + same type + fast, below
 * 50%: a lone path rises above 50% only when everything it received moved on in full, and
 * traced inputs count only together with that. Value leaving the path to other outside
 * addresses, or a spend with your own inputs that also pays someone else, is what an ordinary
 * payment, a batch payout, a refund or a payjoin looks like, and weighs against.
 */
export const OWN_WALLET_SCORE = Object.freeze({
  prior: -1.5,
  'traced-inputs': 2,
  forwarded: 1.5,
  'same-script-type': 0.5,
  fast: 0.5,
  'outside-input': -3,
  'outside-output': -3,
  'payjoin-like': -3,
  'unknown-input': -0.5,
  'round-amount': -2,
} satisfies Record<OwnWalletFactorId | 'prior', number>);

const FACTOR_LABELS: Record<OwnWalletFactorId, string> = {
  'traced-inputs': 'Every input comes from your wallets',
  forwarded: 'Moved on in full (sweep or exact amount)',
  'same-script-type': 'Same address type as the sending wallet',
  fast: 'Moved on within 6 blocks',
  'outside-input': 'An outside input is spent along the way',
  'outside-output': 'Part of it went to other outside addresses',
  'payjoin-like': 'Spent with your coins to pay someone else, like a payjoin',
  'unknown-input': 'Some inputs along the way are not loaded',
  'round-amount': 'Round amount paid in',
};

/** A spend this many blocks after its funding counts as fast. */
const FAST_BLOCKS = 6;
/** Multiples of 0.001 BTC count as round. */
const ROUND_SATS = 100_000;
/** Value that may leave a forwarding spend (fees) while it still counts as moved on in full. */
const forwardingTolerance = (totalSats: number) => Math.max(1_000, Math.ceil(totalSats * 0.01));
/** Bound on paths kept for one snapshot; later paths are ignored. */
const MAX_PATHS = 10_000;

export interface PossibleOwnWalletHop {
  /** Canonical intermediate address. */
  address: string;
  fundingTxid: string;
  vout: number;
  valueSats: number;
  spendingTxid: string;
}

export interface PossibleOwnWalletPath {
  /** Sending wallet transaction, intermediate transactions, receiving wallet transaction. */
  transactionIds: readonly string[];
  /** Transactions on the path that only the deep search fetched; not loaded in the workspace. */
  contextTransactionIds: readonly string[];
  hops: readonly PossibleOwnWalletHop[];
  sourceWalletIds: readonly string[];
  destinationWalletIds: readonly string[];
  /** An outside input is spent somewhere along the path. */
  mixed: boolean;
}

export interface PossibleOwnWallet {
  /** Smallest canonical address: the key a decision is stored under. */
  id: string;
  /** Canonical addresses, sorted. */
  addresses: readonly string[];
  paths: readonly PossibleOwnWalletPath[];
  /** Every transaction on the paths, oldest first. */
  transactionIds: readonly string[];
  sourceWalletIds: readonly string[];
  destinationWalletIds: readonly string[];
  factors: readonly OwnWalletFactor[];
  logOdds: number;
  /** Logistic of `logOdds`, between 0 and 1. */
  score: number;
  mixed: boolean;
  /** Some path passes a transaction that only the deep search fetched. */
  foundByDeepSearch: boolean;
}

export interface PossibleOwnWalletResult {
  /** Undecided suggestions, highest score first. Rejected and confirmed clusters are left out. */
  clusters: readonly PossibleOwnWallet[];
  /** The best suggestion explaining a sending or receiving wallet transaction. */
  byTransaction: ReadonlyMap<string, PossibleOwnWallet>;
}

export type PossibleOwnWalletWorkspace = Pick<Workspace, 'network'> & {
  chainData: Pick<Workspace['chainData'], 'transactions'>;
  wallets: Pick<Workspace['wallets'], 'definitions' | 'multisig' | 'addressSets'>;
  annotations: Pick<Workspace['annotations'], 'ownWallets'>;
};

export interface PossibleOwnWalletOptions {
  /**
   * Read-only transactions fetched by the deep search, keyed by txid. Loaded transactions win
   * over context with the same txid. Context never changes how a path is scored.
   */
  context?: Readonly<Record<string, Transaction>>;
  /**
   * Intermediate addresses allowed on a path that passes a context transaction, so a deeper
   * search can report what it found. Paths through loaded transactions only keep
   * `POSSIBLE_OWN_WALLET_LIMITS.maxHops`.
   */
  maxContextHops?: number;
}

interface InputFact {
  outpoint: string;
  state: 'own' | 'foreign' | 'unknown';
  output?: TxOutput;
}

interface TxFact {
  txid: string;
  transaction: Transaction;
  inputs: InputFact[];
  ownInputWalletIds: string[];
  ownOutputWalletIds: string[];
  ownVouts: Set<number>;
  height?: number;
  mempool: boolean;
  rank: number;
  context: boolean;
}

interface PathDraft {
  chain: TxFact[];
  hops: PossibleOwnWalletHop[];
}

const EMPTY_RESULT: PossibleOwnWalletResult = Object.freeze({
  clusters: Object.freeze([]),
  byTransaction: new Map(),
});

const valueSats = (output: TxOutput) => (Number.isFinite(output.value) ? sats(output.value) : 0);
const unique = (values: Iterable<string>) => [...new Set(values)].sort();

/**
 * Scripthashes of every known wallet: workspace wallets by their verified addresses and
 * confirmed unknown wallets as `unknown:<id>`. Shared with the deep search, so both agree on
 * what counts as your own.
 */
export function knownWalletScripts(
  workspace: Pick<PossibleOwnWalletWorkspace, 'network' | 'wallets' | 'annotations'>,
): Map<string, string[]> {
  const network = workspace.network;
  const walletsByScript = new Map<string, string[]>();
  for (const wallet of bitcoinWalletViews(workspace.wallets))
    for (const address of verifiedWalletAddresses(wallet, network)) {
      const ids = walletsByScript.get(address.scripthash) ?? [];
      if (!ids.includes(wallet.id)) ids.push(wallet.id);
      walletsByScript.set(address.scripthash, ids);
    }
  addConfirmedOwnWallets(walletsByScript, new Map(), workspace.annotations.ownWallets, network);
  return walletsByScript;
}

/** Loaded transactions plus context transactions that are not loaded, keyed by txid. */
function withContext(
  loaded: Record<string, Transaction>,
  context: Readonly<Record<string, Transaction>> | undefined,
): { transactions: Record<string, Transaction>; contextIds: Set<string> } {
  const contextIds = new Set<string>();
  if (!context) return { transactions: loaded, contextIds };
  let transactions = loaded;
  for (const [txid, transaction] of Object.entries(context)) {
    if (loaded[txid] || transaction.txid !== txid) continue;
    if (transactions === loaded) transactions = { ...loaded };
    transactions[txid] = transaction;
    contextIds.add(txid);
  }
  return { transactions, contextIds };
}

export function findPossibleOwnWallets(
  workspace: PossibleOwnWalletWorkspace,
  options: PossibleOwnWalletOptions = {},
): PossibleOwnWalletResult {
  const network = workspace.network;
  const walletsByScript = knownWalletScripts(workspace);
  if (!walletsByScript.size) return EMPTY_RESULT;

  const { transactions: available, contextIds } = withContext(
    workspace.chainData.transactions,
    options.context,
  );
  const maxContextHops = contextIds.size
    ? Math.min(
        MAX_CONTEXT_HOPS,
        Math.max(POSSIBLE_OWN_WALLET_LIMITS.maxHops, options.maxContextHops ?? 0),
      )
    : POSSIBLE_OWN_WALLET_LIMITS.maxHops;
  // Replaced and conflicting spends are left out, as in computeProvenance.
  const loaded = activeTransactions({ chainData: { transactions: available } });
  const prevouts = indexPreviousOutputs({ network, transactions: available });
  const hashes = new Map<string, string | undefined>();
  const hashOf = (output: TxOutput): string | undefined => {
    const hex = output.scriptPubKey.hex?.toLowerCase();
    if (hex === undefined) return outputScriptHash(output, network);
    if (!hashes.has(hex)) hashes.set(hex, outputScriptHash(output, network));
    return hashes.get(hex);
  };
  const ownWalletsOf = (output: TxOutput) => walletsByScript.get(hashOf(output) ?? '');

  // Facts and the spender index for every loaded transaction.
  const facts = new Map<string, TxFact>();
  const spenders = new Map<string, string>();
  for (const [txid, transaction] of loaded) {
    const inputs: InputFact[] = [];
    const inputWallets = new Set<string>();
    for (const input of transaction.vin) {
      if (input.coinbase !== undefined) continue;
      const parent = canonicalTransactionId(input.txid);
      if (!parent || !validOutputIndex(input.vout)) {
        inputs.push({ outpoint: '', state: 'unknown' });
        continue;
      }
      const outpoint = `${parent}:${input.vout}`;
      if (!spenders.has(outpoint)) spenders.set(outpoint, txid);
      const resolution = prevouts.get(outpoint);
      if (resolution?.status !== 'loaded' && resolution?.status !== 'attached') {
        inputs.push({ outpoint, state: 'unknown' });
        continue;
      }
      const walletIds = ownWalletsOf(resolution.output);
      for (const id of walletIds ?? []) inputWallets.add(id);
      inputs.push({ outpoint, state: walletIds ? 'own' : 'foreign', output: resolution.output });
    }
    const outputWallets = new Set<string>();
    const ownVouts = new Set<number>();
    for (const output of transaction.vout) {
      const walletIds = ownWalletsOf(output);
      if (!walletIds) continue;
      ownVouts.add(output.n);
      for (const id of walletIds) outputWallets.add(id);
    }
    const height = transaction.status?.blockHeight;
    const mempool = transaction.status?.kind === 'mempool';
    const confirmed = Number.isSafeInteger(height) && height! >= 0 && !mempool;
    facts.set(txid, {
      txid,
      transaction,
      inputs,
      ownInputWalletIds: unique(inputWallets),
      ownOutputWalletIds: unique(outputWallets),
      ownVouts,
      height: confirmed ? height : undefined,
      mempool,
      rank: confirmed ? height! : mempool ? Number.MAX_SAFE_INTEGER - 1 : Number.MAX_SAFE_INTEGER,
      context: contextIds.has(txid),
    });
  }

  const coinJoins = new Map<string, boolean>();
  const withinLimits = (fact: TxFact) => {
    const { vin, vout } = fact.transaction;
    if (
      vin.length > POSSIBLE_OWN_WALLET_LIMITS.maxInputs ||
      vout.length > POSSIBLE_OWN_WALLET_LIMITS.maxOutputs
    )
      return false;
    let coinJoin = coinJoins.get(fact.txid);
    if (coinJoin === undefined) {
      coinJoin =
        detectTransactionCoinJoin(fact.transaction, network, (input) => {
          const parent = canonicalTransactionId(input.txid);
          const resolution = parent ? prevouts.get(`${parent}:${input.vout}`) : undefined;
          return resolution?.status === 'loaded' || resolution?.status === 'attached'
            ? resolution.output
            : undefined;
        }) !== undefined;
      coinJoins.set(fact.txid, coinJoin);
    }
    return !coinJoin;
  };
  const addresses = new Map<string, string | undefined>();
  const addressOf = (output: TxOutput) => {
    const key = output.scriptPubKey.hex?.toLowerCase() ?? JSON.stringify(output.scriptPubKey);
    if (!addresses.has(key)) {
      const address = outputScriptAddress(output, network);
      addresses.set(key, address ? canonicalAddress(address) : undefined);
    }
    return addresses.get(key);
  };
  /** Outputs that can carry value on to another address. */
  const forwardable = (fact: TxFact) =>
    fact.transaction.vout.filter(
      (output) =>
        validOutputIndex(output.n) &&
        !fact.ownVouts.has(output.n) &&
        !isOpReturn(output.scriptPubKey.hex) &&
        valueSats(output) > 0,
    );

  // Walk forward from every external output a known wallet paid, through loaded spenders only.
  const paths: PathDraft[] = [];
  const walk = (chain: TxFact[], hops: PossibleOwnWalletHop[]) => {
    if (paths.length >= MAX_PATHS) return;
    const last = hops[hops.length - 1];
    const spender = facts.get(spenders.get(`${last.fundingTxid}:${last.vout}`) ?? '');
    if (!spender || !withinLimits(spender)) return;
    last.spendingTxid = spender.txid;
    if (spender.ownInputWalletIds.length || spender.ownOutputWalletIds.length) {
      const complete = [...chain, spender];
      // Longer paths are only reported when the deep search supplied part of them.
      if (
        hops.length <= POSSIBLE_OWN_WALLET_LIMITS.maxHops ||
        complete.some((fact) => fact.context)
      )
        paths.push({ chain: complete, hops });
      return;
    }
    if (hops.length >= maxContextHops) return;
    for (const output of forwardable(spender)) {
      const address = addressOf(output);
      if (!address) continue;
      walk(
        [...chain, spender],
        [
          ...hops.map((hop) => ({ ...hop })),
          {
            address,
            fundingTxid: spender.txid,
            vout: output.n,
            valueSats: valueSats(output),
            spendingTxid: '',
          },
        ],
      );
    }
  };
  for (const fact of facts.values()) {
    if (!fact.ownInputWalletIds.length || !withinLimits(fact)) continue;
    for (const output of forwardable(fact)) {
      const address = addressOf(output);
      if (!address) continue;
      walk(
        [fact],
        [
          {
            address,
            fundingTxid: fact.txid,
            vout: output.n,
            valueSats: valueSats(output),
            spendingTxid: '',
          },
        ],
      );
    }
  }
  if (!paths.length) return EMPTY_RESULT;

  // Union-find over intermediate addresses. Co-spending in one transaction puts addresses in one
  // group. Forwarding along a path joins the next address to that group, unless addresses of
  // several groups forward into it: a shared downstream address, such as a service collecting
  // payments, says nothing about who owns the addresses that paid it.
  const parent = new Map<string, string>();
  const find = (address: string): string => {
    let root = address;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let node = address;
    while (parent.get(node) !== root) {
      const next = parent.get(node)!;
      parent.set(node, root);
      node = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    const x = find(a);
    const y = find(b);
    if (x !== y) parent.set(x < y ? y : x, x < y ? x : y);
  };
  const spentBy = new Map<string, string>();
  for (const path of paths)
    for (const hop of path.hops) {
      if (!parent.has(hop.address)) parent.set(hop.address, hop.address);
      const coSpent = spentBy.get(hop.spendingTxid);
      if (coSpent) union(coSpent, hop.address);
      else spentBy.set(hop.spendingTxid, hop.address);
    }
  const upstream = new Map<string, Set<string>>();
  for (const path of paths)
    for (let index = 1; index < path.hops.length; index++) {
      const from = find(path.hops[index - 1].address);
      const to = find(path.hops[index].address);
      if (from === to) continue;
      const sources = upstream.get(to) ?? new Set<string>();
      sources.add(from);
      upstream.set(to, sources);
    }
  const forwards = [...upstream].filter(([, sources]) => sources.size === 1);
  for (const [to, sources] of forwards) union([...sources][0], to);
  const grouped = new Map<string, PathDraft[]>();
  for (const path of paths) {
    const root = find(path.hops[0].address);
    const group = grouped.get(root) ?? [];
    group.push(path);
    grouped.set(root, group);
  }

  // Receipts of cluster addresses, to tell whether everything they received is traced.
  const memberByHash = new Map<string, string>();
  for (const path of paths)
    for (const hop of path.hops) {
      const funding = facts.get(hop.fundingTxid)!.transaction;
      const hash = hashOf(funding.vout.find((output) => output.n === hop.vout)!);
      if (hash) memberByHash.set(hash, hop.address);
    }
  const receipts = new Map<string, number>();
  for (const fact of facts.values())
    for (const output of fact.transaction.vout) {
      if (fact.ownVouts.has(output.n)) continue;
      const address = memberByHash.get(hashOf(output) ?? '');
      if (address) receipts.set(address, (receipts.get(address) ?? 0) + 1);
    }

  const decisions = workspace.annotations.ownWallets;
  const clusters: PossibleOwnWallet[] = [];
  for (const [root, group] of grouped) {
    // A path may pass a shared downstream address of another group; it is shown on the path
    // but is not a member, so suggestions never overlap.
    const members = unique(
      group.flatMap((path) =>
        path.hops.flatMap((hop) => (find(hop.address) === root ? [hop.address] : [])),
      ),
    );
    if (ownWalletDecisionFor(decisions, members)) continue;
    clusters.push(scoreCluster(group, members));
  }
  clusters.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const byTransaction = new Map<string, PossibleOwnWallet>();
  for (const cluster of clusters)
    for (const path of cluster.paths)
      for (const txid of [path.transactionIds[0], path.transactionIds.at(-1)!])
        if (!byTransaction.has(txid)) byTransaction.set(txid, cluster);
  return { clusters, byTransaction };

  function scoreCluster(group: PathDraft[], members: string[]): PossibleOwnWallet {
    const traced = new Set<string>();
    const hopCount = new Map<string, number>();
    for (const path of group)
      for (const hop of path.hops) {
        const outpoint = `${hop.fundingTxid}:${hop.vout}`;
        if (!traced.has(outpoint)) {
          traced.add(outpoint);
          hopCount.set(hop.address, (hopCount.get(hop.address) ?? 0) + 1);
        }
      }
    const inputState = (fact: TxFact) => {
      let foreign = false;
      let unknown = false;
      for (const input of fact.inputs) {
        if (input.state === 'own' || traced.has(input.outpoint)) continue;
        if (input.state === 'foreign') foreign = true;
        else unknown = true;
      }
      return { foreign, unknown };
    };
    let foreign = false;
    let unknown = false;
    const pathMixed = group.map((path) => {
      let mixed = false;
      for (const fact of path.chain) {
        const state = inputState(fact);
        mixed ||= state.foreign;
        unknown ||= state.unknown;
      }
      foreign ||= mixed;
      return mixed;
    });
    // An address that received more than the traced payments got value from elsewhere too.
    const outsideReceipts = [...hopCount].some(
      ([address, count]) => (receipts.get(address) ?? 0) > count,
    );

    const spends = new Map<string, TxFact>();
    let fast = true;
    let sameType = true;
    let round = false;
    let leaked = false;
    let payjoin = false;
    for (const path of group) {
      const sourceTypes = new Set(
        path.chain[0].inputs.flatMap((input) =>
          input.state === 'own' && input.output ? [outputScriptType(input.output)] : [],
        ),
      );
      path.hops.forEach((hop, index) => {
        const funding = path.chain[index];
        const spending = path.chain[index + 1];
        spends.set(spending.txid, spending);
        const output = funding.transaction.vout.find((entry) => entry.n === hop.vout)!;
        if (!sourceTypes.has(outputScriptType(output))) sameType = false;
        if (hop.valueSats >= ROUND_SATS && hop.valueSats % ROUND_SATS === 0) round = true;
        const quick =
          spending.mempool ||
          (funding.height !== undefined &&
            spending.height !== undefined &&
            spending.height - funding.height <= FAST_BLOCKS);
        if (!quick) fast = false;
      });
    }
    for (const spending of spends.values()) {
      let total = 0;
      let onward = 0;
      for (const output of spending.transaction.vout) {
        const value = valueSats(output);
        total += value;
        if (spending.ownVouts.has(output.n) || traced.has(`${spending.txid}:${output.n}`))
          onward += value;
      }
      if (total - onward <= forwardingTolerance(total)) continue;
      // Value left the path: paid on to someone else, or, by a spend with your own inputs,
      // together with your coins like a payjoin.
      if (spending.ownInputWalletIds.length) payjoin = true;
      else leaked = true;
    }
    const forwarded = !leaked && !payjoin;

    const factors: OwnWalletFactor[] = [];
    const add = (id: OwnWalletFactorId) =>
      factors.push({ id, label: FACTOR_LABELS[id], logOdds: OWN_WALLET_SCORE[id] });
    if (forwarded && !foreign && !unknown && !outsideReceipts) add('traced-inputs');
    if (forwarded) add('forwarded');
    if (sameType) add('same-script-type');
    if (fast) add('fast');
    if (foreign) add('outside-input');
    if (leaked) add('outside-output');
    if (payjoin) add('payjoin-like');
    if (unknown) add('unknown-input');
    if (round) add('round-amount');
    const logOdds = factors.reduce((sum, factor) => sum + factor.logOdds, OWN_WALLET_SCORE.prior);

    const order = new Map<string, TxFact>();
    for (const path of group) for (const fact of path.chain) order.set(fact.txid, fact);
    return {
      id: members[0],
      addresses: members,
      paths: group.map((path, index) => ({
        transactionIds: path.chain.map((fact) => fact.txid),
        contextTransactionIds: path.chain.filter((fact) => fact.context).map((fact) => fact.txid),
        hops: path.hops,
        sourceWalletIds: path.chain[0].ownInputWalletIds,
        destinationWalletIds: unique([
          ...path.chain.at(-1)!.ownOutputWalletIds,
          ...path.chain.at(-1)!.ownInputWalletIds,
        ]),
        mixed: pathMixed[index],
      })),
      transactionIds: [...order.values()]
        .sort((a, b) => a.rank - b.rank || (a.txid < b.txid ? -1 : 1))
        .map((fact) => fact.txid),
      sourceWalletIds: unique(group.flatMap((path) => path.chain[0].ownInputWalletIds)),
      destinationWalletIds: unique(
        group.flatMap((path) => [
          ...path.chain.at(-1)!.ownOutputWalletIds,
          ...path.chain.at(-1)!.ownInputWalletIds,
        ]),
      ),
      factors,
      logOdds,
      score: 1 / (1 + Math.exp(-logOdds)),
      mixed: foreign,
      foundByDeepSearch: group.some((path) => path.chain.some((fact) => fact.context)),
    };
  }
}
