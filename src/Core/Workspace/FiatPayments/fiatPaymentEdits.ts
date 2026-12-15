// Edits of the outside payments list. Each returns a new list (or workspace) for one undoable
// edit and leaves the input untouched. Creating the trade of a confirmed match is the matcher's
// edit; `markFiatPaymentMatched` and `unmatchFiatPayment` only set the payment's side.

import { withTradeRecords } from '../Trades/tradeRecords';
import type { Workspace } from '../workspace';
import {
  isFiatCurrency,
  isFiatPaymentAmount,
  isFiatPaymentDate,
  MAX_FIAT_PAYMENT_NOTE,
  MAX_FIAT_PAYMENT_PLATFORM,
  MAX_FIAT_PAYMENTS,
  MAX_REJECTED_CANDIDATES,
  normalizeBankReference,
  withoutIban,
  type FiatCurrency,
  type FiatPayment,
  type FiatPaymentDirection,
} from './fiatPayments';
import type { BankRow } from './import/bankRows';

/** What the user types in the "Add payment" form. */
export interface FiatPaymentInput {
  date: string;
  amount: number;
  currency: FiatCurrency;
  direction: FiatPaymentDirection;
  platform?: string;
  counterpartyId?: string;
  note?: string;
}

/** Fields a later edit may change. `undefined` clears an optional field. */
export type FiatPaymentChange = Partial<FiatPaymentInput>;

/** Fields the trade of a confirmed match was made from; they stay fixed while it is matched. */
const MATCHED_FIELDS = ['date', 'amount', 'currency', 'direction'] as const;

const clean = (text: string | undefined, max: number, scrub = false) => {
  const trimmed = (scrub && text ? withoutIban(text) : text)?.trim().slice(0, max);
  return trimmed || undefined;
};

/** Checks one payment's fields; throws a message for the form on the first problem. */
export function checkFiatPayment(
  payment: Pick<FiatPayment, 'date' | 'amount' | 'currency' | 'direction'>,
) {
  if (!isFiatPaymentDate(payment.date)) throw new Error('Use a date such as 2024-03-15.');
  if (!isFiatPaymentAmount(payment.amount))
    throw new Error('Enter a positive amount with at most two decimals.');
  if (!isFiatCurrency(payment.currency)) throw new Error('Choose EUR, USD, CHF or GBP.');
  if (payment.direction !== 'paid' && payment.direction !== 'received')
    throw new Error('Choose paid or received.');
}

/** A payment with optional fields trimmed and empty ones left out. */
function normalized(payment: FiatPayment): FiatPayment {
  const { platform, counterpartyId, note, externalRef, rejectedCandidates, tradeId, ...rest } =
    payment;
  const keptPlatform = clean(platform, MAX_FIAT_PAYMENT_PLATFORM);
  const keptNote = clean(note, MAX_FIAT_PAYMENT_NOTE, true);
  return {
    ...rest,
    ...(keptPlatform && { platform: keptPlatform }),
    ...(counterpartyId && { counterpartyId }),
    ...(keptNote && { note: keptNote }),
    ...(externalRef && { externalRef }),
    ...(tradeId && { tradeId }),
    ...(rejectedCandidates?.length && { rejectedCandidates }),
  };
}

function find(list: readonly FiatPayment[], id: string): FiatPayment {
  const payment = list.find((entry) => entry.id === id);
  if (!payment) throw new Error('This payment no longer exists.');
  return payment;
}

const replace = (list: readonly FiatPayment[], next: FiatPayment) =>
  list.map((entry) => (entry.id === next.id ? next : entry));

function checkRoom(list: readonly FiatPayment[], adding: number) {
  if (list.length + adding > MAX_FIAT_PAYMENTS)
    throw new Error(
      `A workspace keeps at most ${MAX_FIAT_PAYMENTS.toLocaleString('en')} outside payments.`,
    );
}

/** Adds a payment typed by hand. */
export function addFiatPayment(
  list: readonly FiatPayment[],
  input: FiatPaymentInput,
  createId: () => string = () => crypto.randomUUID(),
): { list: FiatPayment[]; payment: FiatPayment } {
  checkFiatPayment(input);
  checkRoom(list, 1);
  const payment = normalized({ ...input, id: createId(), source: 'manual', status: 'open' });
  return { list: [...list, payment], payment };
}

/**
 * True when `row` of a statement is already saved: the same bank reference, or without one the
 * same source, date, amount, currency and direction. The preview marks such rows.
 */
export function isSavedBankRow(
  list: readonly FiatPayment[],
  row: Pick<BankRow, 'date' | 'amount' | 'currency' | 'direction' | 'externalRef'>,
  source: FiatPayment['source'],
): boolean {
  const reference = row.externalRef && normalizeBankReference(row.externalRef);
  return list.some(
    (payment) =>
      payment.amount === row.amount &&
      payment.currency === row.currency &&
      payment.direction === row.direction &&
      (reference && payment.externalRef
        ? normalizeBankReference(payment.externalRef) === reference
        : payment.source === source && payment.date === row.date),
  );
}

/**
 * Adds payments from ticked statement rows (`paymentsFromTickedRows`). Rows already saved are
 * left out and counted, so importing the same statement twice adds nothing.
 */
export function addImportedFiatPayments(
  list: readonly FiatPayment[],
  payments: readonly FiatPayment[],
): { list: FiatPayment[]; added: number; alreadySaved: number } {
  const next = [...list];
  let alreadySaved = 0;
  for (const payment of payments) {
    checkFiatPayment(payment);
    if (isSavedBankRow(next, payment, payment.source)) alreadySaved++;
    else next.push(normalized({ ...payment, status: 'open' }));
  }
  checkRoom(list, next.length - list.length);
  return { list: next, added: next.length - list.length, alreadySaved };
}

/** Changes the fields of a payment. Date, amount, currency and direction of a matched payment
 * stay as they are until the match is undone. */
export function updateFiatPayment(
  list: readonly FiatPayment[],
  id: string,
  change: FiatPaymentChange,
): FiatPayment[] {
  const payment = find(list, id);
  if (
    payment.status === 'matched' &&
    MATCHED_FIELDS.some((field) => field in change && change[field] !== payment[field])
  )
    throw new Error('Undo the match before changing the date, amount, currency or direction.');
  const next: FiatPayment = { ...payment };
  for (const [field, value] of Object.entries(change) as [keyof FiatPaymentChange, unknown][]) {
    if (value === undefined) delete (next as Partial<FiatPayment>)[field];
    else (next as unknown as Record<string, unknown>)[field] = value;
  }
  checkFiatPayment(next);
  return replace(list, normalized(next));
}

/** Removes a payment. A matched one must be unmatched first, so its trade is never orphaned
 * silently. */
export function removeFiatPayment(list: readonly FiatPayment[], id: string): FiatPayment[] {
  if (find(list, id).status === 'matched')
    throw new Error('Undo the match before removing the payment.');
  return list.filter((entry) => entry.id !== id);
}

/** "Not a bitcoin trade after all": the matcher skips a dismissed payment. */
export function dismissFiatPayment(list: readonly FiatPayment[], id: string): FiatPayment[] {
  const payment = find(list, id);
  if (payment.status === 'matched')
    throw new Error('Undo the match before dismissing the payment.');
  return payment.status === 'dismissed'
    ? [...list]
    : replace(list, { ...payment, status: 'dismissed' });
}

export function reopenFiatPayment(list: readonly FiatPayment[], id: string): FiatPayment[] {
  const payment = find(list, id);
  return payment.status === 'dismissed' ? replace(list, { ...payment, status: 'open' }) : [...list];
}

/** Records that the user confirmed `tradeId` as this payment's trade. */
export function markFiatPaymentMatched(
  list: readonly FiatPayment[],
  id: string,
  tradeId: string,
  senderAssigned = false,
): FiatPayment[] {
  const { senderAssigned: _before, ...payment } = find(list, id);
  if (payment.status === 'matched' && payment.tradeId !== tradeId)
    throw new Error('This payment is already matched.');
  if (list.some((entry) => entry.id !== id && entry.tradeId === tradeId))
    throw new Error('This trade is already matched to another payment.');
  return replace(list, {
    ...payment,
    status: 'matched',
    tradeId,
    ...(senderAssigned && { senderAssigned: true as const }),
  });
}

/** Undoes a match on the payment's side; the caller removes the trade in the same edit. */
export function unmatchFiatPayment(list: readonly FiatPayment[], id: string): FiatPayment[] {
  const { tradeId: _trade, senderAssigned: _sender, ...payment } = find(list, id);
  return payment.status === 'matched' ? replace(list, { ...payment, status: 'open' }) : [...list];
}

/** Remembers that the candidate with `key` is not this payment; the oldest drops past the cap. */
export function rejectFiatPaymentCandidate(
  list: readonly FiatPayment[],
  id: string,
  key: string,
): FiatPayment[] {
  const payment = find(list, id);
  const kept = (payment.rejectedCandidates ?? []).filter((entry) => entry !== key);
  const rejectedCandidates = [...kept, key].slice(-MAX_REJECTED_CANDIDATES);
  return replace(list, { ...payment, rejectedCandidates });
}

/** Offers every rejected candidate again. */
export function clearRejectedCandidates(list: readonly FiatPayment[], id: string): FiatPayment[] {
  const { rejectedCandidates: _gone, ...payment } = find(list, id);
  return replace(list, payment);
}

type WithTrades = Pick<Workspace, 'trades'>;

/** The workspace's outside payments. */
export function fiatPaymentsOf(workspace: WithTrades): FiatPayment[] {
  return workspace.trades?.fiatPayments ?? [];
}

/** The workspace with `list` as its outside payments, validated with the other trade records. */
export function withFiatPayments<T extends WithTrades>(
  workspace: T,
  list: readonly FiatPayment[],
): T {
  return withTradeRecords(workspace, {
    entries: [],
    ...workspace.trades,
    fiatPayments: [...list],
  });
}
