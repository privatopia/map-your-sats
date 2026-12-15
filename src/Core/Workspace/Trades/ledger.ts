import { venueStatementMatches } from './venueTransferMatching';
import { isBtcCredit, isFiatMovement } from './tradeKinds';
import { canonicalAddress } from '../entityReferences';
import { counterpartyReference } from '../annotationReferences';
import { fiatPrices, MIN_PREMIUM_PERCENT, type FiatCurrency } from '../Annotations/fiat';
import type { RampKind } from '../Counterparties/counterpartyRecords';
import { counterpartyClass } from '../Counterparties/rampProfiles';
import {
  transactionProvenanceStatus,
  type ProvenanceResult,
  type ProvenanceStatus,
  type TransactionProvenance,
} from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { isBisqImport, type Trade, type TradeKind } from './tradeRecords';
import { dayAveragePrice, priceAt as lookupPrice, type PriceSeries } from './prices/priceSeries';
import {
  activeLiquidTxids,
  liquidSpendingWalletIds,
  liquidSwapSuggestions,
  liquidTransactionTime,
  type LiquidSwapSuggestions,
} from './liquidSwapTrades';
import {
  lightningPaymentSuggestions,
  type LightningPaymentSuggestions,
} from './lightningPaymentTrades';
import { assetSwapSuggestions, type AssetSwapSuggestions } from './assetSwapTrades';
import { isAssetSwapMedium } from './taxSources';

/**
 * The ledger: one row per trade with everything the Buys & sells table, filters, KPIs,
 * charts and exports need. Values the trade leaves to its linked transaction (kind, BTC
 * amount, date, wallet, counterparty, class) are derived here, never stored.
 */

/** A market price and whether it is the market at the trade's own moment. */
export interface MarketQuote {
  price: number;
  /** False for a trade recorded without a time or a price source whose points around it are
   * more than a few hours apart. Only a precise quote yields a derived premium. */
  precise: boolean;
}

/** Market price per BTC on a date, from the user's price source; unknown is `undefined`.
 * A series-backed source also answers `quote` for a trade, with a time or as a civil date
 * (`YYYY-MM-DD`); without it every price counts as precise. */
export type PriceAt = ((date: Date) => number | undefined) & {
  quote?: (time: number, day?: string) => MarketQuote | undefined;
};

/** A cached price series as a `PriceAt`, interpolated at the requested moment; undefined
 * without a series. A trade with only a date is compared with that day's average in
 * Germany. A price implied by a premium the user entered wins over it in `ledgerRow`, as
 * in `resolvePrice`. */
export function seriesPriceAt(
  series: Pick<PriceSeries, 'points'> | undefined,
): PriceAt | undefined {
  if (!series?.points.length) return undefined;
  const at = (date: Date) => {
    const lookup = lookupPrice(series, date);
    return lookup ? lookup.cents / 100 : undefined;
  };
  return Object.assign(at, {
    quote: (time: number, day?: string): MarketQuote | undefined => {
      const lookup = day ? dayAveragePrice(series, day) : lookupPrice(series, new Date(time));
      return (
        lookup && { price: lookup.cents / 100, precise: !day && lookup.resolution === 'hourly' }
      );
    },
  });
}

function marketQuote(
  priceAt: PriceAt | undefined,
  time: number,
  occurredAt: string | undefined,
): MarketQuote | undefined {
  if (!priceAt) return undefined;
  if (priceAt.quote) return priceAt.quote(time, occurredAt?.length === 10 ? occurredAt : undefined);
  const price = priceAt(new Date(time));
  return price === undefined ? undefined : { price, precise: true };
}

/** Information a trade still needs; the ledger marks such a row with "?". Deposits and
 * withdrawals move bitcoin between the user's own places and need nothing for tax, unless
 * one was sent to someone else or paid a BTC fee. */
export type TradeIssue = 'link' | 'kind' | 'sats' | 'date' | 'fiat' | 'transaction-not-loaded';

/** Recorded facts that contradict each other; the ledger marks such a row with "!". */
export type TradeWarning = 'direction';

export type KycGroup = 'kyc' | 'nokyc' | 'mixed' | 'unknown';

export interface LedgerRow {
  trade: Trade;
  /** Explicit pair or a unique matching entry in imported statements. */
  transferPeerId?: string;
  /** Who received a withdrawal: the trade's own "sent to someone else" mark (true or false)
   * wins, then the decision about its reported address. `rejected` means someone else;
   * absent or `confirmed`, the bitcoin stayed the user's. */
  withdrawalOwner?: 'confirmed' | 'rejected' | 'unknown';
  id: string;
  kind?: TradeKind;
  /** Effective date: recorded, or the linked transaction's block time. */
  occurredAt?: string;
  /** Milliseconds since the epoch of `occurredAt`, for sorting and charts. */
  time?: number;
  sats?: number;
  fiatAmount?: number;
  fiatCurrency: FiatCurrency;
  /** Fee in the trade's fiat currency. */
  feeFiat?: number;
  /** Fee charged in bitcoin, in sats. */
  feeSats?: number;
  /** Fiat per BTC of the trade. */
  price?: number;
  /** Fiat per BTC including a fiat fee (buys add it, sells subtract it). */
  netPrice?: number;
  /** Market price per BTC: from the price source, or implied by an entered premium. From the
   * source it may be a day's average or come from coarse points; see `MarketQuote`. */
  marketPrice?: number;
  premiumPercent?: number;
  premiumSource?: 'entered' | 'derived';
  /** Premium in fiat: what the trade price differs from the market price for this BTC. */
  premiumFiat?: number;
  /** Own wallets that received or sent the bitcoin. */
  walletIds: readonly string[];
  accountId?: string;
  /** The counterparty shown: recorded, else the linked transaction's sender or recipient,
   * else the venue account's counterparty. */
  counterpartyId?: string;
  partnerId?: string;
  rampKind?: RampKind;
  platform?: string;
  kycStatus?: ProvenanceStatus;
  kycGroup: KycGroup;
  paymentAccountId?: string;
  /** `transaction`: linked to a Bitcoin or a Liquid transaction, or to a Lightning ledger
   * entry (version 11). */
  link: 'transaction' | 'account' | 'missing';
  issues: readonly TradeIssue[];
  warnings: readonly TradeWarning[];
}

export interface TradeLedger {
  rows: LedgerRow[];
  /** Rows that need information, in ledger order: the "Next missing" sequence. */
  missing: LedgerRow[];
  /** Liquid swaps: suggested sales and purchases the user confirms, and swaps whose earlier
   * trade waits to be linked again. Absent without Liquid chain data. */
  liquidSwaps?: LiquidSwapSuggestions;
  /** Lightning payments the user explained as sent to someone else: suggested sales at market
   * price (decision T4). Absent without Lightning ledgers. */
  lightningPayments?: LightningPaymentSuggestions;
  /** Round trips through another asset: suggested sales out and purchases back at market price
   * (decision T5). Absent without such a link. */
  assetSwaps?: AssetSwapSuggestions;
}

type LedgerWorkspace = Pick<
  Workspace,
  'chainData' | 'counterparties' | 'annotations' | 'trades' | 'wallets'
> &
  Partial<Pick<Workspace, 'lightning'>>;

/** Milliseconds of a calendar date (UTC midnight) or timestamp; undefined when invalid. */
export function tradeTime(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const time = Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value);
  return Number.isNaN(time) ? undefined : time;
}

export function kycGroupOf(status: ProvenanceStatus | undefined): KycGroup {
  if (status === 'kyc' || status === 'kyc+unknown') return 'kyc';
  if (status === 'nokyc' || status === 'nokyc+unknown') return 'nokyc';
  if (status === 'mixed') return 'mixed';
  return 'unknown';
}

/** Direction of a linked transaction, as a trade kind. */
function transactionKind(transaction: TransactionProvenance): 'buy' | 'sell' | undefined {
  if (transaction.kind === 'inflow') return 'buy';
  if (transaction.kind === 'outflow') return 'sell';
  return undefined;
}

/** BTC the wallets received in a transaction. */
export function receivedSats(
  result: Pick<ProvenanceResult, 'outputs'>,
  transaction: TransactionProvenance,
): number {
  return transaction.ownOutputIds.reduce(
    (sum, id) => sum + (result.outputs.get(id)?.valueSats ?? 0),
    0,
  );
}

/** BTC the wallets paid to outside outputs in a transaction (change excluded). Undefined when
 * a confidential Liquid output hides its amount: the sum of the visible ones is not the total. */
export function paidSats(transaction: TransactionProvenance): number | undefined {
  let sats = 0;
  for (const output of transaction.externalOutputs) {
    if (!output.payable) continue;
    if (output.valueUnknown) return undefined;
    sats += output.valueSats;
  }
  return sats;
}

const incoming = (kind: TradeKind | undefined) =>
  isBtcCredit(kind) || kind === 'buy' || kind === 'withdrawal';

function counterpartyProfile(workspace: LedgerWorkspace, id: string | undefined) {
  return id ? workspace.counterparties?.definitions.find((party) => party.id === id) : undefined;
}

export function counterpartyLabel(
  workspace: Pick<Workspace, 'annotations'>,
  id: string | undefined,
): string | undefined {
  return id
    ? workspace.annotations.entities[counterpartyReference(id)]?.label || undefined
    : undefined;
}

function classStatus(
  workspace: LedgerWorkspace,
  counterpartyId: string | undefined,
): ProvenanceStatus | undefined {
  if (!counterpartyId) return undefined;
  const kind = counterpartyClass(workspace, counterpartyId);
  return kind === 'kyc' ? 'kyc' : kind === 'noKyc' ? 'nokyc' : undefined;
}

/** Derive one row. `priceAt` adds market prices and derived premiums where it knows them. */
export function ledgerRow(
  workspace: LedgerWorkspace,
  trade: Trade,
  provenance: ProvenanceResult | undefined,
  priceAt?: PriceAt,
  transferPeer?: Trade,
  destination?: { walletId?: string; owner: NonNullable<LedgerRow['withdrawalOwner']> },
  activeLiquid?: ReadonlySet<string>,
): LedgerRow {
  const transferPeerId = transferPeer?.id ?? trade.pairedTransferId;
  const transaction = trade.txid ? provenance?.transactions.get(trade.txid) : undefined;
  const loaded = trade.txid ? !!workspace.chainData.transactions[trade.txid] : false;
  // Only an active Liquid transaction is evidence for its trade: one that left the chain
  // (`inactive`), was replaced by a conflicting spend, or descends from such a one is not.
  const liquidLoaded =
    trade.liquidTxid !== undefined &&
    (activeLiquid ?? activeLiquidTxids(workspace)).has(trade.liquidTxid);
  // A Lightning entry (version 11) is the evidence of a trade received or paid over Lightning.
  const entryRef = trade.lightningEntry;
  const entryLoaded =
    entryRef !== undefined &&
    !!workspace.lightning?.ledgers.some(
      (ledger) =>
        ledger.counterpartyId.toLowerCase() === entryRef.counterpartyId.toLowerCase() &&
        ledger.entries.some((entry) => entry.id === entryRef.entryId),
    );
  const account = trade.accountId
    ? workspace.trades?.venueAccounts?.find((entry) => entry.id === trade.accountId)
    : undefined;
  const kind = trade.kind ?? (transaction ? transactionKind(transaction) : undefined);
  // The deposit identifies the principal actually moved. Keep the original statement
  // amount on the trade so editing or unlinking never changes the imported evidence.
  const sats =
    (trade.kind === 'withdrawal' ? transferPeer?.sats : undefined) ??
    trade.sats ??
    // A Bisq payout includes the returned deposit. Never infer a cleared trade amount from it.
    (transaction && provenance && !isBisqImport(trade)
      ? incoming(kind)
        ? receivedSats(provenance, transaction) || undefined
        : paidSats(transaction) || undefined
      : undefined);
  const blockTime = trade.txid
    ? workspace.chainData.transactions[trade.txid]?.status?.blocktime
    : undefined;
  const occurredAt =
    trade.occurredAt ??
    (blockTime !== undefined ? new Date(blockTime * 1000).toISOString() : undefined) ??
    (trade.liquidTxid ? liquidTransactionTime(workspace, trade.liquidTxid) : undefined);
  const time = tradeTime(occurredAt);
  const fiatCurrency = trade.fiatCurrency ?? 'EUR';
  const feeFiat =
    trade.feeCurrency && trade.feeCurrency !== 'BTC' && trade.feeCurrency === fiatCurrency
      ? trade.feeAmount
      : undefined;
  // A fee booking's own BTC amount is a BTC fee, also beside a fee charged in fiat, which
  // counts as well (`feeFiat`).
  const feeSats =
    trade.feeCurrency === 'BTC'
      ? trade.feeAmount
      : kind === 'fee' && (!!sats || trade.feeAmount === undefined)
        ? sats
        : undefined;
  const prices = fiatPrices(
    trade.fiatAmount === undefined
      ? undefined
      : {
          currency: fiatCurrency,
          amount: trade.fiatAmount,
          ...(trade.premiumPercent !== undefined && { premiumPercent: trade.premiumPercent }),
          ...(feeFiat !== undefined && { feeAmount: feeFiat, feeCurrency: fiatCurrency }),
        },
    sats,
    kind === 'sell' ? 'received' : 'paid',
  );
  const quoted =
    time !== undefined && !isFiatMovement(kind) && !isBtcCredit(kind) && fiatCurrency === 'EUR'
      ? marketQuote(priceAt, time, occurredAt)
      : undefined;
  const quote = quoted && quoted.price > 0 ? quoted : undefined;
  // A manual price (implied by an entered premium) wins over the price source. The premium
  // compares the trade price without fees with the market at the trade's moment; a day's
  // average or a coarse series is no basis for it.
  const marketPrice = prices.marketPrice ?? quote?.price;
  // A difference worth less than half a cent on the whole trade is rounding, not a premium.
  const premiumPercent =
    trade.premiumPercent ??
    (prices.price !== undefined && quote?.precise
      ? sats !== undefined && (Math.abs(prices.price - quote.price) * sats) / 1e8 < 0.005
        ? 0
        : (prices.price / quote.price - 1) * 100
      : undefined);
  const premiumFiat =
    trade.fiatAmount !== undefined &&
    premiumPercent !== undefined &&
    premiumPercent > MIN_PREMIUM_PERCENT
      ? trade.fiatAmount - trade.fiatAmount / (1 + premiumPercent / 100)
      : undefined;
  const receivingWallet = destination?.walletId;
  const walletIds = transaction
    ? incoming(kind)
      ? transaction.outputWalletIds
      : transaction.inputWalletIds
    : trade.walletId
      ? [trade.walletId]
      : receivingWallet
        ? [receivingWallet]
        : trade.liquidTxid
          ? liquidSpendingWalletIds(workspace, trade.liquidTxid)
          : [];
  const linkedParty = transaction
    ? incoming(kind)
      ? transaction.assignedSenderIds[0]
      : transaction.recipientIds[0]
    : undefined;
  const counterpartyId = trade.counterpartyId ?? linkedParty ?? account?.counterpartyId;
  const profile = counterpartyProfile(workspace, counterpartyId);
  const kycStatus =
    transaction && provenance
      ? transactionProvenanceStatus(
          provenance,
          transaction.transactionId,
          incoming(kind) ? 'received' : 'sent',
        )
      : (classStatus(workspace, account?.counterpartyId) ??
        classStatus(workspace, trade.counterpartyId));
  // A withdrawal paired with a deposit on another own account stays the user's. Otherwise
  // the trade's own mark wins: true is someone else, false is still the user's, and only an
  // absent mark falls back to the decision about its address.
  const marked = kind === 'withdrawal' && !transferPeerId ? trade.sentToSomeoneElse : undefined;
  const withdrawalOwner =
    marked === undefined
      ? destination?.owner
      : marked
        ? ('rejected' as const)
        : destination?.owner === 'confirmed'
          ? ('confirmed' as const)
          : undefined;
  const gift = kind === 'withdrawal' && withdrawalOwner === 'rejected';
  const issues: TradeIssue[] = [];
  const movement = kind === 'withdrawal' || kind === 'deposit';
  if (movement) {
    // Only a gift's amount and date, or the date of a BTC fee, enter the tax calculation.
    if (gift && sats === undefined) issues.push('sats');
    if ((gift || feeSats) && time === undefined) issues.push('date');
  } else {
    // A purchase entered to cover a sale may predate every recorded account.
    if (
      !trade.txid &&
      !trade.liquidTxid &&
      !entryRef &&
      !trade.accountId &&
      trade.source !== 'manual'
    )
      issues.push('link');
    if (
      (trade.txid && !loaded) ||
      (trade.liquidTxid && !liquidLoaded) ||
      (entryRef && !entryLoaded)
    )
      issues.push('transaction-not-loaded');
    if (!kind) issues.push('kind');
    if (kind === 'fee' ? trade.feeAmount === undefined && !feeSats : sats === undefined)
      issues.push('sats');
    if (time === undefined) issues.push('date');
  }
  // A buy or sell without an amount needs one. German FIFO meanwhile values it at the market
  // price of its date (`pooledFifo`), so the question never blocks the tax calculation.
  if ((kind === 'buy' || kind === 'sell') && trade.fiatAmount === undefined) issues.push('fiat');
  const warnings: TradeWarning[] = [];
  if (transaction && kind) {
    const fits = incoming(kind)
      ? transaction.kind === 'inflow' || transaction.kind === 'mixed'
      : kind === 'fee' ||
        ((transaction.kind === 'outflow' || transaction.kind === 'mixed') &&
          transaction.externalOutputs.some((output) => output.payable));
    if (!fits) warnings.push('direction');
  }
  return {
    trade,
    ...(transferPeerId && { transferPeerId }),
    ...(withdrawalOwner && { withdrawalOwner }),
    id: trade.id,
    kind,
    occurredAt,
    time,
    sats,
    fiatAmount: trade.fiatAmount,
    fiatCurrency,
    feeFiat,
    feeSats,
    price: prices.price,
    netPrice: prices.netPrice,
    marketPrice,
    premiumPercent,
    premiumSource:
      trade.premiumPercent !== undefined
        ? 'entered'
        : premiumPercent !== undefined
          ? 'derived'
          : undefined,
    premiumFiat,
    walletIds,
    accountId: account?.id,
    counterpartyId,
    partnerId: trade.partnerId,
    rampKind: profile?.rampKind,
    platform: profile?.platform,
    kycStatus,
    kycGroup: kycGroupOf(kycStatus),
    paymentAccountId: trade.paymentAccountId,
    link:
      trade.txid || trade.liquidTxid || entryRef ? 'transaction' : account ? 'account' : 'missing',
    issues,
    warnings,
  };
}

/** Rows in time order (undated last, then by ID) with the "Next missing" sequence. */
export function buildTradeLedger(
  workspace: LedgerWorkspace & Pick<Workspace, 'network'>,
  provenance: ProvenanceResult | undefined,
  priceAt?: PriceAt,
): TradeLedger {
  const entries = workspace.trades?.entries ?? [];
  const { automatic, destinations } = venueStatementMatches(workspace);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const activeLiquid = activeLiquidTxids(workspace);
  const rows = entries
    .map((trade) =>
      ledgerRow(
        workspace,
        trade,
        provenance,
        priceAt,
        byId.get(trade.pairedTransferId ?? automatic.get(trade.id) ?? ''),
        automatic.has(trade.id) ? undefined : destinations.get(trade.id),
        activeLiquid,
      ),
    )
    .sort(
      (a, b) =>
        (a.time ?? Number.POSITIVE_INFINITY) - (b.time ?? Number.POSITIVE_INFINITY) ||
        a.id.localeCompare(b.id),
    );
  return {
    rows,
    missing: rows.filter((row) => row.issues.length > 0),
    ...(workspace.chainData.liquid && { liquidSwaps: liquidSwapSuggestions(workspace) }),
    ...(workspace.lightning?.ledgers.length && {
      lightningPayments: lightningPaymentSuggestions(workspace),
    }),
    ...(workspace.annotations.bridges?.some((bridge) => isAssetSwapMedium(bridge.medium)) && {
      assetSwaps: assetSwapSuggestions(workspace, provenance),
    }),
  };
}

/** Withdrawals whose receiving address no decision covers, grouped by that exact address.
 * Optional for tax; the Graph's address tool offers them for a decision. */
export function withdrawalAddressQuestions(ledger: TradeLedger): Map<string, LedgerRow[]> {
  const questions = new Map<string, LedgerRow[]>();
  for (const row of ledger.rows) {
    if (
      !row.trade.address ||
      row.kind !== 'withdrawal' ||
      row.withdrawalOwner !== 'unknown' ||
      row.trade.txid ||
      row.transferPeerId ||
      row.walletIds.length
    )
      continue;
    const address = canonicalAddress(row.trade.address);
    const group = questions.get(address);
    if (group) group.push(row);
    else questions.set(address, [row]);
  }
  return questions;
}

/** The row after `currentId` that needs information, wrapping around; the first without one. */
export function nextMissing(ledger: TradeLedger, currentId?: string): LedgerRow | undefined {
  if (!ledger.missing.length) return undefined;
  const index = currentId ? ledger.missing.findIndex((row) => row.id === currentId) : -1;
  return ledger.missing[(index + 1) % ledger.missing.length];
}

/**
 * The ledger rows in the order German FIFO receives them. Ties follow the order of the input.
 * Trades are stored in import (statement row) order and edits keep their position, so that
 * order is their position in the records.
 */
export function fifoInputRows(
  workspace: Pick<Workspace, 'trades'>,
  rows: readonly LedgerRow[],
): LedgerRow[] {
  const position = new Map((workspace.trades?.entries ?? []).map((t, i) => [t.id, i]));
  return [...rows].sort(
    (a, b) =>
      (position.get(a.id) ?? Number.POSITIVE_INFINITY) -
      (position.get(b.id) ?? Number.POSITIVE_INFINITY),
  );
}
