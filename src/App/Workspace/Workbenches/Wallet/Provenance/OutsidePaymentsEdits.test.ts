import { describe, expect, it } from 'vitest';
import {
  counterpartySelectionLinks,
  setCounterpartySelection,
} from '../../../../../Core/Workspace/Counterparties/counterparties';
import {
  fiatPaymentsOf,
  updateFiatPayment,
} from '../../../../../Core/Workspace/FiatPayments/fiatPaymentEdits';
import { saveCounterparty } from '../../../../../Core/Workspace/Counterparties/counterparties';
import {
  collectMatchCandidates,
  matchFiatPayments,
  type ScoredMatch,
} from '../../../../../Core/Workspace/FiatPayments/matching';
import {
  computeProvenance,
  provenanceSubjects,
} from '../../../../../Core/Workspace/Provenance/provenance';
import { countsForTax } from '../../../../../Core/Workspace/Trades/pooledFifo';
import type { LedgerRow } from '../../../../../Core/Workspace/Trades/ledger';
import type { FiatPayment } from '../../../../../Core/Workspace/FiatPayments/fiatPayments';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import {
  addTickedFiatPayments,
  confirmFiatPaymentMatch,
  editFiatPayments,
  rejectFiatPaymentMatch,
  undoFiatPaymentMatch,
} from './OutsidePaymentsEdits';
import { parseTypedAmount } from './OutsidePaymentsForm';
import {
  ARRIVED_AT,
  INFLOW,
  outsidePaymentsWorkspace,
  PAID_AT,
  PAYMENT_ID,
  SELLER_ID,
  uuid,
} from './OutsidePayments.test-helpers';

const TRADE_ID = uuid(99);

function scored(workspace: Workspace) {
  const result = computeProvenance(workspace);
  const matches = matchFiatPayments(
    fiatPaymentsOf(workspace),
    collectMatchCandidates(workspace, result),
    { prices: workspace.view.prices?.series, timeZone: 'UTC' },
  );
  return { result, matches };
}

function best(workspace: Workspace): {
  match: ScoredMatch;
  result: ReturnType<typeof computeProvenance>;
} {
  const { result, matches } = scored(workspace);
  const entry = matches.find((item) => item.paymentId === PAYMENT_ID)!;
  expect(entry.status).toBe('scored');
  return { match: entry.candidates[0], result };
}

const senderLinks = (workspace: Workspace) => {
  const result = computeProvenance(workspace);
  const transaction = result.transactions.get(INFLOW)!;
  const anchors = transaction.ownOutputIds.map((id) => ({
    id,
    walletIds: result.outputs.get(id)!.walletIds,
  }));
  return anchors.length
    ? counterpartySelectionLinks(workspace, {
        kind: 'wallet-transaction',
        walletId: anchors[0].walletIds[0],
        transactionId: INFLOW,
        direction: 'received',
        walletOutputIds: anchors.map((anchor) => anchor.id),
      }).filter((link) => link.counterpartyId === SELLER_ID)
    : [];
};

describe('confirming an outside payment match', () => {
  it('creates a bank-match purchase on the transaction, marks the payment and sets the sender in one edit', () => {
    const workspace = outsidePaymentsWorkspace([{ note: 'Trade with Alice' }]);
    const { match, result } = best(workspace);
    expect(match.candidate.key).toBe(`btc:${INFLOW}`);
    const next = confirmFiatPaymentMatch(workspace, PAYMENT_ID, match, result, TRADE_ID);
    const trade = next.trades!.entries.find((entry) => entry.id === TRADE_ID)!;
    expect(trade).toMatchObject({
      kind: 'buy',
      txid: INFLOW,
      sats: 980_000,
      fiatAmount: 500,
      fiatCurrency: 'EUR',
      counterpartyId: SELLER_ID,
      note: 'Trade with Alice',
      source: 'bank-match',
    });
    expect(trade.premiumPercent).toBeCloseTo(2.04, 2);
    expect(trade.occurredAt).toBeUndefined();
    // T1: the trade is linked to the transaction and counts for tax.
    expect(countsForTax({ trade, kind: 'buy', issues: [] } as unknown as LedgerRow)).toBe(true);
    expect(fiatPaymentsOf(next)[0]).toMatchObject({ status: 'matched', tradeId: TRADE_ID });
    expect(senderLinks(next)).toHaveLength(1);
    // The workspace Undo returns to is untouched.
    expect(workspace.trades!.entries).toEqual([]);
    expect(fiatPaymentsOf(workspace)[0].status).toBe('open');
    expect(senderLinks(workspace)).toHaveLength(0);
    // The matched payment and its arrival are no longer offered.
    const after = scored(next).matches[0];
    expect(after.status).toBe('closed');
  });

  it('keeps a payment without a match as a record, never a trade', () => {
    const workspace = outsidePaymentsWorkspace();
    expect(workspace.trades!.entries).toEqual([]);
    expect(fiatPaymentsOf(workspace)).toHaveLength(1);
  });

  it('records a Lightning receipt as a purchase on the entry with its time and sets no sender', () => {
    const workspace = outsidePaymentsWorkspace();
    const account = uuid(60);
    const next = confirmFiatPaymentMatch(
      workspace,
      PAYMENT_ID,
      {
        candidate: {
          ref: { kind: 'lightning', counterpartyId: account, entryId: 'phoenix:r1' },
          time: ARRIVED_AT,
          sats: 990_000,
          counterpartyIds: [],
        },
        tradeSats: 990_000,
        premiumPercent: 1.0101,
      },
      computeProvenance(workspace),
      TRADE_ID,
    );
    expect(next.trades!.entries[0]).toMatchObject({
      kind: 'buy',
      lightningEntry: { counterpartyId: account, entryId: 'phoenix:r1' },
      occurredAt: new Date(ARRIVED_AT).toISOString(),
      sats: 990_000,
      premiumPercent: 1.01,
      source: 'bank-match',
    });
    expect(next.trades!.entries[0].txid).toBeUndefined();
    expect(senderLinks(next)).toHaveLength(0);
  });

  it('records a received payment as a sale', () => {
    const workspace = outsidePaymentsWorkspace([{ direction: 'received' }]);
    const next = confirmFiatPaymentMatch(
      workspace,
      PAYMENT_ID,
      {
        candidate: {
          ref: { kind: 'bitcoin', txid: INFLOW },
          time: ARRIVED_AT,
          sats: 1,
          counterpartyIds: [],
        },
        tradeSats: 980_000,
        premiumPercent: -1,
      },
      computeProvenance(workspace),
      TRADE_ID,
    );
    expect(next.trades!.entries[0].kind).toBe('sell');
    // A sale assigns no sender.
    expect(senderLinks(next)).toHaveLength(0);
  });

  it('refuses a transaction an imported trade reported, so FIFO never counts it twice', () => {
    const workspace = outsidePaymentsWorkspace();
    const { match, result } = best(workspace);
    // A Bisq buy imported with the payout as its reported transaction, not linked yet.
    workspace.trades!.entries = [
      {
        id: uuid(97),
        kind: 'buy',
        sats: 980_000,
        fiatAmount: 500,
        fiatCurrency: 'EUR',
        occurredAt: new Date(PAID_AT).toISOString(),
        reportedTxid: INFLOW,
        source: 'bisq',
      },
    ];
    expect(scored(workspace).matches[0].candidates).toEqual([]);
    expect(() => confirmFiatPaymentMatch(workspace, PAYMENT_ID, match, result, TRADE_ID)).toThrow(
      'A trade already records this transaction',
    );
  });

  it('refuses a dismissed or already matched payment', () => {
    const dismissed = outsidePaymentsWorkspace([{ status: 'dismissed' }]);
    const { match, result } = best(outsidePaymentsWorkspace());
    expect(() => confirmFiatPaymentMatch(dismissed, PAYMENT_ID, match, result, TRADE_ID)).toThrow(
      'Only an open payment can be matched.',
    );
    const workspace = outsidePaymentsWorkspace();
    const matched = confirmFiatPaymentMatch(workspace, PAYMENT_ID, match, result, TRADE_ID);
    expect(() => confirmFiatPaymentMatch(matched, PAYMENT_ID, match, result, uuid(98))).toThrow();
  });
});

describe('undoing a match', () => {
  it('removes the trade and the sender and opens the payment again in one edit', () => {
    const workspace = outsidePaymentsWorkspace();
    const { match, result } = best(workspace);
    const matched = confirmFiatPaymentMatch(workspace, PAYMENT_ID, match, result, TRADE_ID);
    expect(fiatPaymentsOf(matched)[0].senderAssigned).toBe(true);
    const undone = undoFiatPaymentMatch(matched, PAYMENT_ID, computeProvenance(matched));
    expect(undone.senderRemoved).toBe(true);
    expect(fiatPaymentsOf(undone.workspace)[0].senderAssigned).toBeUndefined();
    expect(undone.workspace.trades!.entries).toEqual([]);
    const payment = fiatPaymentsOf(undone.workspace)[0];
    expect(payment.status).toBe('open');
    expect(payment.tradeId).toBeUndefined();
    expect(senderLinks(undone.workspace)).toHaveLength(0);
    expect(best(undone.workspace).match.candidate.key).toBe(`btc:${INFLOW}`);
  });

  it('keeps a sender the user assigned before the match', () => {
    let workspace = outsidePaymentsWorkspace();
    const before = computeProvenance(workspace);
    const anchors = before.transactions.get(INFLOW)!.ownOutputIds.map((id) => ({
      id,
      walletIds: before.outputs.get(id)!.walletIds,
    }));
    for (const subject of provenanceSubjects(INFLOW, 'received', anchors))
      workspace = setCounterpartySelection(workspace, SELLER_ID, subject, 'all');
    expect(senderLinks(workspace)).toHaveLength(1);
    const { match, result } = best(workspace);
    expect(match.candidate.counterpartyIds).toEqual([SELLER_ID]);
    const matched = confirmFiatPaymentMatch(workspace, PAYMENT_ID, match, result, TRADE_ID);
    expect(fiatPaymentsOf(matched)[0].senderAssigned).toBeUndefined();
    const undone = undoFiatPaymentMatch(matched, PAYMENT_ID, computeProvenance(matched));
    expect(undone.senderRemoved).toBe(false);
    expect(undone.workspace.trades!.entries).toEqual([]);
    expect(senderLinks(undone.workspace)).toHaveLength(1);
  });

  it('takes back the sender the match set even after the payment names someone else', () => {
    let workspace = outsidePaymentsWorkspace();
    const { match, result } = best(workspace);
    workspace = confirmFiatPaymentMatch(workspace, PAYMENT_ID, match, result, TRADE_ID);
    workspace = saveCounterparty(workspace, { id: uuid(40), name: 'Other seller' });
    workspace = editFiatPayments(workspace, (list) =>
      updateFiatPayment(list, PAYMENT_ID, { counterpartyId: uuid(40) }),
    );
    const undone = undoFiatPaymentMatch(workspace, PAYMENT_ID, computeProvenance(workspace));
    expect(undone.senderRemoved).toBe(true);
    expect(senderLinks(undone.workspace)).toHaveLength(0);
  });

  it('refuses a payment that is not matched', () => {
    const workspace = outsidePaymentsWorkspace();
    expect(() => undoFiatPaymentMatch(workspace, PAYMENT_ID, computeProvenance(workspace))).toThrow(
      'This payment is not matched.',
    );
  });
});

describe('rejecting a candidate', () => {
  it('stores the candidate key and stops offering it, in one edit', () => {
    const workspace = outsidePaymentsWorkspace();
    const { match } = best(workspace);
    const next = rejectFiatPaymentMatch(workspace, PAYMENT_ID, match.candidate.ref);
    expect(fiatPaymentsOf(next)[0].rejectedCandidates).toEqual([`btc:${INFLOW}`]);
    const entry = scored(next).matches[0];
    expect(entry.candidates.map((candidate) => candidate.candidate.key)).not.toContain(
      `btc:${INFLOW}`,
    );
    expect(next.trades!.entries).toEqual([]);
  });
});

describe('adding ticked statement rows', () => {
  const row = (n: number, overrides: Partial<FiatPayment> = {}): FiatPayment => ({
    id: uuid(200 + n),
    date: '2024-03-15',
    amount: 100,
    currency: 'EUR',
    direction: 'paid',
    source: 'paste',
    status: 'open',
    ...overrides,
  });

  it('keeps two alike rows of one statement and leaves out rows saved before', () => {
    const workspace = outsidePaymentsWorkspace([]);
    const first = addTickedFiatPayments(workspace, [row(1), row(2)]);
    expect(first.added).toHaveLength(2);
    expect(fiatPaymentsOf(first.workspace)).toHaveLength(2);
    const again = addTickedFiatPayments(first.workspace, [row(3), row(4), row(5, { amount: 7 })]);
    expect(again.alreadySaved).toBe(2);
    expect(again.added.map((payment) => payment.amount)).toEqual([7]);
  });

  it('refuses an invalid row', () => {
    expect(() =>
      addTickedFiatPayments(outsidePaymentsWorkspace([]), [row(1, { amount: -1 })]),
    ).toThrow('Enter a positive amount with at most two decimals.');
  });
});

describe('typed amounts', () => {
  it.each([
    ['500', 500],
    ['500.5', 500.5],
    ['1.250,50', 1250.5],
    ['1,250.50', 1250.5],
    ['1.250', 1250],
    ['1,000', 1000],
    ['1.250.000', 1_250_000],
    ['1,000,000', 1_000_000],
    ['12,5', 12.5],
    ['abc', Number.NaN],
  ])('reads %s', (text, expected) => {
    expect(parseTypedAmount(text)).toEqual(expected);
  });
});
