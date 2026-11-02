import type { Transaction } from '../../ChainData';
import type { ProvenanceResult } from './provenance';

/** A swap or peg usually returns the amount sent minus 0.1 to 1 percent. */
export const LINK_FEE_BAND = { min: 0.001, max: 0.01 } as const;
/** Outflows considered for an inflow: at most this long before it. */
export const LINK_WINDOW_SECONDS = 48 * 60 * 60;
const WINDOW_BLOCKS = 288;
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
  /** Share of the outflow output that did not come back, in percent. */
  feePercent: number;
  /** Time from the outflow to the inflow, when both have block times. */
  secondsBefore?: number;
  /** Inside the usual fee band, or only close to it. */
  match: 'fee-band' | 'near';
  /** Already part of a link; choosing it adds the inflow to that link. */
  linked: boolean;
}

type Placement = { time?: number; height?: number; unconfirmed: boolean };
function placementOf(transaction: Transaction | undefined): Placement {
  const status = transaction?.status;
  const height = status?.kind === 'confirmed' ? status.blockHeight : undefined;
  return {
    time: status?.kind === 'confirmed' ? status.blocktime : undefined,
    height,
    unconfirmed: height === undefined,
  };
}

/**
 * Outflow outputs an inflow may have come back from, best first: amounts inside the fee band
 * before amounts near it, then the shortest time between them. Only suggestions; the user
 * confirms a link, and nothing is linked automatically.
 */
export function rankLinkCandidates(
  result: Pick<ProvenanceResult, 'transactions' | 'outputs'>,
  transactions: Readonly<Record<string, Transaction>>,
  inflowTransactionId: string,
  linkedOutputIds: ReadonlySet<string> = new Set(),
): LinkCandidate[] {
  const inflow = result.transactions.get(inflowTransactionId);
  if (!inflow || inflow.kind !== 'inflow') return [];
  const received = inflow.ownOutputIds.reduce(
    (sum, id) => sum + (result.outputs.get(id)?.valueSats ?? 0),
    0,
  );
  if (received <= 0) return [];
  const at = placementOf(transactions[inflowTransactionId]);
  let tip = 0;
  if (at.unconfirmed)
    for (const transaction of result.transactions.values())
      tip = Math.max(tip, transaction.height ?? 0);
  const inWindow = (from: Placement): { ok: boolean; seconds?: number; distance: number } => {
    if (at.time !== undefined && from.time !== undefined) {
      const seconds = at.time - from.time;
      return { ok: seconds >= 0 && seconds <= LINK_WINDOW_SECONDS, seconds, distance: seconds };
    }
    if (at.height !== undefined && from.height !== undefined) {
      const blocks = at.height - from.height;
      return { ok: blocks >= 0 && blocks <= WINDOW_BLOCKS, distance: blocks * 600 };
    }
    if (at.unconfirmed)
      return from.height === undefined
        ? { ok: true, distance: 0 }
        : { ok: tip - from.height <= WINDOW_BLOCKS, distance: (tip - from.height) * 600 };
    return { ok: false, distance: Infinity };
  };
  const ranked: (LinkCandidate & { distance: number })[] = [];
  for (const transaction of result.transactions.values()) {
    if (!transaction.ownInputIds.length || transaction.transactionId === inflowTransactionId)
      continue;
    const window = inWindow(placementOf(transactions[transaction.transactionId]));
    if (!window.ok) continue;
    for (const output of transaction.externalOutputs) {
      // Deposits into an own account are pooled already; they are not swap payments.
      if (!output.payable || output.bridged === 'own-account' || output.valueSats <= 0) continue;
      const fee = (output.valueSats - received) / output.valueSats;
      const match =
        fee >= LINK_FEE_BAND.min && fee <= LINK_FEE_BAND.max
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
        feePercent: Math.round(fee * 10_000) / 100,
        ...(window.seconds !== undefined ? { secondsBefore: window.seconds } : {}),
        match,
        linked: output.bridged === 'link' || linkedOutputIds.has(output.outputId),
        distance: window.distance,
      });
    }
  }
  ranked.sort(
    (a, b) =>
      Number(a.match !== 'fee-band') - Number(b.match !== 'fee-band') ||
      a.distance - b.distance ||
      a.outputId.localeCompare(b.outputId),
  );
  return ranked.slice(0, MAX_CANDIDATES).map(({ distance: _distance, ...candidate }) => candidate);
}
