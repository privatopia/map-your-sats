import { expect, it } from 'vitest';
import { assertWorkspaceBudget } from './budgets';
import { MAX_LIQUID_WALLETS, MAX_WALLET_HISTORY_ENTRIES } from './Wallets/wallets';
import { MAX_LIQUID_RECORDS, MAX_LIQUID_TRANSACTIONS } from './chainData';
import { MAX_LIGHTNING_ENTRIES } from './Lightning/lightningRecords';

it('rejects aggregate wallet address history before schema parsing', () => {
  expect(() =>
    assertWorkspaceBudget({
      chainData: {},
      wallets: {
        definitions: [
          {
            addresses: [{ history: Array.from({ length: MAX_WALLET_HISTORY_ENTRIES + 1 }) }],
          },
        ],
      },
    }),
  ).toThrow(`at most ${MAX_WALLET_HISTORY_ENTRIES.toLocaleString('en-US')} wallet address history`);
});

it('does not enumerate a malformed chain-data scalar before schema validation rejects it', () => {
  expect(() => assertWorkspaceBudget({ chainData: 'not a chain-data record' })).not.toThrow();
});

it('rejects oversized Liquid and Lightning data before schema parsing', () => {
  const transactions = Object.fromEntries(
    Array.from({ length: MAX_LIQUID_TRANSACTIONS + 1 }, (_, index) => [String(index), {}]),
  );
  expect(() => assertWorkspaceBudget({ chainData: { liquid: { transactions } } })).toThrow(
    'Liquid transaction limit',
  );
  const outputs = Array.from({ length: MAX_LIQUID_RECORDS }, () => ({}));
  expect(() =>
    assertWorkspaceBudget({ chainData: { liquid: { transactions: { a: { vout: outputs } } } } }),
  ).toThrow('Liquid transaction/input/output record limit');
  expect(() =>
    assertWorkspaceBudget({
      chainData: {},
      wallets: {
        definitions: [],
        liquid: Array.from({ length: MAX_LIQUID_WALLETS + 1 }, () => ({})),
      },
    }),
  ).toThrow('Liquid wallets');
  expect(() =>
    assertWorkspaceBudget({
      chainData: {},
      lightning: { ledgers: [{ entries: Array.from({ length: MAX_LIGHTNING_ENTRIES + 1 }) }] },
    }),
  ).toThrow('Lightning entries');
  expect(() =>
    assertWorkspaceBudget({ chainData: { liquid: { transactions: { a: { vout: [{}] } } } } }),
  ).not.toThrow();
});
