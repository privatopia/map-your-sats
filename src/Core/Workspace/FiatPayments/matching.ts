import { outputScriptType, type OutputScriptType, type TxOutputDetails } from '../../Bitcoin';
import { indexPreviousOutputs, observedFeeSats, resolvePreviousOutput } from '../../ChainData';
import type { FiatCurrency } from '../Annotations/fiat';
import type { Counterparty } from '../Counterparties/counterpartyRecords';
import type { ProvenanceResult, TransactionProvenance } from '../Provenance/provenance';
import { timeZoneOffset } from '../Trades/import/dates';
import {
  dayAveragePrice,
  priceAt,
  type PriceResolution,
  type PriceSeries,
} from '../Trades/prices/priceSeries';
import type { Trade } from '../Trades/tradeRecords';
import type { Workspace } from '../workspace';
import { confirmedLightningTransfers } from '../Lightning/transfers';
import { isTradeTransferSide, ownLightningAnswer } from '../Lightning/lightningRecords';
import {
  effectivePremiumBand,
  PLATFORM_PROFILES,
  platformProfilesFor,
  settlementWindowHours,
  type PercentBand,
  type PlatformId,
  type PlatformProfile,
  type SecurityDeposit,
  type SettlementVariant,
} from './platformProfiles';

/**
 * Outside payments, match engine: which incoming bitcoin a fiat payment bought, or which
 * outgoing bitcoin a fiat receipt sold. Candidates are Bitcoin inflows, Lightning receipts in
 * imported ledgers and, with a low prior, L-BTC inflows (for a sale: outflows and Lightning
 * payments) that carry no trade and no other confirmed sender or recipient. Each candidate is
 * scored as log-odds with named factors, like `possibleOwnWallets.ts`: the premium the amounts
 * imply against the market price, the time between payment and arrival, the transaction shape,
 * and how many candidates and payments compete.
 *
 * Everything here is a pure function of its arguments: nothing is fetched, nothing is stored
 * and nothing is applied. Prices come from the local price series only; without one the result
 * says "no price" and scores nothing. A confidential Liquid amount is never a candidate.
 */

// ---- Boundary: the outside payment as stored (workspace v11) ----------------------------------

/**
 * The fields of an outside payment (`trades.fiatPayments[]`, workspace v11) the engine reads.
 * A stored `FiatPayment` is assignable to it; nothing else of the record is needed.
 */
export interface FiatPaymentInput {
  id: string;
  /** `YYYY-MM-DD` or an ISO 8601 timestamp with offset. */
  date: string;
  /** Positive fiat amount. */
  amount: number;
  currency: FiatCurrency;
  /** `paid`: a purchase, matched with incoming bitcoin. `received`: a sale. */
  direction: 'paid' | 'received';
  platform?: string;
  counterpartyId?: string;
  status: 'open' | 'matched' | 'dismissed';
  /** Candidate keys the user rejected (`matchCandidateKey`). */
  rejectedCandidates?: readonly string[];
}

/** What a candidate is: a Bitcoin or Liquid transaction, or a Lightning ledger entry. */
export type MatchCandidateRef =
  | { kind: 'bitcoin'; txid: string }
  | { kind: 'liquid'; txid: string }
  | { kind: 'lightning'; counterpartyId: string; entryId: string };

/**
 * The key a candidate is rejected under: `btc:<txid>`, `liquid:<txid>` or
 * `ln:<counterpartyId>:<entryId>`, the same format as the stored `rejectedCandidates`.
 */
export function matchCandidateKey(ref: MatchCandidateRef): string {
  if (ref.kind === 'lightning') return `ln:${ref.counterpartyId.toLowerCase()}:${ref.entryId}`;
  return `${ref.kind === 'bitcoin' ? 'btc' : 'liquid'}:${ref.txid.toLowerCase()}`;
}

// ---- Candidates ---------------------------------------------------------------------------------

/** Script types of a transaction's inputs and outputs, as far as they are known. */
export interface CandidateShape {
  inputCount: number;
  /** Inputs spending P2WSH (2-of-2 escrows of Bisq 1 and older Peach trades). */
  witnessScriptInputs: number;
  /** Inputs spending P2SH (HodlHodl's P2SH-P2WSH, but also wrapped single-key wallets). */
  scriptHashInputs: number;
  /** Inputs spending P2TR. */
  taprootInputs: number;
  /** Inputs whose previous output is not known. */
  unresolvedInputs: number;
  outputCount: number;
  /** Outflow only: outside P2WSH or P2SH outputs, the shape of an escrow deposit. */
  escrowOutputs: number;
}

export interface MatchCandidate {
  key: string;
  ref: MatchCandidateRef;
  /** `in`: inflow or Lightning receipt (for a purchase). `out`: outflow or Lightning payment
   * (for a sale). */
  direction: 'in' | 'out';
  /** Milliseconds since the epoch: block time (first seen for an unconfirmed one) or the
   * ledger entry's time. */
  time: number;
  /** Whole sats received, or paid to others (change and own accounts excluded). */
  sats: number;
  /** Counterparties already assigned as sender (in) or recipient (out). */
  counterpartyIds: readonly string[];
  /** On-chain Bitcoin only. */
  shape?: CandidateShape;
  /** A mixed Bitcoin sale may include two mining fees in the seller's contribution. */
  mixedSale?: { transactionFeeSats: number | undefined };
}

export type MatchCandidateWorkspace = Pick<Workspace, 'network' | 'lightning' | 'trades'> &
  Partial<Pick<Workspace, 'counterparties'>> & {
    annotations?: Pick<Workspace['annotations'], 'bridges'>;
    chainData: Pick<Workspace['chainData'], 'transactions' | 'liquid'>;
  };

/** The Lightning entry a trade records. The field arrives with workspace v11 (`Trade.lightningEntry`);
 * read structurally so this also compiles against older trade records. */
const tradeLightningEntry = (trade: Trade) =>
  (trade as Trade & { lightningEntry?: { counterpartyId: string; entryId: string } })
    .lightningEntry;

const msToSats = (msat: number) => Math.round(Math.abs(msat) / 1000);

function blockTimeMs(status: { blocktime?: number; time?: number } | undefined) {
  const seconds = status?.blocktime ?? status?.time;
  return seconds !== undefined && Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

function scriptTypeOf(output: TxOutputDetails | undefined): OutputScriptType | undefined {
  return output ? outputScriptType({ ...output, n: 0 }) : undefined;
}

function bitcoinShape(
  workspace: MatchCandidateWorkspace,
  transaction: TransactionProvenance,
  index: ReturnType<typeof indexPreviousOutputs>,
): CandidateShape | undefined {
  const chain = workspace.chainData.transactions[transaction.transactionId];
  if (!chain) return undefined;
  const shape: CandidateShape = {
    inputCount: chain.vin.length,
    witnessScriptInputs: 0,
    scriptHashInputs: 0,
    taprootInputs: 0,
    unresolvedInputs: 0,
    outputCount: chain.vout.length,
    escrowOutputs: 0,
  };
  const observations = {
    network: workspace.network,
    transactions: workspace.chainData.transactions,
  };
  for (const input of chain.vin) {
    const resolved = resolvePreviousOutput(observations, input, index);
    const type = scriptTypeOf(
      input.prevout ??
        (resolved.status === 'loaded' || resolved.status === 'attached'
          ? resolved.output
          : undefined),
    );
    if (type === 'witness_v0_scripthash') shape.witnessScriptInputs++;
    else if (type === 'scripthash') shape.scriptHashInputs++;
    else if (type === 'witness_v1_taproot') shape.taprootInputs++;
    else if (type === undefined) shape.unresolvedInputs++;
  }
  const external = new Set(
    transaction.externalOutputs
      .filter((output) => output.payable && !output.bridged)
      .map((output) => output.vout),
  );
  for (const output of chain.vout) {
    if (!external.has(output.n)) continue;
    const type = outputScriptType(output);
    if (type === 'witness_v0_scripthash' || type === 'scripthash') shape.escrowOutputs++;
  }
  return shape;
}

/**
 * Every transaction and Lightning entry an outside payment could be matched with. Left out:
 * anything a trade already records or an import reported for a trade (a purchase, a sale, an
 * exchange withdrawal), inflows
 * inherited through an own account or a link, CoinJoins, Liquid swaps, coinbase outputs,
 * Lightning legs of round trips, transfers between own Lightning accounts (every confirmed
 * one, and entries the user answered with an own account or "still mine"), transactions
 * without a time, and every Liquid transaction whose L-BTC amount is hidden. A candidate
 * keeps its non-own counterparties. When both sides name one, they must agree.
 * A transaction with inputs of both traders (a Bisq 1 deposit) is a sale candidate only when
 * it pays a script output, at the user's own inputs less their change.
 */
export function collectMatchCandidates(
  workspace: MatchCandidateWorkspace,
  provenance: Pick<ProvenanceResult, 'transactions' | 'outputs' | 'bridges'>,
): MatchCandidate[] {
  const trades = workspace.trades?.entries ?? [];
  // A transaction an import reported (a Bisq payout or deposit) is that trade's until the user
  // says otherwise: matching a payment with it would record the same purchase or sale twice.
  const reported = trades.flatMap((trade) => (trade.reportedTxid ? [trade.reportedTxid] : []));
  const tradeTxids = new Set([
    ...trades.flatMap((trade) => (trade.txid ? [trade.txid] : [])),
    ...reported,
  ]);
  const tradeLiquidTxids = new Set([
    ...trades.flatMap((trade) => (trade.liquidTxid ? [trade.liquidTxid] : [])),
    ...reported,
  ]);
  const tradeEntries = new Set(
    trades.flatMap((trade) => {
      const entry = tradeLightningEntry(trade);
      return entry ? [matchCandidateKey({ kind: 'lightning', ...entry })] : [];
    }),
  );
  const ownAccounts = new Set(
    (workspace.counterparties?.definitions ?? []).flatMap((party) =>
      party.rampKind === 'own-account' ? [party.id.toLowerCase()] : [],
    ),
  );
  const returns = new Set(
    (workspace.annotations?.bridges ?? []).flatMap((link) =>
      link.inflowTransactionIds.map((txid) => (link.inflowChain ?? 'bitcoin') + ':' + txid),
    ),
  );
  const candidates: MatchCandidate[] = [];
  const index = indexPreviousOutputs({
    network: workspace.network,
    transactions: workspace.chainData.transactions,
  });

  for (const transaction of provenance.transactions.values()) {
    if (transaction.coinbase || transaction.likelyCoinJoin || transaction.swap) continue;
    const liquid = transaction.chain === 'liquid';
    const txid = transaction.transactionId;
    if ((liquid ? tradeLiquidTxids : tradeTxids).has(txid)) continue;
    const time = blockTimeMs(
      liquid
        ? workspace.chainData.liquid?.transactions[txid]?.status
        : workspace.chainData.transactions[txid]?.status,
    );
    if (time === undefined) continue;
    const ref: MatchCandidateRef = { kind: liquid ? 'liquid' : 'bitcoin', txid };

    if (transaction.kind === 'inflow') {
      if (provenance.bridges.has(txid) || returns.has(ref.kind + ':' + txid)) continue;
      const senders = transaction.assignedSenderIds.filter(
        (id) => !ownAccounts.has(id.toLowerCase()),
      );
      if (transaction.assignedSenderIds.length && !senders.length) continue;
      // A hidden L-BTC amount is no amount: never a candidate.
      if (transaction.unknownOwnOutputCount) continue;
      let sats = 0;
      for (const id of transaction.ownOutputIds) {
        const output = provenance.outputs.get(id);
        if (output) sats += output.valueSats;
      }
      if (!(sats > 0)) continue;
      candidates.push({
        key: matchCandidateKey(ref),
        ref,
        direction: 'in',
        time,
        sats,
        counterpartyIds: senders,
        shape: liquid ? undefined : bitcoinShape(workspace, transaction, index),
      });
    } else if (transaction.kind === 'outflow' || transaction.kind === 'mixed') {
      // Paid to others: value into own accounts, links and swaps stays the user's.
      let paid = 0;
      let hidden = false;
      let escrowLike = false;
      const recipients = new Set<string>();
      for (const output of transaction.externalOutputs) {
        if (!output.payable || output.bridged || output.swappedTo) continue;
        if (output.valueUnknown) hidden = true;
        paid += output.valueSats;
        for (const id of output.recipientIds) recipients.add(id);
      }
      if (hidden || [...recipients].some((id) => ownAccounts.has(id.toLowerCase()))) continue;
      let sats = paid;
      const shape = liquid ? undefined : bitcoinShape(workspace, transaction, index);
      if (transaction.kind === 'mixed') {
        // Inputs from both traders, as in a Bisq 1 deposit transaction: what the user put in
        // is their own inputs less their change. Only an escrow-shaped one is a sale candidate.
        escrowLike = (shape?.escrowOutputs ?? 0) > 0;
        if (!escrowLike || transaction.unknownOwnOutputCount) continue;
        let own = 0;
        for (const id of transaction.ownInputIds) {
          const input = provenance.outputs.get(id);
          if (!input) {
            own = Number.NaN;
            break;
          }
          own += input.valueSats;
        }
        for (const id of transaction.ownOutputIds)
          own -= provenance.outputs.get(id)?.valueSats ?? 0;
        sats = own;
      }
      if (!(sats > 0)) continue;
      candidates.push({
        key: matchCandidateKey(ref),
        ref,
        direction: 'out',
        time,
        sats,
        counterpartyIds: [...recipients].sort(),
        ...(transaction.kind === 'mixed' &&
          !liquid && {
            mixedSale: {
              transactionFeeSats: observedFeeSats(
                { network: workspace.network, transactions: workspace.chainData.transactions },
                workspace.chainData.transactions[txid],
                index,
              ),
            },
          }),
        shape,
      });
    }
  }

  // Every ledger side of a transfer in force: payment hash (also against an exchange trade),
  // amount and time, or picked by hand.
  const linkedEntries = new Set(
    confirmedLightningTransfers(workspace).flatMap(({ from, to }) =>
      [from.side, to.side].flatMap((side) =>
        isTradeTransferSide(side) ? [] : [matchCandidateKey({ kind: 'lightning', ...side })],
      ),
    ),
  );
  // Round trips can have Lightning on either side, even without an on-chain leg.
  for (const bridge of workspace.annotations?.bridges ?? []) {
    for (const entry of bridge.outflowEntries ?? [])
      linkedEntries.add(matchCandidateKey({ kind: 'lightning', ...entry }));
    for (const entry of bridge.inflowEntries ?? [])
      linkedEntries.add(matchCandidateKey({ kind: 'lightning', ...entry }));
  }
  // The user's answers for single entries: a named sender or recipient, as on chain, and a
  // payment that stayed the user's.
  const answers = new Map(
    (workspace.lightning?.explanations ?? []).map((answer) => [
      matchCandidateKey({ kind: 'lightning', ...answer }),
      answer,
    ]),
  );
  for (const ledger of workspace.lightning?.ledgers ?? [])
    for (const entry of ledger.entries) {
      const incoming = entry.kind === 'receipt' && entry.msat > 0;
      const outgoing = entry.kind === 'payment' && entry.msat < 0;
      if (!incoming && !outgoing) continue;
      const ref: MatchCandidateRef = {
        kind: 'lightning',
        counterpartyId: ledger.counterpartyId,
        entryId: entry.id,
      };
      const key = matchCandidateKey(ref);
      if (linkedEntries.has(key) || tradeEntries.has(key)) continue;
      const answer = answers.get(key);
      if (ownLightningAnswer(answer, incoming, ownAccounts)) continue;
      const party = incoming ? answer?.senderId : answer?.recipientId;
      const time = Date.parse(entry.time);
      const sats = msToSats(entry.msat);
      if (!Number.isFinite(time) || !(sats > 0)) continue;
      candidates.push({
        key,
        ref,
        direction: incoming ? 'in' : 'out',
        time,
        sats,
        counterpartyIds: party ? [party] : [],
      });
    }

  return candidates.sort((a, b) => a.time - b.time || a.key.localeCompare(b.key));
}

// ---- Scoring ------------------------------------------------------------------------------------

export type MatchFactorId =
  | 'premium-inside'
  | 'premium-near'
  | 'deposit-unusual'
  | 'in-window'
  | 'quick'
  | 'escrow-input'
  | 'script-input'
  | 'taproot-input'
  | 'escrow-output'
  | 'lightning-rail'
  | 'rail-unusual'
  | 'liquid'
  | 'round-amount'
  | 'same-counterparty'
  | 'only-candidate'
  | 'several-candidates'
  | 'contested';

export interface MatchFactor {
  id: MatchFactorId;
  /** English sentence; `values` carry the numbers for a translation. */
  label: string;
  /** Contribution to the log-odds score. */
  logOdds: number;
  values?: Readonly<Record<string, number | string>>;
}

/**
 * Log-odds weights. A candidate passes only with the premium inside the band or near it and
 * the arrival inside the platform's window; the weights then rank the ones that pass. Shape
 * weights come from the platform profile and only ever add: a missing escrow input is no
 * evidence against a match, because RoboSats, Bisq Easy and Peach's newer escrows pay like an
 * ordinary wallet. No platform pays a buyer in L-BTC, so a Liquid arrival starts low.
 */
export const MATCH_SCORE = Object.freeze({
  prior: -1,
  'premium-inside': 2.5,
  'premium-near': 0.5,
  'deposit-unusual': -0.5,
  'in-window': 1,
  quick: 0.5,
  'rail-unusual': -3,
  liquid: -2.5,
  'round-amount': 0.3,
  'same-counterparty': 1,
  'only-candidate': 1,
  /** Most a share of candidates or payments takes away (natural log of their number). */
  maxSharePenalty: 2.5,
});

/** Percentage points outside the band that still count as near. */
export const PREMIUM_MARGIN = 3;
/** Extra margin when the price is not hourly or the payment has only a date. */
export const COARSE_PRICE_MARGIN = 2;
/** Arrival this close to the payment counts as quick. */
const QUICK_HOURS: PercentBand = { min: -12, max: 26 };
/** Multiples of this fiat amount count as round. */
const ROUND_FIAT = 10;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const SATS_PER_BTC = 100_000_000;

export interface ScoredMatch {
  candidate: MatchCandidate;
  platform: PlatformId;
  /** The platform's settlement variant that fits best, such as `lightning` or `escrow`. */
  variant: string;
  logOdds: number;
  /** Logistic of `logOdds`, between 0 and 1. */
  score: number;
  factors: readonly MatchFactor[];
  /** Premium the amounts imply, in percent: positive means more fiat per bitcoin than the
   * market price. Fees included, deposit excluded. */
  premiumPercent: number;
  /** Band it was compared with: the platform premium widened by its fees. */
  band: PercentBand;
  /** Percentage points allowed beyond the band at this payment's price resolution. */
  premiumMargin: number;
  /** Sats the fiat amount buys at the market price. */
  marketSats: number;
  /** Sats of the trade: the candidate's amount, less a returned security deposit. */
  tradeSats: number;
  /** Bisq 1: the security deposit assumed to travel with the trade amount. */
  depositSats?: number;
  /** `tradeSats - marketSats`. */
  differenceSats: number;
  /** Candidate time minus the payment time, or minus the start of the payment's day. */
  delayMs: number;
  /** Other open payments this candidate also fits. */
  competingPaymentIds: readonly string[];
}

export type NoPriceReason =
  /** No price series in the payment's currency. */
  | 'no-series'
  /** The series has no price for the payment's date. */
  | 'not-covered';

export interface FiatPaymentMatches {
  paymentId: string;
  /**
   * `scored`: candidates were scored (the list can be empty). `no-price`: nothing can be scored
   * without the market price; offer the price import. `closed`: the payment is matched or
   * dismissed. `invalid`: the date or the amount cannot be read.
   */
  status: 'scored' | 'no-price' | 'closed' | 'invalid';
  noPrice?: NoPriceReason;
  /** Market price used, per BTC in cents of the payment's currency. */
  price?: { cents: number; resolution: PriceResolution };
  platforms: readonly PlatformId[];
  /** Best first, at most `limit`. */
  candidates: readonly ScoredMatch[];
  /** Candidates that passed, before the limit. */
  candidateCount: number;
}

export interface MatchOptions {
  /** Local price series; the one in the payment's currency is used. */
  prices: PriceSeries | readonly PriceSeries[] | undefined;
  /** Counterparty records, for the platform of a payment that names only its counterparty. */
  counterparties?: readonly Pick<Counterparty, 'id' | 'platform' | 'rampKind'>[];
  /** Time zone of a payment that has a date only (default `Europe/Berlin`). */
  timeZone?: string;
  /** Candidates per payment (default 5). */
  limit?: number;
}

interface PaymentTime {
  /** Earliest and latest moment the payment can have happened. */
  start: number;
  end: number;
  dateOnly: boolean;
  day?: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Start of the civil day `YYYY-MM-DD` in `timeZone`, in UTC milliseconds. */
function dayStart(day: string, timeZone: string): number {
  const local = Date.parse(`${day}T00:00:00Z`);
  const first = local - timeZoneOffset(timeZone, local) * 60_000;
  return local - timeZoneOffset(timeZone, first) * 60_000;
}

function paymentTime(date: string, timeZone: string): PaymentTime | undefined {
  if (DATE_ONLY.test(date)) {
    const start = dayStart(date, timeZone);
    if (!Number.isFinite(start)) return undefined;
    // The next civil day's start, so days of 23 or 25 hours keep their length.
    const next = new Date(Date.parse(`${date}T12:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
    const end = dayStart(next, timeZone);
    return { start, end: Number.isFinite(end) ? end : start + DAY_MS, dateOnly: true, day: date };
  }
  const time = Date.parse(date);
  return Number.isFinite(time) ? { start: time, end: time, dateOnly: false } : undefined;
}

function seriesFor(prices: MatchOptions['prices'], currency: FiatCurrency) {
  const list: readonly PriceSeries[] = !prices ? [] : 'points' in prices ? [prices] : prices;
  return list.find((series) => series.currency === currency && series.points.length > 0);
}

function platformName(
  payment: FiatPaymentInput,
  counterparties: MatchOptions['counterparties'],
): string | undefined {
  if (payment.platform) return payment.platform;
  const id = payment.counterpartyId?.toLowerCase();
  return id ? counterparties?.find((party) => party.id.toLowerCase() === id)?.platform : undefined;
}

const intersects = (a: PercentBand, b: PercentBand) => a.min <= b.max && b.min <= a.max;
const logistic = (logOdds: number) => 1 / (1 + Math.exp(-logOdds));
const round1 = (value: number) => Math.round(value * 10) / 10;
const formatPercent = (value: number) => `${round1(value).toFixed(1)} %`;

/** Trade sats for a total that includes a deposit of `percent` (with its floor). */
function tradeSatsWithDeposit(total: number, percent: number, deposit: SecurityDeposit) {
  const share = total / (1 + percent / 100);
  const trade = (share * percent) / 100 < deposit.minSats ? total - deposit.minSats : share;
  return trade > 0 ? trade : undefined;
}

/** Legacy matches stored only the trade amount. Use the same gross-to-net calculation
 * and final rounding as the matcher, including the fixed minimum security deposit. */
export function fitsSecurityDeposit(
  platform: string | undefined,
  total: number,
  net: number,
  mixedSale?: MatchCandidate['mixedSale'],
): boolean {
  return platformProfilesFor(platform).some((profile) =>
    profile.variants.some((variant) => {
      const { deposit } = variant;
      if (!deposit) return false;
      const largest = tradeSatsWithDeposit(total, deposit.minPercent, deposit);
      const smallest = tradeSatsWithDeposit(
        total - sellerFeeLimit(variant, net, mixedSale),
        deposit.maxPercent,
        deposit,
      );
      return (
        largest !== undefined && net >= Math.round(smallest ?? 0) && net <= Math.round(largest)
      );
    }),
  );
}

/**
 * The trade amount inside a total that carries a security deposit: the default deposit when
 * the premium fits with it, otherwise the allowed deposit that brings the premium closest to
 * the band. `usual` is false when a deposit other than the default was assumed.
 */
function splitDeposit(
  total: number,
  marketSats: number,
  band: PercentBand,
  deposit: SecurityDeposit,
): { tradeSats: number; usual: boolean } | undefined {
  const usualTrade = tradeSatsWithDeposit(total, deposit.defaultPercent, deposit);
  const largest = tradeSatsWithDeposit(total, deposit.minPercent, deposit);
  const smallest = tradeSatsWithDeposit(total, deposit.maxPercent, deposit);
  if (usualTrade === undefined || largest === undefined || smallest === undefined) return undefined;
  // premium = marketSats / trade - 1 falls as the trade grows.
  const fitLow = marketSats / (1 + band.max / 100);
  const fitHigh = marketSats / (1 + band.min / 100);
  const low = Math.max(smallest, fitLow);
  const high = Math.min(largest, fitHigh);
  const tradeSats =
    low <= high
      ? Math.min(Math.max(usualTrade, low), high)
      : fitHigh < smallest
        ? smallest
        : largest;
  return { tradeSats, usual: Math.abs(tradeSats - usualTrade) <= usualTrade * 0.005 };
}

function sellerFeeLimit(
  variant: SettlementVariant,
  tradeSats: number,
  mixedSale?: MatchCandidate['mixedSale'],
) {
  // A Bisq 1 maker funds just the sale and deposit. A taker also funds the deposit
  // and payout fees in equal amounts. Bound the split without assuming the seller's role.
  return mixedSale
    ? mixedSale.transactionFeeSats === undefined
      ? Math.round((tradeSats * variant.feePercent.max) / 100)
      : 2 * mixedSale.transactionFeeSats
    : 0;
}

/** Recheck the actual trade amount against the same variant and price as the suggestion. */
export function checkDepositSplit(
  match: ScoredMatch,
  tradeSats: number,
  mixedSale = match.candidate.mixedSale,
) {
  const variant = PLATFORM_PROFILES[match.platform].variants.find(
    (entry) => entry.id === match.variant,
  );
  const deposit = variant?.deposit;
  if (
    !deposit ||
    !Number.isSafeInteger(tradeSats) ||
    tradeSats <= 0 ||
    tradeSats >= match.candidate.sats
  )
    return undefined;
  const depositSats = match.candidate.sats - tradeSats;
  const atPercent = (percent: number) =>
    Math.max(deposit.minSats, Math.round((tradeSats * percent) / 100));
  const feeLimit = sellerFeeLimit(
    variant,
    tradeSats,
    match.candidate.direction === 'out' ? mixedSale : undefined,
  );
  const minDepositSats = Math.max(atPercent(deposit.minPercent), depositSats - feeLimit);
  const maxDepositSats = Math.min(atPercent(deposit.maxPercent), depositSats);
  const premiumPercent = (match.marketSats / tradeSats - 1) * 100;
  const minPremium = match.band.min - match.premiumMargin;
  const maxPremium = match.band.max + match.premiumMargin;
  return {
    tradeSats,
    depositSats,
    differenceSats: tradeSats - match.marketSats,
    premiumPercent,
    deposit,
    minPremium,
    maxPremium,
    minDepositSats,
    maxDepositSats,
    depositFits: minDepositSats <= maxDepositSats,
    premiumFits: premiumPercent >= minPremium - 1e-9 && premiumPercent <= maxPremium + 1e-9,
  };
}

interface Evaluation {
  platform: PlatformProfile;
  variant: SettlementVariant;
  logOdds: number;
  factors: MatchFactor[];
  premiumPercent: number;
  premiumMargin: number;
  band: PercentBand;
  tradeSats: number;
  depositSats?: number;
  delayMs: number;
}

/** Scores one candidate against one platform; undefined when it cannot be this payment. */
function evaluate(
  payment: FiatPaymentInput,
  time: PaymentTime,
  coarse: boolean,
  marketSats: number,
  candidate: MatchCandidate,
  profile: PlatformProfile,
): Evaluation | undefined {
  const window = settlementWindowHours(profile, payment.direction);
  const delay = {
    min: (candidate.time - time.end) / HOUR_MS,
    max: (candidate.time - time.start) / HOUR_MS,
  };
  if (!intersects(delay, window)) return undefined;

  const rail = candidate.ref.kind;
  const fitting = profile.variants.filter((variant) => variant.rail === rail);
  // Liquid is no platform's payout rail: compare it like an on-chain payout, with a low prior.
  // A rail the platform does not use is compared with its first variant, scored down.
  const variants = fitting.length ? fitting : [profile.variants[0]];
  const unusual = !fitting.length && rail !== 'liquid';
  const margin = PREMIUM_MARGIN + (coarse ? COARSE_PRICE_MARGIN : 0);
  let best: Evaluation | undefined;
  for (const variant of variants) {
    const band = effectivePremiumBand(profile, variant, payment.direction);
    const factors: MatchFactor[] = [];
    // The premium uses the unrounded split, so a deposit fitted to a band edge stays inside.
    let exactTrade = candidate.sats;
    let depositSats: number | undefined;
    if (variant.deposit && rail === 'bitcoin') {
      const split = splitDeposit(candidate.sats, marketSats, band, variant.deposit);
      if (!split) continue;
      exactTrade = split.tradeSats;
      depositSats = candidate.sats - Math.round(exactTrade);
      if (!split.usual)
        factors.push({
          id: 'deposit-unusual',
          label: `Assumes a security deposit of ${formatPercent((depositSats / exactTrade) * 100)} instead of the usual ${variant.deposit.defaultPercent} %`,
          logOdds: MATCH_SCORE['deposit-unusual'],
          values: { depositPercent: round1((depositSats / exactTrade) * 100) },
        });
    }
    const tradeSats = Math.round(exactTrade);
    if (!(exactTrade > 0) || !(tradeSats > 0)) continue;
    const premiumPercent = (marketSats / exactTrade - 1) * 100;
    const distance =
      premiumPercent < band.min
        ? band.min - premiumPercent
        : premiumPercent > band.max
          ? premiumPercent - band.max
          : 0;
    if (distance > margin) continue;
    // A deposit fitted to a band edge lands on it up to floating-point rounding.
    const inside = distance <= 1e-9;
    const bandText = `${round1(band.min)} to ${round1(band.max)} %`;
    factors.unshift(
      inside
        ? {
            id: 'premium-inside',
            label: `Premium ${formatPercent(premiumPercent)}, inside the ${profile.name} band (${bandText})`,
            logOdds: MATCH_SCORE['premium-inside'],
            values: { premium: round1(premiumPercent), platform: profile.name },
          }
        : {
            id: 'premium-near',
            label: `Premium ${formatPercent(premiumPercent)}, near the ${profile.name} band (${bandText})`,
            logOdds: MATCH_SCORE['premium-near'],
            values: { premium: round1(premiumPercent), platform: profile.name },
          },
    );
    const delayMs = candidate.time - time.start;
    const delayText = describeDelay(delayMs, time.dateOnly, payment.direction);
    factors.push({
      id: 'in-window',
      label: `${delayText}, inside the ${profile.name} window`,
      logOdds: MATCH_SCORE['in-window'],
      values: { delayHours: round1(delayMs / HOUR_MS), dateOnly: time.dateOnly ? 1 : 0 },
    });
    if (intersects(delay, QUICK_HOURS))
      factors.push({
        id: 'quick',
        label: 'Within a day of the payment',
        logOdds: MATCH_SCORE.quick,
      });
    factors.push(...shapeFactors(payment, candidate, profile, rail === 'lightning' && !unusual));
    if (unusual)
      factors.push({
        id: 'rail-unusual',
        label: `${profile.name} does not settle over ${rail === 'lightning' ? 'Lightning' : 'Bitcoin on chain'}`,
        logOdds: MATCH_SCORE['rail-unusual'],
      });
    if (rail === 'liquid')
      factors.push({
        id: 'liquid',
        label: 'L-BTC: no P2P platform pays out on Liquid',
        logOdds: MATCH_SCORE.liquid,
      });
    if (payment.amount % ROUND_FIAT === 0)
      factors.push({
        id: 'round-amount',
        label: 'Round fiat amount',
        logOdds: MATCH_SCORE['round-amount'],
      });
    const counterparty = payment.counterpartyId?.toLowerCase();
    if (counterparty && candidate.counterpartyIds.some((id) => id.toLowerCase() === counterparty))
      factors.push({
        id: 'same-counterparty',
        label: `Already assigned to this payment's ${payment.direction === 'paid' ? 'sender' : 'recipient'}`,
        logOdds: MATCH_SCORE['same-counterparty'],
      });
    const logOdds = factors.reduce<number>(
      (sum, factor) => sum + factor.logOdds,
      MATCH_SCORE.prior,
    );
    if (!best || logOdds > best.logOdds)
      best = {
        platform: profile,
        variant,
        logOdds,
        factors,
        premiumPercent,
        premiumMargin: margin,
        band,
        tradeSats,
        depositSats,
        delayMs,
      };
  }
  return best;
}

function describeDelay(delayMs: number, dateOnly: boolean, direction: 'paid' | 'received') {
  const verb = direction === 'paid' ? 'Arrived' : 'Sent';
  const after = delayMs >= 0;
  const amount = Math.abs(delayMs);
  if (dateOnly) {
    const days = Math.floor(amount / DAY_MS);
    if (after && days === 0) return `${verb} on the payment day`;
    const count = after ? days : Math.max(1, Math.ceil(amount / DAY_MS));
    return `${verb} ${count} day${count === 1 ? '' : 's'} ${after ? 'after' : 'before'} the payment day`;
  }
  const hours = amount / HOUR_MS;
  const text =
    hours < 48 ? `${Math.max(1, Math.round(hours))} h` : `${Math.round(hours / 24)} days`;
  return `${verb} ${text} ${after ? 'after' : 'before'} the payment`;
}

function shapeFactors(
  payment: FiatPaymentInput,
  candidate: MatchCandidate,
  profile: PlatformProfile,
  lightning: boolean,
): MatchFactor[] {
  const factors: MatchFactor[] = [];
  const weights = profile.shape;
  if (lightning && weights.lightning)
    factors.push({
      id: 'lightning-rail',
      label: `${payment.direction === 'paid' ? 'Received' : 'Paid'} over Lightning, as ${profile.name} settles`,
      logOdds: weights.lightning,
    });
  const shape = candidate.shape;
  if (!shape) return factors;
  if (payment.direction === 'paid') {
    const known = shape.inputCount - shape.unresolvedInputs;
    // Every input of the kind: an escrow release spends nothing else.
    const all = (count: number) => count > 0 && count === shape.inputCount && known === count;
    if (weights.witnessScriptInput && all(shape.witnessScriptInputs))
      factors.push({
        id: 'escrow-input',
        label:
          shape.inputCount === 1
            ? 'Paid from a single script input, like an escrow release'
            : `Paid from ${shape.inputCount} script inputs, like a batched escrow release`,
        logOdds: weights.witnessScriptInput,
      });
    else if (weights.scriptHashInput && all(shape.scriptHashInputs))
      factors.push({
        id: 'script-input',
        label: 'Paid from P2SH inputs, which a multisig escrow also uses',
        logOdds: weights.scriptHashInput,
      });
    else if (weights.taprootInput && all(shape.taprootInputs))
      factors.push({
        id: 'taproot-input',
        label: 'Paid from a Taproot input, like a newer single-key escrow',
        logOdds: weights.taprootInput,
      });
  } else if (weights.escrowOutput && shape.escrowOutputs > 0)
    factors.push({
      id: 'escrow-output',
      label: 'Paid into a script output, like an escrow deposit',
      logOdds: weights.escrowOutput,
    });
  return factors;
}

/** Index of the first candidate at or after `time` in a list sorted by time. */
function lowerBound(candidates: readonly MatchCandidate[], time: number) {
  let low = 0;
  let high = candidates.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (candidates[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

interface Prepared {
  payment: FiatPaymentInput;
  result: FiatPaymentMatches;
  evaluations: { candidate: MatchCandidate; evaluation: Evaluation }[];
}

/** An unnamed side is compatible with any external party. A named one must be among them. */
export function matchesPaymentParty(counterparty: string | undefined, parties: readonly string[]) {
  return (
    !counterparty ||
    !parties.length ||
    parties.some((id) => id.toLowerCase() === counterparty.toLowerCase())
  );
}

function prepare(
  payment: FiatPaymentInput,
  sorted: readonly MatchCandidate[],
  options: MatchOptions,
): Prepared {
  const profiles = platformProfilesFor(platformName(payment, options.counterparties));
  const base: FiatPaymentMatches = {
    paymentId: payment.id,
    status: 'scored',
    platforms: profiles.map((profile) => profile.id),
    candidates: [],
    candidateCount: 0,
  };
  if (payment.status !== 'open')
    return { payment, result: { ...base, status: 'closed' }, evaluations: [] };
  const timeZone = options.timeZone ?? 'Europe/Berlin';
  const time = paymentTime(payment.date, timeZone);
  if (!time || !(payment.amount > 0) || !Number.isFinite(payment.amount))
    return { payment, result: { ...base, status: 'invalid' }, evaluations: [] };
  const series = seriesFor(options.prices, payment.currency);
  if (!series)
    return {
      payment,
      result: { ...base, status: 'no-price', noPrice: 'no-series' },
      evaluations: [],
    };
  // The trade price is fixed before the fiat payment; the arrival can be days later. The
  // market price at the payment (its day's average for a date) is the fairer comparison.
  const price = time.day
    ? dayAveragePrice(series, time.day, timeZone)
    : priceAt(series, new Date(time.start));
  if (!price || !(price.cents > 0))
    return {
      payment,
      result: { ...base, status: 'no-price', noPrice: 'not-covered' },
      evaluations: [],
    };
  const marketSats = Math.round(((payment.amount * 100) / price.cents) * SATS_PER_BTC);
  const coarse = time.dateOnly || price.resolution !== 'hourly';
  const direction = payment.direction === 'paid' ? 'in' : 'out';
  const rejected = new Set(payment.rejectedCandidates ?? []);
  const counterparty = payment.counterpartyId?.toLowerCase();

  if (
    counterparty &&
    options.counterparties?.some(
      (party) => party.id.toLowerCase() === counterparty && party.rampKind === 'own-account',
    )
  )
    return { payment, result: base, evaluations: [] };
  let earliest = Infinity;
  let latest = -Infinity;
  for (const profile of profiles) {
    const window = settlementWindowHours(profile, payment.direction);
    earliest = Math.min(earliest, time.start + window.min * HOUR_MS);
    latest = Math.max(latest, time.end + window.max * HOUR_MS);
  }
  const evaluations: Prepared['evaluations'] = [];
  for (let i = lowerBound(sorted, earliest); i < sorted.length; i++) {
    const candidate = sorted[i];
    if (candidate.time > latest) break;
    if (candidate.direction !== direction || rejected.has(candidate.key)) continue;
    if (!(candidate.sats > 0)) continue;
    if (!matchesPaymentParty(counterparty, candidate.counterpartyIds)) continue;
    let best: Evaluation | undefined;
    for (const profile of profiles) {
      const evaluation = evaluate(payment, time, coarse, marketSats, candidate, profile);
      if (evaluation && (!best || evaluation.logOdds > best.logOdds)) best = evaluation;
    }
    if (best) evaluations.push({ candidate, evaluation: best });
  }
  return {
    payment,
    result: { ...base, price: { cents: price.cents, resolution: price.resolution } },
    evaluations,
  };
}

const sharePenalty = (count: number) => -Math.min(Math.log(count), MATCH_SCORE.maxSharePenalty);

/**
 * Candidates for each payment, best first. Open payments of the same direction compete: a
 * candidate that fits several of them is marked and shares its weight. Closed payments, and
 * payments without a market price, list no candidates and say why.
 */
export function matchFiatPayments(
  payments: readonly FiatPaymentInput[],
  candidates: readonly MatchCandidate[],
  options: MatchOptions,
): FiatPaymentMatches[] {
  const sorted = [...candidates].sort((a, b) => a.time - b.time || a.key.localeCompare(b.key));
  const prepared = payments.map((payment) => prepare(payment, sorted, options));
  const fits = new Map<string, string[]>();
  for (const { payment, evaluations } of prepared)
    for (const { candidate } of evaluations) {
      const ids = fits.get(candidate.key) ?? [];
      ids.push(payment.id);
      fits.set(candidate.key, ids);
    }
  const limit = Math.max(0, options.limit ?? 5);
  return prepared.map(({ payment, result, evaluations }) => {
    if (result.status !== 'scored') return result;
    const count = evaluations.length;
    const marketSats = result.price
      ? Math.round(((payment.amount * 100) / result.price.cents) * SATS_PER_BTC)
      : 0;
    const scored = evaluations.map(({ candidate, evaluation }): ScoredMatch => {
      const factors = [...evaluation.factors];
      if (count === 1)
        factors.push({
          id: 'only-candidate',
          label: `Only ${payment.direction === 'paid' ? 'arrival' : 'payment'} that fits this payment`,
          logOdds: MATCH_SCORE['only-candidate'],
        });
      else
        factors.push({
          id: 'several-candidates',
          label: `${count} candidates fit this payment`,
          logOdds: sharePenalty(count),
          values: { count },
        });
      const competing = (fits.get(candidate.key) ?? []).filter((id) => id !== payment.id);
      if (competing.length)
        factors.push({
          id: 'contested',
          label: `Also fits ${competing.length} other payment${competing.length === 1 ? '' : 's'}`,
          logOdds: sharePenalty(competing.length + 1),
          values: { count: competing.length },
        });
      const logOdds = factors.reduce<number>(
        (sum, factor) => sum + factor.logOdds,
        MATCH_SCORE.prior,
      );
      return {
        candidate,
        platform: evaluation.platform.id,
        variant: evaluation.variant.id,
        logOdds,
        score: logistic(logOdds),
        factors,
        premiumPercent: evaluation.premiumPercent,
        premiumMargin: evaluation.premiumMargin,
        band: evaluation.band,
        marketSats,
        tradeSats: evaluation.tradeSats,
        ...(evaluation.depositSats !== undefined ? { depositSats: evaluation.depositSats } : {}),
        differenceSats: evaluation.tradeSats - marketSats,
        delayMs: evaluation.delayMs,
        competingPaymentIds: competing,
      };
    });
    scored.sort(
      (a, b) =>
        b.logOdds - a.logOdds ||
        Math.abs(a.delayMs) - Math.abs(b.delayMs) ||
        a.candidate.key.localeCompare(b.candidate.key),
    );
    return { ...result, candidates: scored.slice(0, limit), candidateCount: count };
  });
}

/** Candidates for one payment, without competition from other payments. */
export function matchFiatPayment(
  payment: FiatPaymentInput,
  candidates: readonly MatchCandidate[],
  options: MatchOptions,
): FiatPaymentMatches {
  return matchFiatPayments([payment], candidates, options)[0];
}
