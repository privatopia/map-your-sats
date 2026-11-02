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
import type { Trade, TradeKind } from './tradeRecords';
import { priceAt as lookupPrice, type PriceSeries } from './prices/priceSeries';

/**
 * The ledger: one row per trade with everything the Buys & sells table, filters, KPIs,
 * charts and exports need. Values the trade leaves to its linked transaction (kind, BTC
 * amount, date, wallet, counterparty, class) are derived here, never stored.
 */

/** Market price per BTC on a date, from the user's price source; unknown is `undefined`. */
export type PriceAt = (date: Date) => number | undefined;

/** A cached price series as a `PriceAt`; undefined without a series. A price implied by a
 * premium the user entered wins over it in `ledgerRow`, as in `resolvePrice`. */
export function seriesPriceAt(
  series: Pick<PriceSeries, 'points'> | undefined,
): PriceAt | undefined {
  if (!series?.points.length) return undefined;
  return (date) => {
    const lookup = lookupPrice(series, date);
    return lookup ? lookup.cents / 100 : undefined;
  };
}

/** Information a trade still needs; the ledger marks such a row with "?". */
export type TradeIssue =
  'link' | 'account' | 'kind' | 'sats' | 'date' | 'fiat' | 'transaction-not-loaded';

/** Recorded facts that contradict each other; the ledger marks such a row with "!". */
export type TradeWarning = 'direction';

export type KycGroup = 'kyc' | 'nokyc' | 'mixed' | 'unknown';

export interface LedgerRow {
  trade: Trade;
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
  /** Market price per BTC: from the price source, or implied by an entered premium. */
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
  link: 'transaction' | 'account' | 'missing';
  issues: readonly TradeIssue[];
  warnings: readonly TradeWarning[];
}

export interface TradeLedger {
  rows: LedgerRow[];
  /** Rows that need information, in ledger order: the "Next missing" sequence. */
  missing: LedgerRow[];
}

type LedgerWorkspace = Pick<
  Workspace,
  'chainData' | 'counterparties' | 'annotations' | 'trades' | 'wallets'
>;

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

/** BTC the wallets paid to outside outputs in a transaction (change excluded). */
export function paidSats(transaction: TransactionProvenance): number {
  return transaction.externalOutputs.reduce(
    (sum, output) => sum + (output.payable ? output.valueSats : 0),
    0,
  );
}

const incoming = (kind: TradeKind | undefined) => kind === 'buy' || kind === 'withdrawal';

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
): LedgerRow {
  const transaction = trade.txid ? provenance?.transactions.get(trade.txid) : undefined;
  const loaded = trade.txid ? !!workspace.chainData.transactions[trade.txid] : false;
  const account = trade.accountId
    ? workspace.trades?.venueAccounts?.find((entry) => entry.id === trade.accountId)
    : undefined;
  const kind = trade.kind ?? (transaction ? transactionKind(transaction) : undefined);
  const sats =
    trade.sats ??
    (transaction && provenance
      ? incoming(kind)
        ? receivedSats(provenance, transaction) || undefined
        : paidSats(transaction) || undefined
      : undefined);
  const blockTime = trade.txid
    ? workspace.chainData.transactions[trade.txid]?.status?.blocktime
    : undefined;
  const occurredAt =
    trade.occurredAt ??
    (blockTime !== undefined ? new Date(blockTime * 1000).toISOString() : undefined);
  const time = tradeTime(occurredAt);
  const fiatCurrency = trade.fiatCurrency ?? 'EUR';
  const feeFiat =
    trade.feeCurrency && trade.feeCurrency !== 'BTC' && trade.feeCurrency === fiatCurrency
      ? trade.feeAmount
      : undefined;
  const feeSats = trade.feeCurrency === 'BTC' ? trade.feeAmount : undefined;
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
    time !== undefined && fiatCurrency === 'EUR' ? priceAt?.(new Date(time)) : undefined;
  // A manual price (implied by an entered premium) wins over the price source.
  const marketPrice = prices.marketPrice ?? (quoted && quoted > 0 ? quoted : undefined);
  const premiumPercent =
    trade.premiumPercent ??
    (prices.price !== undefined && marketPrice
      ? (prices.price / marketPrice - 1) * 100
      : undefined);
  const premiumFiat =
    trade.fiatAmount !== undefined &&
    premiumPercent !== undefined &&
    premiumPercent > MIN_PREMIUM_PERCENT
      ? trade.fiatAmount - trade.fiatAmount / (1 + premiumPercent / 100)
      : undefined;
  const walletIds = transaction
    ? incoming(kind)
      ? transaction.outputWalletIds
      : transaction.inputWalletIds
    : trade.walletId
      ? [trade.walletId]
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
  const issues: TradeIssue[] = [];
  const movement = kind === 'withdrawal' || kind === 'deposit';
  if (movement ? !trade.txid : !trade.txid && !trade.accountId) issues.push('link');
  if ((movement || kind === 'fee') && !trade.accountId) issues.push('account');
  if (trade.txid && !loaded) issues.push('transaction-not-loaded');
  if (!kind) issues.push('kind');
  if (kind === 'fee' ? trade.feeAmount === undefined : sats === undefined) issues.push('sats');
  if (time === undefined) issues.push('date');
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
    link: trade.txid ? 'transaction' : account ? 'account' : 'missing',
    issues,
    warnings,
  };
}

/** Rows in time order (undated last, then by ID) with the "Next missing" sequence. */
export function buildTradeLedger(
  workspace: LedgerWorkspace,
  provenance: ProvenanceResult | undefined,
  priceAt?: PriceAt,
): TradeLedger {
  const rows = (workspace.trades?.entries ?? [])
    .map((trade) => ledgerRow(workspace, trade, provenance, priceAt))
    .sort(
      (a, b) =>
        (a.time ?? Number.POSITIVE_INFINITY) - (b.time ?? Number.POSITIVE_INFINITY) ||
        a.id.localeCompare(b.id),
    );
  return { rows, missing: rows.filter((row) => row.issues.length > 0) };
}

/** The row after `currentId` that needs information, wrapping around; the first without one. */
export function nextMissing(ledger: TradeLedger, currentId?: string): LedgerRow | undefined {
  if (!ledger.missing.length) return undefined;
  const index = currentId ? ledger.missing.findIndex((row) => row.id === currentId) : -1;
  return ledger.missing[(index + 1) % ledger.missing.length];
}
