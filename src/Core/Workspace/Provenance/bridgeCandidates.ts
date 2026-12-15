import type { Transaction } from '../../ChainData';
import type { LiquidTransaction } from '../../ChainData/liquidTransaction';
import type { BridgeChain, BridgeLink } from '../Annotations/bridges';
import { lightningEntryKey, type LightningEntry } from '../Lightning/lightningRecords';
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

// ---- Search for a round trip (version 11) ---------------------------------------------------

/** Results a search returns at most. */
export const MAX_LINK_SEARCH_RESULTS = 200;

/**
 * What the user looks for when linking a round trip: any earlier outflow, weeks apart and with
 * an amount moved by prices, so no fee band and no 48-hour window. Every field narrows.
 */
export interface LinkSearchQuery {
  /** Block time in Unix seconds, inclusive. An unconfirmed outflow has none and is left out
   * by a date range. */
  from?: number;
  until?: number;
  /** Amount of the output in sats, inclusive. An output of unknown amount passes. */
  minSats?: number;
  maxSats?: number;
  /** A txid or output ID (or at least 8 leading hex characters of a txid), or text found in the
   * label of the transaction, the output or a recipient. Case is ignored. */
  text?: string;
  /** Only outflows that come before this inflow (by block time, or height on its chain). */
  beforeTransactionId?: string;
}

export interface LinkSearchResult {
  transactionId: string;
  outputId: string;
  valueSats: number;
  /** Liquid only: confidential amount the wallet cannot see; `valueSats` is then 0. */
  valueUnknown?: true;
  address?: string;
  recipientIds: readonly string[];
  /** Sources the outflow carries, which a link would give the inflow. */
  sourceIds: readonly string[];
  /** Block time in Unix seconds, when confirmed and known. */
  time?: number;
  height?: number;
  /** Already in a link (choosing it moves it), or paid into an own account (pooled today). */
  bridged?: 'own-account' | 'link';
  linked: boolean;
  chain?: 'liquid';
}

const hexOnly = /^[0-9a-f]+$/;

/**
 * Payable outflow outputs matching `query`, newest first, at most `MAX_LINK_SEARCH_RESULTS`.
 * Unlike `rankLinkCandidates` nothing is ranked by fee or window: the user searches by date
 * range, amount, txid or label. `labelOf` reads a label by ID (`tx:<txid>`, `out:...`,
 * `party:<uuid>`).
 */
export function searchLinkCandidates(
  result: Pick<ProvenanceResult, 'transactions'>,
  transactions: Readonly<Record<string, Pick<Transaction, 'status'>>>,
  query: LinkSearchQuery,
  options: {
    liquidTransactions?: Readonly<Record<string, Pick<LiquidTransaction, 'status'>>>;
    labelOf?: (id: string) => string | undefined;
    linkedOutputIds?: ReadonlySet<string>;
  } = {},
): LinkSearchResult[] {
  const liquidTransactions = options.liquidTransactions ?? {};
  const statusOf = (transaction: TransactionProvenance) =>
    transaction.chain === 'liquid'
      ? liquidTransactions[transaction.transactionId]
      : transactions[transaction.transactionId];
  const text = query.text?.trim().toLowerCase() ?? '';
  const hex = text.length >= 8 && hexOnly.test(text) ? text : undefined;
  const outputReference = text.startsWith('out:') ? text : undefined;
  const before = query.beforeTransactionId
    ? result.transactions.get(query.beforeTransactionId)
    : undefined;
  const limit = before ? placementOf(statusOf(before), chainOf(before)) : undefined;
  const comesBefore = (at: Placement) => {
    if (!limit) return true;
    if (limit.time !== undefined && at.time !== undefined) return at.time <= limit.time;
    if (at.chain === limit.chain && limit.height !== undefined && at.height !== undefined)
      return at.height <= limit.height;
    // An unconfirmed inflow comes after everything confirmed.
    return limit.unconfirmed && !at.unconfirmed;
  };
  const found: (LinkSearchResult & { order: number })[] = [];
  for (const transaction of result.transactions.values()) {
    if (!transaction.ownInputIds.length || transaction.transactionId === before?.transactionId)
      continue;
    const chain = chainOf(transaction);
    const at = placementOf(statusOf(transaction), chain);
    if (!comesBefore(at)) continue;
    if (query.from !== undefined && (at.time === undefined || at.time < query.from)) continue;
    if (query.until !== undefined && (at.time === undefined || at.time > query.until)) continue;
    for (const output of transaction.externalOutputs) {
      if (!output.payable) continue;
      const unknown = output.valueUnknown === true;
      if (!unknown && query.minSats !== undefined && output.valueSats < query.minSats) continue;
      if (!unknown && query.maxSats !== undefined && output.valueSats > query.maxSats) continue;
      if (text) {
        const matches =
          (hex !== undefined && transaction.transactionId.startsWith(hex)) ||
          (outputReference !== undefined && output.outputId === outputReference) ||
          [
            `tx:${transaction.transactionId}`,
            output.outputId,
            ...output.recipientIds.map((id) => `party:${id}`),
          ].some((id) => options.labelOf?.(id)?.toLowerCase().includes(text)) ||
          (output.address !== undefined && output.address.toLowerCase() === text);
        if (!matches) continue;
      }
      found.push({
        transactionId: transaction.transactionId,
        outputId: output.outputId,
        valueSats: output.valueSats,
        ...(unknown ? { valueUnknown: true as const } : {}),
        ...(output.address ? { address: output.address } : {}),
        recipientIds: output.recipientIds,
        sourceIds: transaction.senderSourceIds,
        ...(at.time !== undefined ? { time: at.time } : {}),
        ...(at.height !== undefined ? { height: at.height } : {}),
        ...(output.bridged ? { bridged: output.bridged } : {}),
        linked: output.bridged === 'link' || !!options.linkedOutputIds?.has(output.outputId),
        ...(chain === 'liquid' ? { chain } : {}),
        order: at.time ?? (at.unconfirmed ? Number.MAX_SAFE_INTEGER : -1),
      });
    }
  }
  found.sort((a, b) => b.order - a.order || a.outputId.localeCompare(b.outputId));
  return found.slice(0, MAX_LINK_SEARCH_RESULTS).map(({ order: _order, ...entry }) => entry);
}

export interface LightningLinkSearchResult {
  counterpartyId: string;
  entryId: string;
  /** Amount in sats, fee excluded, positive. */
  sats: number;
  /** Milliseconds since the epoch. */
  time: number;
  note?: string;
  /** Already on a link's side of this direction. */
  linked: boolean;
}

/**
 * Lightning payments (`direction: 'payment'`, the outgoing side) or receipts (the returning
 * side) for a round trip, matching `query` (times in Unix seconds, amounts in sats, text in the
 * note or the entry ID), newest first.
 */
export function searchLightningLinkCandidates(
  workspace: {
    lightning?: {
      ledgers: readonly { counterpartyId: string; entries: readonly LightningEntry[] }[];
    };
    annotations: { bridges?: readonly BridgeLink[] };
  },
  direction: 'payment' | 'receipt',
  query: Omit<LinkSearchQuery, 'beforeTransactionId'> & { beforeTime?: number },
): LightningLinkSearchResult[] {
  const linked = new Set(
    (workspace.annotations.bridges ?? [])
      .flatMap(
        (bridge) => (direction === 'payment' ? bridge.outflowEntries : bridge.inflowEntries) ?? [],
      )
      .map(lightningEntryKey),
  );
  const text = query.text?.trim().toLowerCase() ?? '';
  const found: LightningLinkSearchResult[] = [];
  for (const ledger of workspace.lightning?.ledgers ?? [])
    for (const entry of ledger.entries) {
      if (direction === 'payment' ? entry.msat >= 0 : entry.msat <= 0) continue;
      if (entry.kind !== (direction === 'payment' ? 'payment' : 'receipt')) continue;
      const time = Date.parse(entry.time);
      const seconds = time / 1000;
      if (query.from !== undefined && seconds < query.from) continue;
      if (query.until !== undefined && seconds > query.until) continue;
      if (query.beforeTime !== undefined && seconds > query.beforeTime) continue;
      const sats = Math.round(Math.abs(entry.msat) / 1000);
      if (query.minSats !== undefined && sats < query.minSats) continue;
      if (query.maxSats !== undefined && sats > query.maxSats) continue;
      if (
        text &&
        !entry.note?.toLowerCase().includes(text) &&
        !entry.id.toLowerCase().includes(text) &&
        !(entry.paymentHash && text.length >= 8 && entry.paymentHash.startsWith(text))
      )
        continue;
      const ref = { counterpartyId: ledger.counterpartyId, entryId: entry.id };
      found.push({
        ...ref,
        sats,
        time,
        ...(entry.note ? { note: entry.note } : {}),
        linked: linked.has(lightningEntryKey(ref)),
      });
    }
  found.sort((a, b) => b.time - a.time || a.entryId.localeCompare(b.entryId));
  return found.slice(0, MAX_LINK_SEARCH_RESULTS);
}
