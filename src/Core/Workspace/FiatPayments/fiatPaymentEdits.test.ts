import { describe, expect, it } from 'vitest';
import {
  addFiatPayment,
  addImportedFiatPayments,
  checkFiatPayment,
  clearRejectedCandidates,
  dismissFiatPayment,
  fiatPaymentsOf,
  isSavedBankRow,
  markFiatPaymentMatched,
  rejectFiatPaymentCandidate,
  removeFiatPayment,
  reopenFiatPayment,
  unmatchFiatPayment,
  updateFiatPayment,
  type FiatPaymentInput,
} from './fiatPaymentEdits';
import {
  isFiatPaymentDate,
  MAX_FIAT_PAYMENTS,
  MAX_REJECTED_CANDIDATES,
  withoutIban,
  type FiatPayment,
} from './fiatPayments';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TRADE = id(900);
const input: FiatPaymentInput = {
  date: '2026-03-03',
  amount: 500,
  currency: 'EUR',
  direction: 'paid',
};

function imported(n: number, change: Partial<FiatPayment> = {}): FiatPayment {
  return {
    id: id(n),
    date: '2026-03-03',
    amount: 500,
    currency: 'EUR',
    direction: 'paid',
    source: 'camt053',
    externalRef: `REF-${n}`,
    status: 'open',
    ...change,
  };
}

describe('outside payment records', () => {
  it('accepts calendar dates and timestamps with an offset only', () => {
    expect(isFiatPaymentDate('2026-03-03')).toBe(true);
    expect(isFiatPaymentDate('2026-03-03T19:42:12.000Z')).toBe(true);
    expect(isFiatPaymentDate('2026-03-03T19:42:12+01:00')).toBe(true);
    expect(isFiatPaymentDate('2026-03-03 19:42')).toBe(false);
    expect(isFiatPaymentDate('2026-02-30')).toBe(false);
  });

  it('removes IBAN-shaped groups from text', () => {
    expect(withoutIban('Pay DE89370400440532013000 now')).toBe('Pay [IBAN] now');
    expect(withoutIban('Order 7f3a')).toBe('Order 7f3a');
  });
});

describe('outside payment edits', () => {
  it('adds a payment typed by hand, trimmed and without an IBAN in the note', () => {
    const { list, payment } = addFiatPayment(
      [],
      { ...input, platform: '  ', note: ' Peach  DE89 3704 0044 0532 0130 00 ' },
      () => id(1),
    );
    expect(list).toEqual([payment]);
    expect(payment).toEqual({
      ...input,
      id: id(1),
      note: 'Peach [IBAN]',
      source: 'manual',
      status: 'open',
    });
  });

  it('refuses invalid fields', () => {
    expect(() => checkFiatPayment({ ...input, date: '03.03.2026' })).toThrow('Use a date');
    expect(() => checkFiatPayment({ ...input, amount: 0 })).toThrow('positive amount');
    expect(() => checkFiatPayment({ ...input, amount: 1.234 })).toThrow('two decimals');
    expect(() => checkFiatPayment({ ...input, currency: 'PLN' as 'EUR' })).toThrow('EUR, USD');
    expect(() => checkFiatPayment({ ...input, direction: 'in' as 'paid' })).toThrow('paid or');
  });

  it('adds a statement once, however often it is imported', () => {
    const first = addImportedFiatPayments([], [imported(1), imported(2, { amount: 80 })]);
    expect(first).toMatchObject({ added: 2, alreadySaved: 0 });
    const again = addImportedFiatPayments(first.list, [
      imported(3, { externalRef: 'REF-1' }),
      imported(4, { externalRef: 'REF-4' }),
    ]);
    expect(again).toMatchObject({ added: 1, alreadySaved: 1 });
    expect(again.list.map((payment) => payment.id)).toEqual([id(1), id(2), id(4)]);
  });

  it('finds a saved row without a reference by source, date, amount and direction', () => {
    const list = [imported(1, { externalRef: undefined, source: 'revolut-csv' })];
    const row = { date: '2026-03-03', amount: 500, currency: 'EUR', direction: 'paid' } as const;
    expect(isSavedBankRow(list, row, 'revolut-csv')).toBe(true);
    expect(isSavedBankRow(list, row, 'paste')).toBe(false);
    expect(isSavedBankRow(list, { ...row, direction: 'received' }, 'revolut-csv')).toBe(false);
  });

  it('keeps at most the payment budget', () => {
    const full = Array.from({ length: MAX_FIAT_PAYMENTS }, (_, n) => imported(n + 1));
    expect(() => addFiatPayment(full, input, () => id(99_999))).toThrow('at most 5,000');
    expect(() => addImportedFiatPayments(full, [imported(99_999)])).toThrow('at most 5,000');
  });

  it('changes and clears fields', () => {
    const list = [imported(1, { platform: 'Peach', note: 'x' })];
    const next = updateFiatPayment(list, id(1), { amount: 450.5, platform: undefined, note: '' });
    expect(next[0]).toEqual(imported(1, { amount: 450.5 }));
    expect(list[0].platform).toBe('Peach');
    expect(() => updateFiatPayment(list, id(1), { amount: -1 })).toThrow('positive amount');
    expect(() => updateFiatPayment(list, id(2), { note: 'y' })).toThrow('no longer exists');
  });

  it('keeps the matched fields fixed until the match is undone', () => {
    const list = markFiatPaymentMatched([imported(1)], id(1), TRADE);
    expect(list[0]).toMatchObject({ status: 'matched', tradeId: TRADE });
    expect(() => updateFiatPayment(list, id(1), { amount: 400 })).toThrow('Undo the match');
    expect(updateFiatPayment(list, id(1), { amount: 500, note: 'Peach' })[0].note).toBe('Peach');
    expect(() => removeFiatPayment(list, id(1))).toThrow('Undo the match');
    expect(() => dismissFiatPayment(list, id(1))).toThrow('Undo the match');
    const undone = unmatchFiatPayment(list, id(1));
    expect(undone[0]).toEqual(imported(1));
    expect(removeFiatPayment(undone, id(1))).toEqual([]);
  });

  it('matches a trade to one payment only', () => {
    const list = markFiatPaymentMatched([imported(1), imported(2)], id(1), TRADE);
    expect(() => markFiatPaymentMatched(list, id(2), TRADE)).toThrow('another payment');
    expect(() => markFiatPaymentMatched(list, id(1), id(901))).toThrow('already matched');
    expect(markFiatPaymentMatched(list, id(1), TRADE)).toEqual(list);
  });

  it('dismisses and reopens', () => {
    const dismissed = dismissFiatPayment([imported(1)], id(1));
    expect(dismissed[0].status).toBe('dismissed');
    expect(reopenFiatPayment(dismissed, id(1))[0].status).toBe('open');
  });

  it('remembers rejected candidates up to the cap, newest last', () => {
    let list = [imported(1)];
    for (let n = 0; n <= MAX_REJECTED_CANDIDATES; n++)
      list = rejectFiatPaymentCandidate(list, id(1), `btc:${String(n).padStart(64, '0')}`);
    const rejected = list[0].rejectedCandidates!;
    expect(rejected).toHaveLength(MAX_REJECTED_CANDIDATES);
    expect(rejected[0]).toBe(`btc:${'1'.padStart(64, '0')}`);
    list = rejectFiatPaymentCandidate(list, id(1), rejected[0]);
    expect(list[0].rejectedCandidates!.at(-1)).toBe(rejected[0]);
    expect(list[0].rejectedCandidates).toHaveLength(MAX_REJECTED_CANDIDATES);
    expect(clearRejectedCandidates(list, id(1))[0]).toEqual(imported(1));
  });

  it('reads no payments from a workspace without them', () => {
    expect(fiatPaymentsOf({})).toEqual([]);
    expect(fiatPaymentsOf({ trades: { entries: [] } })).toEqual([]);
  });
});
