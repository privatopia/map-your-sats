import {
  type LightningEntry,
  type LightningEntryRef,
  type LightningExplanation,
} from '../Lightning/lightningRecords';
import {
  ASSET_SWAP_SOURCE,
  BANK_MATCH_SOURCE,
  LIGHTNING_PAYMENT_SOURCE,
  TAX_CONFIRMED_SOURCE,
  isTransactionTrade,
  withTradeRecords,
  type FiatPayment,
  type FiatPaymentCandidate,
  type Trade,
  type TradeRecords,
} from './tradeRecords';

/**
 * Trade sources that count for tax only while their evidence holds (version 11). A source
 * that names its link loses it with the link: a trade without the link it was confirmed for
 * counts as entered by hand, stays in the ledger and leaves the German FIFO pool, as a Liquid
 * swap trade does when its transaction leaves the workspace.
 * - `bank-match` (decision T1): an outside payment matched to an inflow or outflow. It counts
 *   only while linked to a Bitcoin or Liquid transaction or a Lightning ledger entry; a payment
 *   typed by hand without one never creates a trade that counts.
 * - `tax-confirmed` (decision T2): a purchase or sale typed on a transaction that the user chose
 *   to count with one click. It belongs to that transaction.
 * - `lightning-payment` and `asset-swap`: suggestions the user confirmed
 *   (`lightningPaymentTrades.ts`, `assetSwapTrades.ts`).
 */
const LINKED_SOURCES: ReadonlySet<string> = new Set([
  BANK_MATCH_SOURCE,
  TAX_CONFIRMED_SOURCE,
  LIGHTNING_PAYMENT_SOURCE,
  ASSET_SWAP_SOURCE,
]);

/** Whether a trade's source depends on its link and goes with it. */
export const isLinkedTaxSource = (source: string | undefined): boolean =>
  source !== undefined && LINKED_SOURCES.has(source);

/** The trade without a source that depends on its link (`isLinkedTaxSource`); other sources,
 * such as an importer's, stay. */
export function withoutLinkedSource(trade: Trade): Trade {
  if (!isLinkedTaxSource(trade.source)) return trade;
  const { source: _source, ...rest } = trade;
  return rest;
}

type WithTrades = { trades?: TradeRecords };

const recordsOf = (workspace: WithTrades): TradeRecords => workspace.trades ?? { entries: [] };

const findTrade = (workspace: WithTrades, tradeId: string) =>
  recordsOf(workspace).entries.find((entry) => entry.id === tradeId);

function replaceTrade<T extends WithTrades>(workspace: T, trade: Trade): T {
  const records = recordsOf(workspace);
  return withTradeRecords(workspace, {
    ...records,
    entries: records.entries.map((entry) => (entry.id === trade.id ? trade : entry)),
  });
}

// ---- T2: count a trade typed on a transaction ----------------------------------------------

/** Why a trade cannot be counted for tax with one click; undefined when it can. */
export type TaxConfirmationBlock =
  | 'not-found'
  | 'derived-trade'
  | 'no-transaction'
  | 'has-source'
  | 'not-buy-or-sell'
  | 'fiat-movement';

/** Whether `countTradeForTax` accepts the trade. `kind` is the kind the ledger derived from
 * the transaction when the trade stores none. */
export function taxConfirmationBlock(
  trade: Trade | undefined,
  kind: Trade['kind'] = trade?.kind,
): TaxConfirmationBlock | undefined {
  if (!trade) return 'not-found';
  if (!trade.txid) return 'no-transaction';
  if (trade.source) return 'has-source';
  if (trade.bridgeId || (trade.taxEvidence && trade.taxEvidence.source !== TAX_CONFIRMED_SOURCE))
    return 'derived-trade';
  const effective = trade.kind ?? kind;
  if (effective !== 'buy' && effective !== 'sell') return 'not-buy-or-sell';
  return undefined;
}

/**
 * Count a purchase or sale typed on a transaction for tax (decision T2): the trade gets the
 * source `tax-confirmed`, so German FIFO takes it like an imported trade. `kind` is the kind the
 * ledger shows for it; a trade that leaves its kind to the transaction stores it, so a later
 * change of the transaction's direction does not turn a counted purchase into a sale. One
 * undoable edit; throws when the trade has no transaction, already has a source, or is no buy
 * or sale.
 */
export function countTradeForTax<T extends WithTrades>(
  workspace: T,
  tradeId: string,
  kind?: Trade['kind'],
): T {
  const trade = findTrade(workspace, tradeId);
  const block = taxConfirmationBlock(trade, kind);
  if (block === 'not-found') throw new Error('That trade is no longer part of this workspace.');
  if (block === 'no-transaction')
    throw new Error('Only a purchase or sale on a transaction can be counted this way.');
  if (block === 'derived-trade') throw new Error('Review the original match or round trip first.');
  if (block === 'has-source') throw new Error('This trade already counts for tax.');
  if (block) throw new Error('Only a purchase or sale can be counted for tax.');
  // A deliberate new confirmation replaces the old amount and direction.
  const { taxEvidence: _previous, ...typed } = trade!;
  const effective = typed.kind ?? kind;
  return replaceTrade(workspace, {
    ...typed,
    kind: effective,
    source: TAX_CONFIRMED_SOURCE,
  });
}

/** Undo `countTradeForTax`: the trade is entered by hand again and leaves the tax pool. */
export function stopCountingTradeForTax<T extends WithTrades>(workspace: T, tradeId: string): T {
  const trade = findTrade(workspace, tradeId);
  if (!trade || (trade.source ?? trade.taxEvidence?.source) !== TAX_CONFIRMED_SOURCE)
    return workspace;
  const { source: _source, taxEvidence: _confirmation, ...rest } = trade;
  return replaceTrade(workspace, rest);
}

// ---- T1: a confirmed outside payment -------------------------------------------------------

/** What the matcher knows about the confirmed candidate. A Bitcoin transaction's amount and
 * time are derived by the ledger when absent; a Liquid transaction and a Lightning entry need
 * `sats` (the ledger cannot read their amount). */
export interface BankMatchFacts {
  /** BTC received (paid: a purchase) or sent (received: a sale), in sats. */
  sats?: number;
  /** When the bitcoin arrived or left; absent: the transaction's block time. */
  occurredAt?: string;
}

const linkOf = (candidate: FiatPaymentCandidate): Partial<Trade> =>
  candidate.kind === 'bitcoin'
    ? { txid: candidate.txid.toLowerCase() }
    : candidate.kind === 'liquid'
      ? { liquidTxid: candidate.txid.toLowerCase() }
      : {
          lightningEntry: {
            counterpartyId: candidate.counterpartyId.toLowerCase(),
            entryId: candidate.entryId,
          } satisfies LightningEntryRef,
        };

/**
 * The trade a confirmed outside payment records (decision T1), as a pure function: a purchase
 * for a payment the user made, a sale for one the user received, at the payment's amount and
 * currency, linked to the candidate, from the payment's platform or person, with the source
 * `bank-match` so German FIFO counts it. The premium is left to the ledger, which derives it
 * from the market price. The caller saves it with the payment marked matched
 * (`withBankMatchTrade` does both).
 */
export function bankMatchTrade(
  payment: Pick<
    FiatPayment,
    'amount' | 'currency' | 'direction' | 'counterpartyId' | 'externalRef'
  >,
  candidate: FiatPaymentCandidate,
  facts: BankMatchFacts = {},
  id: string = crypto.randomUUID(),
): Trade {
  if (candidate.kind !== 'bitcoin' && facts.sats === undefined)
    throw new Error('A Liquid or Lightning match needs its BTC amount.');
  return {
    id,
    kind: payment.direction === 'paid' ? 'buy' : 'sell',
    ...(facts.sats !== undefined && { sats: facts.sats }),
    ...(facts.occurredAt && { occurredAt: facts.occurredAt }),
    fiatAmount: payment.amount,
    fiatCurrency: payment.currency,
    ...(payment.counterpartyId && { counterpartyId: payment.counterpartyId }),
    ...(payment.externalRef && { externalRef: payment.externalRef }),
    ...linkOf(candidate),
    source: BANK_MATCH_SOURCE,
  };
}

/**
 * Save the trade of a confirmed outside payment and mark the payment matched, in one undoable
 * edit. A purchase or sale the user typed on the same Bitcoin transaction before (no source)
 * becomes this trade: it keeps its ID and other details and takes the payment's amount,
 * currency and source. Returns the workspace and the trade's ID. Throws when the payment is
 * gone or matched, when its direction does not fit a typed trade, or when the candidate
 * already carries an imported or confirmed trade.
 */
export function withBankMatchTrade<T extends WithTrades>(
  workspace: T,
  paymentId: string,
  candidate: FiatPaymentCandidate,
  facts: BankMatchFacts = {},
  id: string = crypto.randomUUID(),
): { workspace: T; tradeId: string } {
  const records = recordsOf(workspace);
  const payment = records.fiatPayments?.find((entry) => entry.id === paymentId);
  if (!payment) throw new Error('That payment is no longer part of this workspace.');
  if (payment.status === 'matched') throw new Error('This payment is already matched.');
  const fresh = bankMatchTrade(payment, candidate, facts, id);
  const existing = records.entries.find((entry) => {
    if (fresh.txid) return entry.txid === fresh.txid && isTransactionTrade(entry);
    if (fresh.liquidTxid) return entry.liquidTxid === fresh.liquidTxid;
    const ref = fresh.lightningEntry!;
    return (
      entry.lightningEntry?.counterpartyId === ref.counterpartyId &&
      entry.lightningEntry.entryId === ref.entryId
    );
  });
  if (
    existing?.source ||
    (existing && records.fiatPayments?.some((p) => p.tradeId === existing.id))
  )
    throw new Error('This transaction already has a recorded purchase or sale.');
  if (existing?.kind && existing.kind !== fresh.kind)
    throw new Error(
      fresh.kind === 'buy'
        ? 'This transaction has a sale typed on it, not a purchase.'
        : 'This transaction has a purchase typed on it, not a sale.',
    );
  const trade: Trade = existing
    ? (() => {
        // The typed amount and its EUR answers give way to the payment's.
        const {
          fiatAmount: _amount,
          fiatCurrency: _currency,
          eurValue: _eur,
          fiatAmountSource: _answer,
          ...kept
        } = existing;
        return {
          ...kept,
          kind: fresh.kind,
          ...(kept.sats === undefined && fresh.sats !== undefined && { sats: fresh.sats }),
          ...(kept.occurredAt === undefined &&
            fresh.occurredAt && { occurredAt: fresh.occurredAt }),
          fiatAmount: fresh.fiatAmount,
          fiatCurrency: fresh.fiatCurrency,
          ...(kept.counterpartyId === undefined &&
            fresh.counterpartyId && { counterpartyId: fresh.counterpartyId }),
          ...(kept.externalRef === undefined &&
            fresh.externalRef && { externalRef: fresh.externalRef }),
          source: BANK_MATCH_SOURCE,
        };
      })()
    : fresh;
  const entries = existing
    ? records.entries.map((entry) => (entry === existing ? trade : entry))
    : [...records.entries, trade];
  const fiatPayments = records.fiatPayments!.map((entry) => {
    if (entry.id !== paymentId) return entry;
    const { rejectedCandidates: _rejected, ...rest } = entry;
    return { ...rest, status: 'matched' as const, tradeId: trade.id };
  });
  return {
    workspace: withTradeRecords(workspace, { ...records, entries, fiatPayments }),
    tradeId: trade.id,
  };
}

// ---- Sources that follow their evidence ----------------------------------------------------

/** What the answers need of a counterparty (`Counterparty`). */
type CounterpartyKind = { id: string; rampKind?: string };

/** The sats a Lightning payment took from the account: its amount and its routing fee,
 * millisatoshis rounded half away from zero as the ledger rounds them. */
export const lightningPaymentSats = (entry: Pick<LightningEntry, 'msat' | 'feeMsat'>) =>
  Math.round((Math.abs(entry.msat) + entry.feeMsat) / 1000);

/** The user's answer for a Lightning payment: `someone-else` (a disposal), `own` (still the
 * user's), or undefined (not answered). A recipient alone answers too: an own account is the
 * user's, any other counterparty someone else. A recipient that is no longer part of the
 * workspace answers nothing. */
export function lightningPaymentAnswer(
  explanation: LightningExplanation | undefined,
  counterparties: readonly CounterpartyKind[] = [],
): 'someone-else' | 'own' | undefined {
  if (!explanation) return undefined;
  if (explanation.sentToSomeoneElse === true) return 'someone-else';
  if (explanation.sentToSomeoneElse === false) return 'own';
  if (!explanation.recipientId) return undefined;
  const id = explanation.recipientId.toLowerCase();
  const recipient = counterparties.find((party) => party.id.toLowerCase() === id);
  if (!recipient) return undefined;
  return recipient.rampKind === 'own-account' ? 'own' : 'someone-else';
}

/** The media whose round trip is a sale out and a purchase back (decision T5). */
export const ASSET_SWAP_MEDIA = ['monero', 'other-asset'] as const;

export const isAssetSwapMedium = (medium: string | undefined): boolean =>
  medium !== undefined && (ASSET_SWAP_MEDIA as readonly string[]).includes(medium);
