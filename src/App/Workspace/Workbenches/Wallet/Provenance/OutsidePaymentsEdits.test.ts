import { describe, expect, it } from 'vitest';
import { counterpartySelectionLinks } from '../../../../../Core/Workspace/Counterparties/counterparties';
import { fiatPaymentsOf } from '../../../../../Core/Workspace/FiatPayments/fiatPaymentEdits';
import {
  collectMatchCandidates,
  matchFiatPayments,
  type ScoredMatch,
} from '../../../../../Core/Workspace/FiatPayments/matching';
import { computeProvenance } from '../../../../../Core/Workspace/Provenance/provenance';
import { countsForTax } from '../../../../../Core/Workspace/Trades/pooledFifo';
import type { LedgerRow } from '../../../../../Core/Workspace/Trades/ledger';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import {
  confirmFiatPaymentMatch,
  rejectFiatPaymentMatch,
  undoFiatPaymentMatch,
} from './OutsidePaymentsEdits';
import {
  ARRIVED_AT,
  INFLOW,
  outsidePaymentsWorkspace,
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
    const undone = undoFiatPaymentMatch(matched, PAYMENT_ID, computeProvenance(matched));
    expect(undone.senderRemoved).toBe(true);
    expect(undone.workspace.trades!.entries).toEqual([]);
    const payment = fiatPaymentsOf(undone.workspace)[0];
    expect(payment.status).toBe('open');
    expect(payment.tradeId).toBeUndefined();
    expect(senderLinks(undone.workspace)).toHaveLength(0);
    expect(best(undone.workspace).match.candidate.key).toBe(`btc:${INFLOW}`);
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
