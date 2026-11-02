import { addressToScriptHash, outputScriptHash, type Network } from '../../../../../Core/Bitcoin';
import type { Transaction } from '../../../../../Core/ChainData';
import type { WalletMatch } from '../../../../../Core/Workspace/Wallets/walletMatches';
import type { GraphNode } from '../../../GraphState/types';

/** More roots than this make the explorer's opening layout unreadable. */
export const MAX_FLOW_ROOTS = 25;

export interface FlowRoots {
  /** Newest first, at most MAX_FLOW_ROOTS. */
  txids: string[];
  /** Matching transactions before the cap. */
  total: number;
  source: 'request' | 'selection' | 'entities';
}

export interface FlowRootInputs {
  network: Network;
  selected: Pick<GraphNode, 'id' | 'kind' | 'txid' | 'address'> | undefined;
  transactions: Readonly<Record<string, Transaction>>;
  /** Explicitly requested roots, such as a connection scan path; they take precedence. */
  requested?: readonly string[];
  /** Listed workspace entities: membership with the filters and manual hiding applied. */
  entityIds: readonly string[];
  walletMatches: ReadonlyMap<string, WalletMatch>;
}

const TXID = /^[0-9a-f]{64}$/;

/** Unconfirmed first, then by height descending; equal heights keep a stable txid order. */
function newestFirst(transactions: FlowRootInputs['transactions']) {
  const height = (txid: string) => {
    const status = transactions[txid]?.status;
    return status?.blockHeight ?? (status?.kind === 'confirmed' ? 0 : Number.POSITIVE_INFINITY);
  };
  return (a: string, b: string) => height(b) - height(a) || (a < b ? -1 : a > b ? 1 : 0);
}

function spendersOf(
  transactions: FlowRootInputs['transactions'],
  outpoints: ReadonlySet<string>,
): string[] {
  if (!outpoints.size) return [];
  const spenders: string[] = [];
  for (const transaction of Object.values(transactions))
    if (
      transaction.vin.some(
        (input) =>
          input.txid !== undefined &&
          input.vout !== undefined &&
          outpoints.has(`${input.txid.toLowerCase()}:${input.vout}`),
      )
    )
      spenders.push(transaction.txid);
  return spenders;
}

/** Loaded transactions that pay the address, and loaded transactions spending those outputs. */
function addressTransactions(inputs: FlowRootInputs, address: string): string[] {
  let target: string;
  try {
    target = addressToScriptHash(address, inputs.network);
  } catch {
    return [];
  }
  const creators: string[] = [];
  const outpoints = new Set<string>();
  for (const transaction of Object.values(inputs.transactions))
    for (const output of transaction.vout)
      if (outputScriptHash(output, inputs.network) === target) {
        outpoints.add(`${transaction.txid.toLowerCase()}:${output.n}`);
        if (creators.at(-1) !== transaction.txid) creators.push(transaction.txid);
      }
  return [...creators, ...spendersOf(inputs.transactions, outpoints)];
}

function selectionTransactions(inputs: FlowRootInputs): string[] | undefined {
  const { selected } = inputs;
  if (!selected) return undefined;
  if (selected.kind === 'transaction') return [selected.id.slice(3)];
  if (selected.kind === 'output') {
    const output = /^out:([0-9a-f]{64}):(\d+)$/.exec(selected.id);
    if (!output) return undefined;
    return [output[1], ...spendersOf(inputs.transactions, new Set([`${output[1]}:${output[2]}`]))];
  }
  return selected.address ? addressTransactions(inputs, selected.address) : undefined;
}

function entityTransactions(inputs: FlowRootInputs): string[] {
  return inputs.entityIds.flatMap((id) => (id.startsWith('tx:') ? [id.slice(3)] : []));
}

/**
 * Where Flow starts: explicitly requested transactions, the selected transaction, the
 * transactions of a selected output or address, or else the transactions among the listed
 * workspace entities, wallet transactions first. Only transactions already known to the
 * workspace (or named by the selection or request) are used, so choosing roots never fetches.
 */
export function flowRoots(inputs: FlowRootInputs): FlowRoots {
  const fromSelection = inputs.requested?.length ? undefined : selectionTransactions(inputs);
  const source = inputs.requested?.length
    ? 'request'
    : fromSelection?.length
      ? 'selection'
      : 'entities';
  const candidates =
    source === 'request'
      ? inputs.requested!
      : source === 'selection'
        ? fromSelection!
        : entityTransactions(inputs);
  const unique = [...new Set(candidates.map((txid) => txid.toLowerCase()))].filter((txid) =>
    TXID.test(txid),
  );
  const newest = newestFirst(inputs.transactions);
  const wallet = (txid: string) => (inputs.walletMatches.has(`tx:${txid}`) ? 0 : 1);
  // A selected transaction stays first; related transactions follow newest first.
  const ordered =
    source === 'selection' && inputs.selected?.kind === 'transaction'
      ? unique
      : source === 'entities'
        ? [...unique].sort((a, b) => wallet(a) - wallet(b) || newest(a, b))
        : [...unique].sort(newest);
  return { txids: ordered.slice(0, MAX_FLOW_ROOTS), total: ordered.length, source };
}
