import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import type { LightningEntry } from '../Lightning/lightningRecords';
import type { Workspace } from '../workspace';
import type { PriceAt } from './ledger';
import {
  defaultOwnLightningTransfers,
  lightningPaymentSuggestions,
  lightningPaymentsOutsideFifo,
} from './lightningPaymentTrades';

const id = (n: number) => `73000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const hash = (char: string) => char.repeat(64);
const PHOENIX = id(1);
const STRIKE = id(2);
const OTHER = id(3);
const ACCOUNT = id(4);
const DEPOSIT = id(5);
/** A flat market price: 100,000 EUR per BTC, so 1,000 sats are EUR 1. */
const priceAt: PriceAt = () => 100_000;

const payment = (entryId: string, sats: number, time: string, paymentHash?: string) =>
  ({
    id: entryId,
    time,
    msat: -sats * 1000,
    feeMsat: 0,
    kind: 'payment',
    ...(paymentHash && { paymentHash }),
  }) satisfies LightningEntry;

/** A Phoenix ledger paying a Strike Lightning deposit that carries the same payment hash. */
function workspace(): Workspace {
  const base = createWorkspace('Own Lightning transfers', 'mainnet');
  return {
    ...base,
    counterparties: {
      definitions: [
        { id: PHOENIX, rampKind: 'own-account', boxKind: 'lightning' },
        { id: STRIKE, rampKind: 'exchange' },
        { id: OTHER, rampKind: 'own-account', boxKind: 'lightning' },
      ],
      links: [],
    },
    trades: {
      venueAccounts: [{ id: ACCOUNT, counterpartyId: STRIKE }],
      entries: [
        {
          id: DEPOSIT,
          kind: 'deposit',
          sats: 400_000,
          occurredAt: '2025-04-01T10:00:20.000Z',
          accountId: ACCOUNT,
          paymentHash: hash('e'),
        },
      ],
    },
    lightning: {
      ledgers: [
        {
          counterpartyId: PHOENIX,
          entries: [
            payment('to-strike', 400_000, '2025-04-01T10:00:00.000Z', hash('e')),
            payment('to-other', 300_000, '2025-04-02T10:00:00.000Z'),
          ],
        },
      ],
      settings: { ignoreBelowEur: 0 },
    },
  };
}

describe('Lightning payments between own accounts for tax (TAX-09)', () => {
  it('takes a payment hash that arrives in an own exchange deposit as an own transfer', () => {
    const own = defaultOwnLightningTransfers(workspace());
    expect(own({ counterpartyId: PHOENIX, entryId: 'to-strike' })).toBe(true);
    const years = lightningPaymentsOutsideFifo(workspace(), priceAt);
    expect(years.get(2025)).toMatchObject({ count: 1, sats: 300_000, unanswered: 1 });
  });

  it('suggests no sale for it even when explained as sent to someone else', () => {
    const answered = workspace();
    answered.lightning!.explanations = [
      { counterpartyId: PHOENIX, entryId: 'to-strike', sentToSomeoneElse: true },
    ];
    expect(lightningPaymentSuggestions(answered).sales).toEqual([]);
  });

  it('counts a payment again once the receiving side of its confirmed transfer is gone', () => {
    const stored = workspace();
    stored.lightning!.transfers = [
      {
        id: id(10),
        from: { counterpartyId: PHOENIX, entryId: 'to-other' },
        to: { counterpartyId: OTHER, entryId: 'gone' },
        basis: 'manual',
        status: 'confirmed',
      },
    ];
    expect(
      defaultOwnLightningTransfers(stored)({ counterpartyId: PHOENIX, entryId: 'to-other' }),
    ).toBe(false);
    expect(lightningPaymentsOutsideFifo(stored, priceAt).get(2025)).toMatchObject({
      count: 1,
      unanswered: 1,
    });
    // With the receipt back the transfer is in force and the payment is no longer left out.
    stored.lightning!.ledgers.push({
      counterpartyId: OTHER,
      entries: [
        {
          id: 'gone',
          time: '2025-04-02T10:00:05.000Z',
          msat: 300_000_000,
          feeMsat: 0,
          kind: 'receipt',
        },
      ],
    });
    expect(lightningPaymentsOutsideFifo(stored, priceAt).size).toBe(0);
  });
});
