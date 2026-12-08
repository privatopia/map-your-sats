import {
  FIAT_FIELDS,
  MAX_FIAT_EVIDENCE,
  fiatEvidenceSchema,
  fiatRecordSchema,
  type FiatChange,
  type FiatCurrency,
  type FiatEvidence,
  type FiatRecord,
  type FiatRecords,
} from '../Annotations/fiat';
import {
  isTransactionTrade,
  sameTrade,
  withCurrentEurSource,
  withTradeRecords,
  type Trade,
  type TradeRecords,
} from './tradeRecords';

/**
 * The per-transaction view of trades: what the trade details editor in the Provenance
 * worklists, Wallet and the transaction inspector read and write. A transaction's purchase or
 * sale is the trade linked to it, so there is one source of truth for fiat values.
 */
type WithTrades = { trades?: TradeRecords };

const SATS_PER_BTC = 100_000_000;

/** Deterministic ID of the trade recorded on a transaction (UUID-shaped, from the txid). */
export function transactionTradeId(txid: string): string {
  return `${txid.slice(0, 8)}-${txid.slice(8, 12)}-4${txid.slice(13, 16)}-8${txid.slice(17, 20)}-${txid.slice(20, 32)}`;
}

export function transactionTrade(workspace: WithTrades, txid: string): Trade | undefined {
  return workspace.trades?.entries.find(
    (trade) => trade.txid === txid && isTransactionTrade(trade),
  );
}

/** The trade's fiat values in the per-transaction record shape; undefined with none. */
export function tradeFiatRecord(trade: Trade): FiatRecord | undefined {
  const record: FiatRecord = { currency: trade.fiatCurrency ?? 'EUR' };
  if (trade.fiatAmount !== undefined) record.amount = trade.fiatAmount;
  if (trade.premiumPercent !== undefined) record.premiumPercent = trade.premiumPercent;
  if (trade.feeAmount !== undefined && trade.feeCurrency) {
    record.feeAmount =
      trade.feeCurrency === 'BTC'
        ? Number((trade.feeAmount / SATS_PER_BTC).toFixed(8))
        : trade.feeAmount;
    record.feeCurrency = trade.feeCurrency;
  }
  if (trade.method) record.method = trade.method;
  if (trade.occurredAt) record.tradeDate = trade.occurredAt.slice(0, 10);
  if (trade.externalRef) record.externalRef = trade.externalRef;
  if (trade.evidence?.length) record.evidence = trade.evidence;
  return FIAT_FIELDS.some((field) => record[field] !== undefined) ? record : undefined;
}

/** Trade fields a per-transaction fiat record maps to. */
function fiatTradeFields(record: FiatRecord, previous: Trade | undefined): Partial<Trade> {
  const fields: Partial<Trade> = {};
  if (record.amount !== undefined || record.feeAmount !== undefined)
    fields.fiatCurrency = record.currency;
  if (record.amount !== undefined) fields.fiatAmount = record.amount;
  if (record.premiumPercent !== undefined) fields.premiumPercent = record.premiumPercent;
  if (record.feeAmount !== undefined && record.feeCurrency) {
    fields.feeCurrency = record.feeCurrency;
    fields.feeAmount =
      record.feeCurrency === 'BTC' ? Math.round(record.feeAmount * SATS_PER_BTC) : record.feeAmount;
  }
  if (record.method) fields.method = record.method;
  if (record.tradeDate)
    // A recorded time of day stays while the date it belongs to is unchanged.
    fields.occurredAt =
      previous?.occurredAt?.slice(0, 10) === record.tradeDate
        ? previous.occurredAt
        : record.tradeDate;
  if (record.externalRef) fields.externalRef = record.externalRef;
  if (record.evidence?.length) fields.evidence = record.evidence;
  return fields;
}

const FIAT_TRADE_FIELDS = [
  'fiatAmount',
  'fiatCurrency',
  'premiumPercent',
  'feeAmount',
  'feeCurrency',
  'method',
  'occurredAt',
  'externalRef',
  'evidence',
] as const satisfies readonly (keyof Trade)[];

/** Whether a trade holds anything beyond its fiat values and its link. */
const hasOwnDetails = (trade: Trade) =>
  (Object.keys(trade) as (keyof Trade)[]).some(
    (key) =>
      key !== 'id' &&
      key !== 'txid' &&
      !(FIAT_TRADE_FIELDS as readonly string[]).includes(key) &&
      trade[key] !== undefined,
  );

/** Every transaction's fiat record, keyed by `tx:<txid>`. Memoized per trade records. */
const indexes = new WeakMap<TradeRecords, FiatRecords>();
export function transactionFiatRecords(workspace: WithTrades): FiatRecords {
  const records = workspace.trades;
  if (!records) return {};
  let index = indexes.get(records);
  if (!index) {
    index = {};
    for (const trade of records.entries) {
      if (!isTransactionTrade(trade)) continue;
      const record = tradeFiatRecord(trade);
      if (record) index[`tx:${trade.txid}`] = record;
    }
    indexes.set(records, index);
  }
  return index;
}

export function transactionFiat(workspace: WithTrades, txid: string): FiatRecord | undefined {
  const trade = transactionTrade(workspace, txid);
  return trade && tradeFiatRecord(trade);
}

/**
 * Record, change or clear a transaction's fiat values in one update, on the trade linked to
 * it. Fields left out keep their value; `undefined` clears a field. A trade left with nothing
 * but its link is removed; other details it holds (kind, BTC amount, payment account) stay.
 * The currency defaults to the recorded one (EUR with none). The trade keeps its position,
 * which decides its order among trades at the same time.
 */
export function setTransactionFiat<T extends WithTrades>(
  workspace: T,
  txid: string,
  change: FiatChange,
  requestedCurrency?: FiatCurrency,
): T {
  if (!/^[0-9a-f]{64}$/.test(txid)) throw new Error('Fiat values belong to a transaction.');
  const previousTrade = transactionTrade(workspace, txid);
  const previous = previousTrade && tradeFiatRecord(previousTrade);
  const currency = requestedCurrency ?? previousTrade?.fiatCurrency ?? 'EUR';
  const merged: FiatRecord = { ...previous, currency, ...change };
  if ('feeAmount' in change && change.feeAmount === undefined) merged.feeCurrency = undefined;
  if (merged.feeAmount !== undefined && merged.feeCurrency === undefined)
    merged.feeCurrency = currency;
  if (merged.evidence && !merged.evidence.length) merged.evidence = undefined;
  const next: FiatRecord = { currency };
  for (const field of FIAT_FIELDS)
    if (merged[field] !== undefined) Object.assign(next, { [field]: merged[field] });
  const recorded = FIAT_FIELDS.some((field) => next[field] !== undefined);
  if (recorded) fiatRecordSchema.parse(next);
  else if (!previousTrade) return workspace;
  const base: Trade = previousTrade ?? {
    id: workspace.trades?.entries.some((trade) => trade.id === transactionTradeId(txid))
      ? crypto.randomUUID()
      : transactionTradeId(txid),
    txid,
  };
  const kept = Object.fromEntries(
    Object.entries(base).filter(([key]) => !(FIAT_TRADE_FIELDS as readonly string[]).includes(key)),
  ) as Trade;
  const trade = withCurrentEurSource(previousTrade, {
    ...kept,
    ...fiatTradeFields(next, previousTrade),
  });
  if (previousTrade && sameTrade(trade, previousTrade)) return workspace;
  const keep = recorded || hasOwnDetails(trade);
  const current = workspace.trades?.entries ?? [];
  const entries = previousTrade
    ? current.flatMap((entry) => (entry !== previousTrade ? [entry] : keep ? [trade] : []))
    : keep
      ? [...current, trade]
      : current;
  return withTradeRecords(workspace, { ...workspace.trades, entries });
}

/** Add one evidence entry, replacing an entry for the same file. */
export function addFiatEvidence<T extends WithTrades>(
  workspace: T,
  txid: string,
  entry: FiatEvidence,
): T {
  const evidence = transactionFiat(workspace, txid)?.evidence ?? [];
  const parsed = fiatEvidenceSchema.parse(entry);
  const kept = evidence.filter((item) => item.sha256 !== parsed.sha256);
  if (kept.length >= MAX_FIAT_EVIDENCE)
    throw new Error(`A transaction keeps at most ${MAX_FIAT_EVIDENCE} evidence files.`);
  return setTransactionFiat(workspace, txid, { evidence: [...kept, parsed] });
}

export function removeFiatEvidence<T extends WithTrades>(
  workspace: T,
  txid: string,
  sha256: string,
): T {
  const evidence = transactionFiat(workspace, txid)?.evidence ?? [];
  return setTransactionFiat(workspace, txid, {
    evidence: evidence.filter((item) => item.sha256 !== sha256),
  });
}

/** Version 8 per-transaction records as trades, in the order they were stored. */
export function tradesFromFiatRecords(records: FiatRecords): Trade[] {
  return Object.entries(records).map(([key, record]) => {
    const txid = key.slice(3);
    return { id: transactionTradeId(txid), txid, ...fiatTradeFields(record, undefined) };
  });
}
