import {
  MAX_PREMIUM_PERCENT,
  MIN_PREMIUM_PERCENT,
} from '../../../../../Core/Workspace/Annotations/fiat';
import { setCounterpartySelection } from '../../../../../Core/Workspace/Counterparties/counterparties';
import {
  checkFiatPayment,
  fiatPaymentsOf,
  isSavedBankRow,
  markFiatPaymentMatched,
  rejectFiatPaymentCandidate,
  unmatchFiatPayment,
  withFiatPayments,
} from '../../../../../Core/Workspace/FiatPayments/fiatPaymentEdits';
import {
  fiatPaymentCandidateKey,
  MAX_FIAT_PAYMENTS,
  type FiatPayment,
} from '../../../../../Core/Workspace/FiatPayments/fiatPayments';
import type { MatchCandidate } from '../../../../../Core/Workspace/FiatPayments/matching';
import {
  provenanceSubjects,
  type ProvenanceResult,
} from '../../../../../Core/Workspace/Provenance/provenance';
import {
  BANK_MATCH_SOURCE,
  withTradeRecords,
  type Trade,
} from '../../../../../Core/Workspace/Trades/tradeRecords';
import type { Workspace } from '../../../../../Core/Workspace/workspace';

/**
 * Edits of the Outside payments section that touch more than the payment list. Each returns
 * the next workspace for one `onChange`, so one Undo restores the state before it.
 *
 * Tax rule (decision T1): a confirmed match counts for tax only through the trade it creates,
 * and that trade is always linked to the transaction or Lightning entry the user confirmed
 * (`source: 'bank-match'`). A payment without a match stays a record and is never a purchase.
 */

/** What the user confirmed: a scored candidate of the matcher, reduced to what is stored. */
export interface ConfirmedMatch {
  candidate: Pick<MatchCandidate, 'ref' | 'time' | 'sats' | 'counterpartyIds'>;
  /** Sats of the trade: the candidate less a returned security deposit. */
  tradeSats: number;
  premiumPercent: number;
}

/** The provenance parts needed to find the wallet side of a transaction. */
export type MatchProvenance = Pick<ProvenanceResult, 'transactions' | 'outputs'>;

function findPayment(workspace: Workspace, paymentId: string): FiatPayment {
  const payment = fiatPaymentsOf(workspace).find((entry) => entry.id === paymentId);
  if (!payment) throw new Error('This payment no longer exists.');
  return payment;
}

/** The wallet receipts of an inflow, as counterparty subjects. */
function receiptSubjects(result: MatchProvenance, txid: string) {
  const transaction = result.transactions.get(txid);
  const anchors = (transaction?.ownOutputIds ?? []).map((id) => ({
    id,
    walletIds: result.outputs.get(id)?.walletIds ?? [],
  }));
  return provenanceSubjects(txid, 'received', anchors);
}

const knownCounterparty = (workspace: Workspace, id: string | undefined): id is string =>
  !!id && !!workspace.counterparties?.definitions.some((party) => party.id === id);

const clampPremium = (value: number) =>
  Math.min(MAX_PREMIUM_PERCENT, Math.max(MIN_PREMIUM_PERCENT, Math.round(value * 100) / 100));

/** Whether a trade records the candidate already, linked or as the transaction its import
 * reported: a second trade on it would count the same purchase or sale twice. */
function recordedByTrade(workspace: Workspace, ref: MatchCandidate['ref']): boolean {
  return (workspace.trades?.entries ?? []).some((trade) =>
    ref.kind === 'lightning'
      ? trade.lightningEntry?.counterpartyId.toLowerCase() === ref.counterpartyId.toLowerCase() &&
        trade.lightningEntry.entryId === ref.entryId
      : [trade.txid, trade.liquidTxid, trade.reportedTxid].some(
          (txid) => txid?.toLowerCase() === ref.txid.toLowerCase(),
        ),
  );
}

/** The trade a confirmed match creates: a buy for a paid payment, a sale for a received one. */
export function matchTrade(payment: FiatPayment, match: ConfirmedMatch, id: string): Trade {
  const { ref, time } = match.candidate;
  const link: Partial<Trade> =
    ref.kind === 'bitcoin'
      ? { txid: ref.txid }
      : ref.kind === 'liquid'
        ? { liquidTxid: ref.txid, occurredAt: new Date(time).toISOString() }
        : {
            lightningEntry: { counterpartyId: ref.counterpartyId, entryId: ref.entryId },
            occurredAt: new Date(time).toISOString(),
          };
  return {
    id,
    kind: payment.direction === 'paid' ? 'buy' : 'sell',
    ...link,
    sats: match.tradeSats,
    ...(match.candidate.sats !== match.tradeSats && { matchedSats: match.candidate.sats }),
    fiatAmount: payment.amount,
    fiatCurrency: payment.currency,
    premiumPercent: clampPremium(match.premiumPercent),
    ...(payment.counterpartyId && { counterpartyId: payment.counterpartyId }),
    // The note goes along, so the imported-descriptions review can offer it as the label.
    ...(payment.note && { note: payment.note }),
    source: BANK_MATCH_SOURCE,
  };
}

/**
 * Confirms `match` for the payment: creates the linked trade, marks the payment matched and, for
 * a purchase received on chain, assigns the payment's counterparty as the sender so the inflow
 * takes its class. One edit.
 */
export function confirmFiatPaymentMatch(
  workspace: Workspace,
  paymentId: string,
  match: ConfirmedMatch,
  result: MatchProvenance,
  tradeId: string = crypto.randomUUID(),
): Workspace {
  const payment = findPayment(workspace, paymentId);
  if (payment.status !== 'open') throw new Error('Only an open payment can be matched.');
  if (!(match.tradeSats > 0)) throw new Error('The candidate has no bitcoin amount.');
  if (recordedByTrade(workspace, match.candidate.ref))
    throw new Error(
      'A trade already records this transaction, such as an imported Bisq trade. Link that trade instead.',
    );
  const trade = matchTrade(payment, match, tradeId);
  const ref = match.candidate.ref;
  const partyId = payment.counterpartyId;
  // A sender the user assigned before stays theirs: the match records only one it sets itself.
  const assignSender =
    payment.direction === 'paid' &&
    ref.kind === 'bitcoin' &&
    knownCounterparty(workspace, partyId) &&
    !match.candidate.counterpartyIds.includes(partyId);
  const records = workspace.trades ?? { entries: [] };
  let next = withTradeRecords(workspace, {
    ...records,
    entries: [...records.entries, trade],
    fiatPayments: markFiatPaymentMatched(
      fiatPaymentsOf(workspace),
      paymentId,
      tradeId,
      assignSender,
    ),
  });
  if (assignSender && ref.kind === 'bitcoin')
    for (const subject of receiptSubjects(result, ref.txid))
      next = setCounterpartySelection(next, partyId!, subject, 'all');
  return next;
}

/** The transaction or entry a matched payment's trade records. */
export function matchedTrade(workspace: Workspace, payment: FiatPayment): Trade | undefined {
  return payment.tradeId
    ? workspace.trades?.entries.find((trade) => trade.id === payment.tradeId)
    : undefined;
}

/**
 * Undoes a match: removes the trade it created, opens the payment again and takes back the
 * sender the match assigned on chain (`senderAssigned`), never one the user assigned before. One edit. Returns whether a sender was taken back.
 */
export function undoFiatPaymentMatch(
  workspace: Workspace,
  paymentId: string,
  result: MatchProvenance,
): { workspace: Workspace; senderRemoved: boolean } {
  const payment = findPayment(workspace, paymentId);
  if (payment.status !== 'matched') throw new Error('This payment is not matched.');
  const trade = matchedTrade(workspace, payment);
  const records = workspace.trades ?? { entries: [] };
  let next = withTradeRecords(workspace, {
    ...records,
    entries: records.entries.filter((entry) => entry.id !== payment.tradeId),
    fiatPayments: unmatchFiatPayment(fiatPaymentsOf(workspace), paymentId),
  });
  let senderRemoved = false;
  // The sender the match set is the trade's counterparty; the payment's may have changed since.
  // A sender the user had assigned before the match is left alone.
  const partyId = trade?.counterpartyId;
  if (
    payment.senderAssigned &&
    trade &&
    (trade.source === BANK_MATCH_SOURCE || trade.taxEvidence?.source === BANK_MATCH_SOURCE) &&
    trade.txid &&
    trade.kind === 'buy' &&
    knownCounterparty(next, partyId)
  )
    for (const subject of receiptSubjects(result, trade.txid)) {
      const before = next;
      next = setCounterpartySelection(next, partyId, subject, 'none');
      if (next !== before) senderRemoved = true;
    }
  return { workspace: next, senderRemoved };
}

/** Remembers that the candidate is not this payment, so the matcher no longer lists it. */
export function rejectFiatPaymentMatch(
  workspace: Workspace,
  paymentId: string,
  ref: MatchCandidate['ref'],
): Workspace {
  const key = fiatPaymentCandidateKey(ref);
  return editFiatPayments(workspace, (list) => rejectFiatPaymentCandidate(list, paymentId, key));
}

/** Applies an edit of the payment list (`fiatPaymentEdits`) to the workspace. */
export function editFiatPayments(
  workspace: Workspace,
  edit: (list: readonly FiatPayment[]) => readonly FiatPayment[],
): Workspace {
  return withFiatPayments(workspace, edit(fiatPaymentsOf(workspace)));
}

/**
 * Adds the payments of ticked statement rows. A row already saved before this import is left
 * out and counted; two alike rows of one statement (two transfers of the same amount on one day
 * without a bank reference) stay two payments.
 */
export function addTickedFiatPayments(
  workspace: Workspace,
  payments: readonly FiatPayment[],
): { workspace: Workspace; added: FiatPayment[]; alreadySaved: number } {
  const before = fiatPaymentsOf(workspace);
  const added = payments.filter((payment) => !isSavedBankRow(before, payment, payment.source));
  for (const payment of added) checkFiatPayment(payment);
  if (before.length + added.length > MAX_FIAT_PAYMENTS)
    throw new Error(
      `A workspace keeps at most ${MAX_FIAT_PAYMENTS.toLocaleString('en')} outside payments.`,
    );
  const fresh = added.map((payment): FiatPayment => ({ ...payment, status: 'open' }));
  return {
    workspace: withFiatPayments(workspace, [...before, ...fresh]),
    added: fresh,
    alreadySaved: payments.length - added.length,
  };
}
