// Bisq 1 trade history (Portfolio > History > Export CSV, `tradeHistory.csv`), joined with the
// wallet's transaction list (Funds > Transactions > Export CSV, `transactions.csv`) when the user
// adds it. Written here from Bisq's source (bisq-network/bisq @ c277a8a: ClosedTradesView.java,
// ClosedTradableFormatter.java, PriceUtil.java, TransactionsView.java, TransactionsListItem.java,
// displayStrings{,_de}.properties); no code was copied. See VENDOR.md.
//
// tradeHistory.csv has 15 columns in a fixed order with localized headers (English, German) and
// no transaction IDs. Dates are written in the Bisq language's default form, in the local time
// of the computer Bisq ran on, without an offset: the user chooses that zone. Amounts always use
// `.`; a field is quoted only when it holds a comma. Cancelled offers are rows too.
//
// transactions.csv has 8 columns. Its Details column names the escrow transactions of a trade
// "Multisig deposit" and "Multisig payout", untranslated also in German files, under the full
// trade ID, whose part before the first `-` is the history's Trade ID.
//
// A Bisq 1 trade locks both parties' security deposits and the seller's bitcoin in a 2-of-2
// escrow. The payout returns the buyer's deposit to the buyer together with the bitcoin bought,
// and the seller's deposit to the seller. The purchase or sale is the trade amount; the returned
// deposit is the user's own bitcoin, whose provenance an escrow link (deposit output to payout)
// keeps (`suggestBisqEscrowLinks`).

import type { Transaction } from '../../../ChainData';
import { linkInflowToOutflows } from '../../Annotations/bridges';
import { setCounterpartySelection } from '../../Counterparties/counterparties';
import { provenanceSubjects, type ProvenanceResult } from '../../Provenance/provenance';
import type { Workspace } from '../../workspace';
import type { Trade } from '../tradeRecords';
import type { TradeImporter, TradeImportOptions, TradeImportResult } from '../tradeDraft';
import { fiatCurrency, parseCents, parseSats } from './amounts';
import { headerCandidates, parseCsv } from './csv';
import { detectDateOrder, isTimeZone, parseTimestamp } from './dates';
import { amounts, fiatFields, ImportCollector, isTxid, joinNotes } from './drafts';

/** Trade source of a Bisq 1 import. */
export const BISQ_SOURCE = 'bisq';

/** The platform every Bisq trade is with, suggested as the counterparty. */
export const BISQ_PLATFORM = 'Bisq';

const normalize = (value: string) =>
  value.normalize('NFC').replace(/^﻿/, '').trim().toLowerCase().replace(/\s+/g, ' ');

const HISTORY_HEADERS: readonly (readonly string[])[] = [
  [
    'Trade ID',
    'Date/Time',
    'Market',
    'Price',
    'Deviation',
    'Amount in BTC',
    'Amount',
    'Currency',
    'Transaction Fee',
    'Trade Fee BTC',
    'Trade Fee BSQ',
    'Buyer Deposit',
    'Seller Deposit',
    'Offer type',
    'Status',
  ],
  [
    'Handels-ID',
    'Datum/Zeit',
    'Markt',
    'Preis',
    'Abweichung',
    'Betrag in BTC',
    'Betrag',
    'Währung',
    'Transaktionsgebühr',
    'Handelsgebühr BTC',
    'Handelsgebühr BSQ',
    'Käufer-Kaution',
    'Verkäufer-Kaution',
    'Angebotstyp',
    'Status',
  ],
].map((headers) => headers.map(normalize));

const TRANSACTION_HEADERS: readonly (readonly string[])[] = [
  [
    'Date/Time',
    'Trade ID',
    'Details',
    'Address',
    'Transaction ID',
    'Amount in BTC',
    'Memo',
    'Confirmations',
  ],
  [
    'Datum/Zeit',
    'Handels-ID',
    'Details',
    'Adresse',
    'Transaktions-ID',
    'Betrag in BTC',
    'Notiz',
    'Bestätigungen',
  ],
].map((headers) => headers.map(normalize));

/** Column positions of tradeHistory.csv. */
const H = {
  id: 0,
  date: 1,
  market: 2,
  deviation: 4,
  btc: 5,
  volume: 6,
  currency: 7,
  feeBtc: 9,
  feeBsq: 10,
  buyerDeposit: 11,
  sellerDeposit: 12,
  offerType: 13,
  status: 14,
} as const;

/** Column positions of transactions.csv. */
const T = { tradeId: 1, details: 2, address: 3, txid: 4, btc: 5 } as const;

const matchesHeader = (cells: readonly string[], layouts: readonly (readonly string[])[]) =>
  layouts.some(
    (layout) =>
      cells.length >= layout.length && layout.every((name, i) => normalize(cells[i]) === name),
  );

const detects = (layouts: readonly (readonly string[])[]) => (text: string) =>
  headerCandidates(text).some((cells) => matchesHeader(cells, layouts));

/** True for Bisq's tradeHistory.csv in English or German. */
export const isBisqTradeHistory = detects(HISTORY_HEADERS);
/** True for Bisq's transactions.csv in English or German. */
export const isBisqTransactions = detects(TRANSACTION_HEADERS);

/** The data rows below the header of a Bisq export, with their file lines. */
function dataRows(text: string, layouts: readonly (readonly string[])[]) {
  const records = parseCsv(text);
  const header = records.findIndex((record) => matchesHeader(record.cells, layouts));
  return header < 0 ? undefined : records.slice(header + 1);
}

/** The short trade ID of a full Bisq offer or trade ID: the part before the first `-`. */
export const bisqShortId = (id: string) => id.trim().split('-')[0].trim();

type Status = 'completed' | 'cancelled' | 'mediated' | 'arbitrated' | 'bsq-swap';

/** Status texts of closed trades and offers, English and German (`portfolio.closed.*`). */
const STATUS: Record<string, Status> = {
  completed: 'completed',
  abgeschlossen: 'completed',
  canceled: 'cancelled',
  cancelled: 'cancelled',
  abgebrochen: 'cancelled',
  mediated: 'mediated',
  mediiert: 'mediated',
  arbitrated: 'arbitrated',
  vermittelt: 'arbitrated',
  // BSQ swaps show their confirmation state.
  confirmed: 'bsq-swap',
  bestätigt: 'bsq-swap',
  pending: 'bsq-swap',
};

export const BISQ_REASONS = {
  timeZone: 'Choose the time zone of the computer Bisq ran on',
  cancelled: 'Cancelled offer; no trade took place',
  mediated: 'Closed by mediation: the payout may differ from the trade. Enter it by hand.',
  arbitrated: 'Closed by arbitration: the payout differs from the trade. Enter it by hand.',
  dispute:
    'transactions.csv shows a dispute payout for this trade. Enter it by hand if it took place.',
  payoutDiffers:
    'The payout differs from the trade amount plus deposit, as after a mediation. Enter this trade by hand.',
  bsqSwap: 'BSQ swap: not imported',
  status: 'Status not recognised',
  offerType: 'Offer type not recognised',
  market: 'Market not recognised',
  noPayout: 'Not in transactions.csv: no transaction ID',
  dateOrder: 'The file does not show whether its dates are month or day first',
} as const;

/** Prefix of the reason for a trade in an altcoin or BSQ market, followed by the market. */
export const BISQ_ALTCOIN_PREFIX = 'Altcoin market, not imported. Enter it by hand: ';

/** Escrow transactions of one trade as transactions.csv lists them. */
interface EscrowRows {
  deposit?: { txid: string; sats: number };
  payout?: { txid: string; sats: number; address?: string };
  /** A dispute payout, refund or time-locked payout under this trade. */
  dispute: boolean;
}

const DISPUTE_DETAILS = new Set(
  [
    'Dispute payout',
    'Lost dispute case',
    'Refund from arbitration',
    'Refund collateral',
    'Time locked payout tx',
  ].map(normalize),
);

/** The address after "Sent to:" or "Received with:" (or their German forms). */
const addressOf = (cell: string) => {
  const token = cell.trim().split(/\s+/).pop() ?? '';
  return /^(bc1|tb1|bcrt1|[13mn2])[a-zA-Z0-9]{20,}$/.test(token) ? token : undefined;
};

/** The escrow rows of transactions.csv by short trade ID. */
function escrowRows(text: string | undefined): Map<string, EscrowRows> | undefined {
  if (text === undefined) return undefined;
  const rows = dataRows(text, TRANSACTION_HEADERS);
  if (!rows) return undefined;
  const byTrade = new Map<string, EscrowRows>();
  for (const { cells } of rows) {
    const id = bisqShortId(cells[T.tradeId] ?? '');
    if (!id) continue;
    const entry = byTrade.get(id) ?? { dispute: false };
    byTrade.set(id, entry);
    const details = normalize(cells[T.details] ?? '');
    const txid = (cells[T.txid] ?? '').trim().toLowerCase();
    let sats: number | undefined;
    try {
      sats = parseSats(cells[T.btc] ?? '');
    } catch {
      sats = undefined;
    }
    if (DISPUTE_DETAILS.has(details)) entry.dispute = true;
    else if (details === 'multisig deposit' && isTxid(txid) && sats !== undefined)
      entry.deposit = { txid, sats: Math.abs(sats) };
    else if (details === 'multisig payout' && isTxid(txid) && sats !== undefined)
      entry.payout = { txid, sats, address: addressOf(cells[T.address] ?? '') };
  }
  return byTrade;
}

/** `2.50%` as 2.5; `N/A` (a fixed-price offer) as none. */
function deviationPercent(cell: string): number | undefined {
  const match = /^([+-]?\d+(?:\.\d+)?)\s*%$/.exec(cell.trim());
  return match ? Number(match[1]) : undefined;
}

const NUMERIC_SLASH = /^\s*\d{1,2}\/\d{1,2}\/\d{4}\b/;

/**
 * The fiat currency of a market, or the market itself for an altcoin or BSQ market. Bisq writes
 * fiat markets `BTC/EUR` and altcoin markets `XMR/BTC`; a fiat code before `/BTC` is read as fiat.
 */
function marketOf(cell: string): { fiat: string } | { altcoin: string } | undefined {
  const market = cell.trim().toUpperCase();
  let match = /^BTC\/([A-Z0-9]{2,10})$/.exec(market);
  if (match) return { fiat: match[1] };
  match = /^([A-Z0-9]{2,10})\/BTC$/.exec(market);
  if (match) return fiatCurrency(match[1]) ? { fiat: match[1] } : { altcoin: market };
  return undefined;
}

/** The user's side of the trade: `Buy BTC`, `Sell BTC`, `BTC kaufen`, `BTC verkaufen`. */
function sideOf(cell: string): 'buy' | 'sell' | undefined {
  const text = normalize(cell);
  if (!/\b(btc|bitcoin)\b/.test(text)) return undefined;
  if (/\bsell\b|verkaufen/.test(text)) return 'sell';
  if (/\bbuy\b|kaufen/.test(text)) return 'buy';
  return undefined;
}

/**
 * Reads tradeHistory.csv, with transactions.csv as `options.companion` when given. Each
 * completed trade in a fiat market is one buy or sell of the trade amount at the fiat volume,
 * with the Bisq trade fee in BTC as its fee and the offer's deviation from the market price as
 * its premium. With transactions.csv a buy carries its payout transaction and payout address,
 * a sale its deposit transaction, so the ledger can suggest the transaction.
 *
 * Left out, with a reason: cancelled offers (ignored), trades closed by mediation or arbitration
 * or whose payout in transactions.csv is not the trade amount plus deposit (buyer) or the
 * deposit (seller), dispute payouts, BSQ swaps and altcoin markets. No time is read without a
 * time zone.
 */
export function parseBisqTradeHistory(
  text: string,
  options: TradeImportOptions = {},
): TradeImportResult {
  const zone = options.timeZone && isTimeZone(options.timeZone) ? options.timeZone : undefined;
  const out = new ImportCollector(BISQ_SOURCE, zone);
  const rows = dataRows(text, HISTORY_HEADERS) ?? [];
  const escrow = escrowRows(options.companion);
  const dates = rows.map((row) => row.cells[H.date] ?? '');
  const slashOrder = dates.some((date) => NUMERIC_SLASH.test(date))
    ? detectDateOrder(dates)
    : undefined;
  for (const { line, cells } of rows) {
    out.row(line, () => {
      if (cells.every((cell) => !cell.trim())) return;
      if (cells.length < HISTORY_HEADERS[0].length) {
        out.skip(line, 'Row not recognised');
        return;
      }
      const status = STATUS[normalize(cells[H.status])];
      if (status === 'cancelled') return out.skip(line, BISQ_REASONS.cancelled, true);
      if (status === 'mediated') return out.skip(line, BISQ_REASONS.mediated);
      if (status === 'arbitrated') return out.skip(line, BISQ_REASONS.arbitrated);
      if (status === 'bsq-swap') return out.skip(line, BISQ_REASONS.bsqSwap);
      if (status !== 'completed') return out.skip(line, BISQ_REASONS.status);
      const market = marketOf(cells[H.market]);
      if (!market) return out.skip(line, BISQ_REASONS.market);
      if ('altcoin' in market) return out.skip(line, BISQ_ALTCOIN_PREFIX + market.altcoin);
      const kind = sideOf(cells[H.offerType]);
      if (!kind) return out.skip(line, BISQ_REASONS.offerType);
      if (!zone) return out.skip(line, BISQ_REASONS.timeZone);
      const date = cells[H.date];
      if (NUMERIC_SLASH.test(date) && !slashOrder) return out.skip(line, BISQ_REASONS.dateOrder);
      const occurredAt = parseTimestamp(date.replace(/[  ]/g, ' '), {
        timeZone: zone,
        monthFirst: slashOrder === 'mdy',
      });
      const sats = parseSats(cells[H.btc]) ?? 0;
      const id = cells[H.id].trim();
      const rows = escrow?.get(bisqShortId(id));
      if (rows?.dispute) return out.skip(line, BISQ_REASONS.dispute);
      const deposit = parseSats(cells[kind === 'buy' ? H.buyerDeposit : H.sellerDeposit]);
      const expectedPayout = kind === 'buy' ? sats + (deposit ?? 0) : deposit;
      if (rows?.payout && (deposit === undefined || rows.payout.sats !== expectedPayout))
        return out.skip(line, BISQ_REASONS.payoutDiffers);
      const escrowTx = kind === 'buy' ? rows?.payout : rows?.deposit;
      const feeSats = Math.abs(parseSats(cells[H.feeBtc]) ?? 0);
      const bsqFee = cells[H.feeBsq].trim();
      const premium = deviationPercent(cells[H.deviation]);
      out.add(
        line,
        {
          kind,
          occurredAt: occurredAt ?? '',
          sats,
          ...amounts(
            fiatFields(parseCents(cells[H.volume]), market.fiat),
            feeSats ? { feeAmount: feeSats, feeCurrency: 'BTC' } : {},
            joinNotes(bsqFee && /[1-9]/.test(bsqFee) ? `Bisq trade fee ${bsqFee} BSQ` : undefined),
          ),
          ...(premium !== undefined && { premiumPercent: premium }),
          externalRef: id,
          ...(escrowTx && { txid: escrowTx.txid }),
          ...(kind === 'buy' && rows?.payout?.address && { address: rows.payout.address }),
        },
        escrow && !escrowTx ? [BISQ_REASONS.noPayout] : [],
      );
    });
  }
  return out.result();
}

export const bisqImporter: TradeImporter = {
  id: 'bisq',
  label: 'Bisq 1 (trade history)',
  venueName: BISQ_PLATFORM,
  detect: isBisqTradeHistory,
  parse: parseBisqTradeHistory,
  asksTimeZone: true,
  companion: { fileName: 'transactions.csv', detect: isBisqTransactions },
  counterpartyName: BISQ_PLATFORM,
};

/** One escrow round trip of a Bisq trade: the user's deposit output and the payout to them. */
export interface BisqEscrowSuggestion {
  /** The Bisq trade in the ledger. */
  tradeId: string;
  /** Bisq's short trade ID. */
  externalRef?: string;
  kind: 'buy' | 'sell';
  /** The 2-of-2 escrow output the user's deposit transaction paid (`out:<txid>:<vout>`). */
  outflowOutputIds: string[];
  /** The payout transaction that returned the user's deposit (and, for a buy, the bitcoin). */
  inflowTransactionId: string;
}

/** The note of a confirmed escrow link. */
export const bisqEscrowNote = (externalRef: string | undefined) =>
  externalRef ? `Bisq escrow, trade ${externalRef}` : 'Bisq escrow';

/**
 * Escrow links to suggest for imported Bisq trades, from the loaded transactions: for a buy, its
 * payout transaction (an inflow spending one output) and the deposit output it spends; for a
 * sale, its deposit transaction and the one inflow spending its escrow output. The escrow output
 * must be a payable outside output of a wallet payment, not yet linked or paid into an own
 * account. Trades without a transaction, payouts already linked and ambiguous cases are left
 * out. Nothing is linked until the user confirms.
 */
export function suggestBisqEscrowLinks(
  result: Pick<ProvenanceResult, 'transactions' | 'bridges'>,
  transactions: Readonly<Record<string, Pick<Transaction, 'txid' | 'vin'>>>,
  trades: readonly Pick<
    Trade,
    'id' | 'kind' | 'source' | 'txid' | 'reportedTxid' | 'externalRef'
  >[],
): BisqEscrowSuggestion[] {
  const bisq = trades.filter(
    (trade) =>
      trade.source === BISQ_SOURCE &&
      (trade.kind === 'buy' || trade.kind === 'sell') &&
      (trade.txid ?? trade.reportedTxid),
  );
  if (!bisq.length) return [];
  /** Outside outputs of wallet payments that may be an escrow, by output ID. */
  const payable = new Map<string, string>();
  for (const transaction of result.transactions.values())
    if (!transaction.chain && transaction.ownInputIds.length)
      for (const output of transaction.externalOutputs)
        if (output.payable && !output.bridged)
          payable.set(output.outputId, transaction.transactionId);
  /** The one output an inflow spends, for inflows not linked yet that spend exactly one. */
  const singleInput = (txid: string): string | undefined => {
    const transaction = result.transactions.get(txid);
    if (!transaction || transaction.chain || transaction.kind !== 'inflow') return undefined;
    if (result.bridges.get(txid)?.kind === 'link') return undefined;
    const vin = transactions[txid]?.vin ?? [];
    if (vin.length !== 1 || !vin[0].txid || vin[0].vout === undefined) return undefined;
    return `out:${vin[0].txid.toLowerCase()}:${vin[0].vout}`;
  };
  const spenders = new Map<string, string[]>();
  for (const transaction of result.transactions.values()) {
    const spent = singleInput(transaction.transactionId);
    if (spent && payable.has(spent))
      spenders.set(spent, [...(spenders.get(spent) ?? []), transaction.transactionId]);
  }
  const suggestions: BisqEscrowSuggestion[] = [];
  const seen = new Set<string>();
  for (const trade of bisq) {
    const txid = (trade.txid ?? trade.reportedTxid)!.toLowerCase();
    const kind = trade.kind as 'buy' | 'sell';
    let pair: { output: string; inflow: string } | undefined;
    if (kind === 'buy') {
      const output = singleInput(txid);
      if (output && payable.has(output)) pair = { output, inflow: txid };
    } else {
      const outputs = (result.transactions.get(txid)?.externalOutputs ?? []).filter(
        (output) => payable.has(output.outputId) && spenders.get(output.outputId)?.length === 1,
      );
      if (outputs.length === 1)
        pair = { output: outputs[0].outputId, inflow: spenders.get(outputs[0].outputId)![0] };
    }
    if (!pair || seen.has(pair.inflow) || seen.has(pair.output)) continue;
    seen.add(pair.inflow);
    seen.add(pair.output);
    suggestions.push({
      tradeId: trade.id,
      ...(trade.externalRef && { externalRef: trade.externalRef }),
      kind,
      outflowOutputIds: [pair.output],
      inflowTransactionId: pair.inflow,
    });
  }
  return suggestions;
}

/**
 * Confirms escrow links, one per suggestion, as one edit. The link gives the payout the
 * provenance of the deposit the user paid in. The bitcoin a buy received come from Bisq: the
 * trade's counterparty is assigned as the payout's sender, so the purchase keeps the platform
 * as its source beside the returned deposit.
 */
export function linkBisqEscrows(
  workspace: Workspace,
  suggestions: readonly BisqEscrowSuggestion[],
  result: Pick<ProvenanceResult, 'transactions' | 'outputs'>,
  createId: () => string = () => crypto.randomUUID(),
): Workspace {
  let next = workspace;
  for (const suggestion of suggestions) {
    next = linkInflowToOutflows(next, {
      id: createId(),
      inflowTransactionId: suggestion.inflowTransactionId,
      outflowOutputIds: suggestion.outflowOutputIds,
      provider: 'other',
      note: bisqEscrowNote(suggestion.externalRef),
    });
    if (suggestion.kind !== 'buy') continue;
    const partyId = next.trades?.entries.find(
      (trade) => trade.id === suggestion.tradeId,
    )?.counterpartyId;
    if (!partyId || !next.counterparties?.definitions.some((party) => party.id === partyId))
      continue;
    const payout = result.transactions.get(suggestion.inflowTransactionId);
    const anchors = (payout?.ownOutputIds ?? []).map((id) => ({
      id,
      walletIds: result.outputs.get(id)?.walletIds ?? [],
    }));
    for (const subject of provenanceSubjects(suggestion.inflowTransactionId, 'received', anchors))
      next = setCounterpartySelection(next, partyId, subject, 'all');
  }
  return next;
}
