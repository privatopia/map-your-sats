import type { Transaction } from '../../ChainData';
import type { LiquidTransaction } from '../../ChainData/liquidTransaction';
import type { BridgeChain } from '../Annotations/bridges';
import type { ProvenanceResult, TransactionProvenance } from './provenance';

/** A swap or peg usually returns the amount sent minus 0.1 to 1 percent. */
export const LINK_FEE_BAND = { min: 0.001, max: 0.01 } as const;
/** Outflows considered for an inflow: at most this long before it. */
export const LINK_WINDOW_SECONDS = 48 * 60 * 60;
/** The window in blocks, when block times are missing: 10-minute blocks on Bitcoin,
 * 1-minute blocks on Liquid. */
const BLOCKS: Record<BridgeChain, { window: number; seconds: number }> = {
  bitcoin: { window: 288, seconds: 600 },
  liquid: { window: 2880, seconds: 60 },
};
/** Amounts just outside the band are still listed, after the ones inside it. */
const NEAR = { min: -0.001, max: 0.03 } as const;
const MAX_CANDIDATES = 20;

export interface LinkCandidate {
  transactionId: string;
  outputId: string;
  valueSats: number;
  address?: string;
  recipientIds: readonly string[];
  /** Sources the outflow carries, which a link would give the inflow. */
  sourceIds: readonly string[];
  /** Share of the outflow output that did not come back, in percent. Absent when the
   * output's amount is unknown. */
  feePercent?: number;
  /** Liquid only: a confidential output whose amount the wallet cannot see; `valueSats` is
   * then 0, no amount. Listed as `near`, by time alone. */
  valueUnknown?: true;
  /** Time from the outflow to the inflow, when both have block times. */
  secondsBefore?: number;
  /** `exact`: a Liquid peg-in claims this very Bitcoin output. Otherwise inside the usual
   * fee band, or only close to it. */
  match: 'exact' | 'fee-band' | 'near';
  /** Already part of a link; choosing it adds the inflow to that link. */
  linked: boolean;
  /** Present only for an output on Liquid: link it with `outflowChain: 'liquid'`. */
  chain?: 'liquid';
}

type Placement = { time?: number; height?: number; unconfirmed: boolean; chain: BridgeChain };
function placementOf(
  transaction: Pick<Transaction, 'status'> | undefined,
  chain: BridgeChain,
): Placement {
  const status = transaction?.status;
  const height = status?.kind === 'confirmed' ? status.blockHeight : undefined;
  return {
    time: status?.kind === 'confirmed' ? status.blocktime : undefined,
    height,
    unconfirmed: height === undefined,
    chain,
  };
}
const chainOf = (transaction: TransactionProvenance): BridgeChain => transaction.chain ?? 'bitcoin';

/**
 * Outflow outputs an inflow may have come back from, best first: the Bitcoin output a Liquid
 * peg-in claims (exact), then amounts inside the fee band before amounts near it, then the
 * shortest time between them. Inside a chain the time comes from block times or heights;
 * across chains only block times compare. Only suggestions; the user confirms a link, and
 * nothing is linked automatically.
 */
export function rankLinkCandidates(
  result: Pick<ProvenanceResult, 'transactions' | 'outputs'>,
  transactions: Readonly<Record<string, Pick<Transaction, 'status'>>>,
  inflowTransactionId: string,
  linkedOutputIds: ReadonlySet<string> = new Set(),
  liquidTransactions: Readonly<Record<string, Pick<LiquidTransaction, 'status'>>> = {},
): LinkCandidate[] {
  const inflow = result.transactions.get(inflowTransactionId);
  if (!inflow || inflow.kind !== 'inflow') return [];
  const received = inflow.ownOutputIds.reduce(
    (sum, id) => sum + (result.outputs.get(id)?.valueSats ?? 0),
    0,
  );
  if (received <= 0) return [];
  const statusOf = (transaction: TransactionProvenance) =>
    transaction.chain === 'liquid'
      ? liquidTransactions[transaction.transactionId]
      : transactions[transaction.transactionId];
  const at = placementOf(statusOf(inflow), chainOf(inflow));
  const exact = new Set(inflow.peginOutputIds ?? []);
  const tips: Record<BridgeChain, number> = { bitcoin: 0, liquid: 0 };
  if (at.unconfirmed)
    for (const transaction of result.transactions.values())
      tips[chainOf(transaction)] = Math.max(tips[chainOf(transaction)], transaction.height ?? 0);
  const inWindow = (from: Placement): { ok: boolean; seconds?: number; distance: number } => {
    if (at.time !== undefined && from.time !== undefined) {
      const seconds = at.time - from.time;
      return { ok: seconds >= 0 && seconds <= LINK_WINDOW_SECONDS, seconds, distance: seconds };
    }
    // Heights compare only on one chain.
    if (from.chain !== at.chain) return { ok: false, distance: Infinity };
    const blocks = BLOCKS[at.chain];
    if (at.height !== undefined && from.height !== undefined) {
      const count = at.height - from.height;
      return { ok: count >= 0 && count <= blocks.window, distance: count * blocks.seconds };
    }
    if (at.unconfirmed) {
      const tip = tips[at.chain];
      return from.height === undefined
        ? { ok: true, distance: 0 }
        : {
            ok: tip - from.height <= blocks.window,
            distance: (tip - from.height) * blocks.seconds,
          };
    }
    return { ok: false, distance: Infinity };
  };
  const ranked: (LinkCandidate & { distance: number })[] = [];
  for (const transaction of result.transactions.values()) {
    if (!transaction.ownInputIds.length || transaction.transactionId === inflowTransactionId)
      continue;
    const chain = chainOf(transaction);
    const window = inWindow(placementOf(statusOf(transaction), chain));
    for (const output of transaction.externalOutputs) {
      // The Bitcoin output a peg-in claims is the one that came back, whatever the amount.
      const claimed = chain === 'bitcoin' && exact.has(output.outputId) && output.payable;
      // A confidential output with an unknown amount may be the one: it cannot be ruled out by
      // its amount, nor placed in the fee band.
      const unknown = output.valueUnknown === true;
      if (!claimed) {
        if (!window.ok) continue;
        // Deposits into an own account are pooled already; they are not swap payments.
        if (!output.payable || output.bridged === 'own-account') continue;
        if (!unknown && output.valueSats <= 0) continue;
      }
      const fee = output.valueSats > 0 ? (output.valueSats - received) / output.valueSats : 0;
      const match = claimed
        ? 'exact'
        : unknown
          ? 'near'
          : fee >= LINK_FEE_BAND.min && fee <= LINK_FEE_BAND.max
            ? 'fee-band'
            : fee >= NEAR.min && fee <= NEAR.max
              ? 'near'
              : undefined;
      if (!match) continue;
      ranked.push({
        transactionId: transaction.transactionId,
        outputId: output.outputId,
        valueSats: output.valueSats,
        ...(output.address ? { address: output.address } : {}),
        recipientIds: output.recipientIds,
        sourceIds: transaction.senderSourceIds,
        ...(unknown
          ? { valueUnknown: true as const }
          : { feePercent: Math.round(fee * 10_000) / 100 }),
        ...(window.seconds !== undefined ? { secondsBefore: window.seconds } : {}),
        match,
        linked: output.bridged === 'link' || linkedOutputIds.has(output.outputId),
        ...(chain === 'liquid' ? { chain } : {}),
        distance: window.distance,
      });
    }
  }
  const order = { exact: 0, 'fee-band': 1, near: 2 } as const;
  ranked.sort(
    (a, b) =>
      order[a.match] - order[b.match] ||
      a.distance - b.distance ||
      a.outputId.localeCompare(b.outputId),
  );
  return ranked.slice(0, MAX_CANDIDATES).map(({ distance: _distance, ...candidate }) => candidate);
}

/** A Liquid peg-in and the Bitcoin outputs its peg-in inputs claim, ready to link. */
export interface PegInSuggestion {
  /** The Liquid inflow; link it with `inflowChain: 'liquid'` and provider `peg`. */
  inflowTransactionId: string;
  /** Payments of the wallets' Bitcoin outflows that the peg-in claims. */
  outflowOutputIds: readonly string[];
}

/**
 * Liquid peg-ins not linked yet whose peg-in inputs name payments of the wallets' own Bitcoin
 * outflows, in processing order. The claim is on-chain proof, so each is an exact suggestion;
 * the user still confirms every link (one by one or all at once), and nothing is linked
 * automatically. A payment already in a link is not suggested again.
 */
export function suggestPegInLinks(
  result: Pick<ProvenanceResult, 'transactions' | 'bridges'>,
): PegInSuggestion[] {
  const payments = new Set<string>();
  for (const transaction of result.transactions.values())
    if (chainOf(transaction) === 'bitcoin' && transaction.ownInputIds.length)
      for (const output of transaction.externalOutputs)
        if (output.payable && output.bridged !== 'link') payments.add(output.outputId);
  const suggestions: PegInSuggestion[] = [];
  for (const transaction of result.transactions.values()) {
    if (transaction.kind !== 'inflow' || !transaction.peginOutputIds?.length) continue;
    if (result.bridges.get(transaction.transactionId)?.kind === 'link') continue;
    const claimed = transaction.peginOutputIds.filter((id) => payments.has(id));
    if (claimed.length)
      suggestions.push({
        inflowTransactionId: transaction.transactionId,
        outflowOutputIds: claimed,
      });
  }
  return suggestions;
}
