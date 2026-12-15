import type { Transaction } from '../../../../../Core/ChainData';
import type { LiquidTransaction } from '../../../../../Core/ChainData/liquidTransaction';
import type { BridgeLink } from '../../../../../Core/Workspace/Annotations/bridges';
import {
  lightningEntryKey,
  type LightningEntryRef,
  type LightningRecords,
} from '../../../../../Core/Workspace/Lightning/lightningRecords';
import {
  MAX_LINK_SEARCH_RESULTS,
  type LinkSearchQuery,
} from '../../../../../Core/Workspace/Provenance/bridgeCandidates';
import type { ProvenanceResult } from '../../../../../Core/Workspace/Provenance/provenance';

/**
 * Pure helpers of the round-trip picker: the search over incoming transactions (the outgoing
 * side uses `searchLinkCandidates` from Core), the search form's query, and the sums a link
 * card shows (sent, returned and the difference, as information only).
 */

export interface InflowSearchResult {
  transactionId: string;
  /** Sum of the wallet outputs, in sats. */
  valueSats: number;
  /** Block time in Unix seconds, when confirmed and known. */
  time?: number;
  /** Already on the returning side of a link. */
  linked: boolean;
  chain?: 'liquid';
}

type Statuses = Readonly<Record<string, Pick<Transaction, 'status'>>>;

const blockTime = (status: Pick<Transaction, 'status'>['status'] | undefined) =>
  status?.kind === 'confirmed' ? status.blocktime : undefined;

/**
 * Incoming transactions (wallet outputs, no wallet inputs) matching `query`, newest first, at
 * most `MAX_LINK_SEARCH_RESULTS`. Text matches a txid prefix (8 hex characters or more) or the
 * transaction's label.
 */
export function searchInflowCandidates(
  result: Pick<ProvenanceResult, 'transactions' | 'outputs'>,
  transactions: Statuses,
  query: Omit<LinkSearchQuery, 'beforeTransactionId'>,
  options: {
    liquidTransactions?: Readonly<Record<string, Pick<LiquidTransaction, 'status'>>>;
    labelOf?: (id: string) => string | undefined;
    bridges?: readonly BridgeLink[];
  } = {},
): InflowSearchResult[] {
  const linked = new Set((options.bridges ?? []).flatMap((bridge) => bridge.inflowTransactionIds));
  const text = query.text?.trim().toLowerCase() ?? '';
  const hex = text.length >= 8 && /^[0-9a-f]+$/.test(text) ? text : undefined;
  const found: (InflowSearchResult & { order: number })[] = [];
  for (const transaction of result.transactions.values()) {
    if (transaction.kind !== 'inflow' || !transaction.ownOutputIds.length) continue;
    const liquid = transaction.chain === 'liquid';
    const status = liquid
      ? options.liquidTransactions?.[transaction.transactionId]?.status
      : transactions[transaction.transactionId]?.status;
    const time = blockTime(status as Pick<Transaction, 'status'>['status']);
    if (query.from !== undefined && (time === undefined || time < query.from)) continue;
    if (query.until !== undefined && (time === undefined || time > query.until)) continue;
    const valueSats = transaction.ownOutputIds.reduce(
      (sum, id) => sum + (result.outputs.get(id)?.valueSats ?? 0),
      0,
    );
    if (query.minSats !== undefined && valueSats < query.minSats) continue;
    if (query.maxSats !== undefined && valueSats > query.maxSats) continue;
    if (
      text &&
      !(hex !== undefined && transaction.transactionId.startsWith(hex)) &&
      !options.labelOf?.(`tx:${transaction.transactionId}`)?.toLowerCase().includes(text)
    )
      continue;
    found.push({
      transactionId: transaction.transactionId,
      valueSats,
      ...(time !== undefined ? { time } : {}),
      linked: linked.has(transaction.transactionId),
      ...(liquid ? { chain: 'liquid' as const } : {}),
      order: time ?? (transaction.mempool ? Number.MAX_SAFE_INTEGER : -1),
    });
  }
  found.sort((a, b) => b.order - a.order || a.transactionId.localeCompare(b.transactionId));
  return found.slice(0, MAX_LINK_SEARCH_RESULTS).map(({ order: _order, ...entry }) => entry);
}

/** The search form as typed: dates as YYYY-MM-DD, amounts in sats (already parsed). */
export interface SearchForm {
  from: string;
  until: string;
  minSats?: number;
  maxSats?: number;
  text: string;
}

export const EMPTY_SEARCH: SearchForm = { from: '', until: '', text: '' };

/** The query of a search form: whole UTC days, inclusive. */
export function searchQuery(form: SearchForm): Omit<LinkSearchQuery, 'beforeTransactionId'> {
  const day = (date: string, end: boolean) => {
    const time = Date.parse(`${date}T${end ? '23:59:59' : '00:00:00'}Z`);
    return Number.isFinite(time) ? Math.floor(time / 1000) : undefined;
  };
  const from = form.from ? day(form.from, false) : undefined;
  const until = form.until ? day(form.until, true) : undefined;
  const text = form.text.trim();
  return {
    ...(from !== undefined ? { from } : {}),
    ...(until !== undefined ? { until } : {}),
    ...(form.minSats !== undefined ? { minSats: form.minSats } : {}),
    ...(form.maxSats !== undefined ? { maxSats: form.maxSats } : {}),
    ...(text ? { text } : {}),
  };
}

export interface RoundTripTotals {
  /** Sats sent: outputs and Lightning payments (fee excluded). Undefined when an amount is
   * unknown (a hidden Liquid amount, a member not loaded). */
  sentSats?: number;
  returnedSats?: number;
  /** Returned less sent, and the share of what was sent, when both are known. */
  differenceSats?: number;
  differencePercent?: number;
}

function entrySats(lightning: LightningRecords | undefined, refs: readonly LightningEntryRef[]) {
  if (!refs.length) return 0;
  const wanted = new Set(refs.map(lightningEntryKey));
  let sum = 0;
  let found = 0;
  for (const ledger of lightning?.ledgers ?? [])
    for (const entry of ledger.entries)
      if (
        wanted.has(lightningEntryKey({ counterpartyId: ledger.counterpartyId, entryId: entry.id }))
      ) {
        sum += Math.round(Math.abs(entry.msat) / 1000);
        found++;
      }
  return found === wanted.size ? sum : undefined;
}

/** What a link sent and returned, in sats. Information only: amounts need not match. */
export function roundTripTotals(
  link: BridgeLink,
  result: Pick<ProvenanceResult, 'transactions' | 'outputs'>,
  lightning: LightningRecords | undefined,
): RoundTripTotals {
  let sent: number | undefined = entrySats(lightning, link.outflowEntries ?? []);
  for (const outputId of link.outflowOutputIds) {
    const txid = outputId.split(':')[1] ?? '';
    const output = result.transactions
      .get(txid)
      ?.externalOutputs.find((candidate) => candidate.outputId === outputId);
    if (!output || output.valueUnknown) sent = undefined;
    else if (sent !== undefined) sent += output.valueSats;
  }
  let returned: number | undefined = entrySats(lightning, link.inflowEntries ?? []);
  for (const txid of link.inflowTransactionIds) {
    const transaction = result.transactions.get(txid);
    if (!transaction || transaction.unknownOwnOutputCount) returned = undefined;
    else if (returned !== undefined)
      returned += transaction.ownOutputIds.reduce(
        (sum, id) => sum + (result.outputs.get(id)?.valueSats ?? 0),
        0,
      );
  }
  const totals: RoundTripTotals = {
    ...(sent !== undefined ? { sentSats: sent } : {}),
    ...(returned !== undefined ? { returnedSats: returned } : {}),
  };
  if (sent !== undefined && returned !== undefined) {
    totals.differenceSats = returned - sent;
    if (sent > 0) totals.differencePercent = ((returned - sent) / sent) * 100;
  }
  return totals;
}
