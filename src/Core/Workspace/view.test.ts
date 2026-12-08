import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import {
  viewSchema,
  parseGraphNodeIds,
  parseHiddenNodeIds,
  type GraphFilters,
  type GraphPanelsState,
  type TradesViewState,
} from './view';

describe('saved presentation contract', () => {
  it('round-trips independent Wallet tab positions while excluding transient selection and navigation', () => {
    const base = { showAddresses: false };
    const wallet = {
      one: {
        activeTab: 'addresses',
        tabs: {
          transactions: { query: 'income', selectedKey: 'tx:one', scrollTop: 240, limit: 80 },
          utxos: { tagFilter: 'reserved', selectedKey: 'out:two' },
          addresses: { addressScope: 'sources', addressBranch: 'all', selectedKey: 'addr:three' },
          counterparties: { query: 'contact', selectedKey: 'party:four' },
          review: { status: 'later', scopeFilter: 'addresses', typeIds: ['address-description'] },
        },
      },
    };
    expect(viewSchema.parse({ ...base, wallet }).wallet).toEqual(wallet);
    const transient = viewSchema.parse({
      ...base,
      wallet: {
        one: {
          ...wallet.one,
          selection: ['tx:one'],
          returnTo: { selectedKey: 'tx:two' },
          tabs: {
            transactions: {
              ...wallet.one.tabs.transactions,
              selection: ['tx:one'],
              detailTrail: ['tx:two'],
            },
          },
        },
      },
    });
    expect(transient.wallet!.one).toEqual({
      activeTab: 'addresses',
      tabs: { transactions: wallet.one.tabs.transactions },
    });
    expect(
      viewSchema.safeParse({
        ...base,
        wallet: { one: { tabs: { addresses: { addressScope: 'invalid' } } } },
      }).success,
    ).toBe(false);
  });
  it('stores wallet and Review branch selections independently and accepts older documents', () => {
    const base = { showAddresses: false };
    const wallet = {
      first: {
        browsing: { tab: 'addresses', addressBranch: 'change' },
        review: { typeIds: ['address-description'], addressBranch: 'receive' },
      },
    };
    expect(viewSchema.parse({ ...base, wallet }).wallet).toEqual(wallet);
    expect(
      viewSchema.parse({ ...base, wallet: { first: { browsing: { tab: 'addresses' } } } }).wallet!
        .first.browsing!.addressBranch,
    ).toBeUndefined();
    expect(
      viewSchema.safeParse({
        ...base,
        wallet: { first: { browsing: { addressBranch: 'invalid' } } },
      }).success,
    ).toBe(false);
  });
  it('keeps ordinary browsing separate from a resumable review position for each wallet', () => {
    const base = { showAddresses: false };
    const wallet = {
      first: {
        activeTab: 'review',
        browsing: {
          tab: 'transactions',
          query: 'savings',
          selectedKey: 'tx:first',
          scrollTop: 480,
        },
        review: { status: 'open', query: '', selectedKey: 'tx:later', scrollTop: 60 },
      },
      second: { browsing: { tab: 'utxos', query: 'reserved' } },
    };
    expect(viewSchema.parse({ ...base, wallet }).wallet).toEqual(wallet);
    expect(viewSchema.parse(base).wallet).toBeUndefined();
    expect(
      viewSchema.safeParse({ ...base, wallet: { first: { browsing: { tab: 'invalid' } } } })
        .success,
    ).toBe(false);
  });
  it('keeps automatic refresh optional for existing documents and validates persisted choices', () => {
    const base = { showAddresses: false };
    expect(viewSchema.parse(base).automaticWalletRefresh).toBeUndefined();
    expect(
      viewSchema.parse({ ...base, automaticWalletRefresh: false }).automaticWalletRefresh,
    ).toBe(false);
    expect(viewSchema.safeParse({ ...base, automaticWalletRefresh: 'false' }).success).toBe(false);
  });
  it('keeps collapsed Buys & sells sections optional and validated', () => {
    const base = { showAddresses: false };
    expect(viewSchema.parse(base).trades).toBeUndefined();
    expect(viewSchema.parse({ ...base, trades: { collapsed: ['tax', 'tax'] } }).trades).toEqual({
      collapsed: ['tax'],
    });
    expect(viewSchema.safeParse({ ...base, trades: { collapsed: ['ledger'] } }).success).toBe(
      false,
    );
    expectTypeOf<
      NonNullable<z.output<typeof viewSchema>['trades']>
    >().toEqualTypeOf<TradesViewState>();
  });
  it('keeps saved filter and panel types aligned with their schemas', () => {
    expectTypeOf<
      NonNullable<z.output<typeof viewSchema>['filters']>
    >().toEqualTypeOf<GraphFilters>();
    expectTypeOf<
      NonNullable<z.output<typeof viewSchema>['panels']>
    >().toEqualTypeOf<GraphPanelsState>();
    const parsed = viewSchema.parse({
      showAddresses: false,
      filters: { excludeIds: ['tx:transient'], walletIds: ['wallet', 'wallet'] },
    });
    expect(parsed.filters).toEqual({ walletIds: ['wallet'] });
  });

  it('canonicalizes document references without changing the supplied array', () => {
    const txid = 'a'.repeat(64);
    const supplied = [`tx:${txid}`, `tx:${txid}`];
    expect(parseGraphNodeIds(supplied, 'mainnet')).toEqual([`tx:${txid}`]);
    expect(parseHiddenNodeIds(supplied, 'mainnet')).toEqual([`tx:${txid}`]);
    expect(supplied).toHaveLength(2);
    expect(() => parseHiddenNodeIds(['addr:not-an-address'], 'mainnet')).toThrow();
  });

  it('opens older documents that still carry the former 3D graph settings and drops them', () => {
    const legacy = {
      dimensions: 3,
      sizeBy: 'value',
      glow: true,
      showAddresses: true,
      showLabels: false,
      lockToSelection: true,
      highlightMode: 'wallets',
      smallAmountThreshold: 546,
      graphSnapshot: { version: 1, dimensions: 3, camera: {}, nodes: [] },
    };
    expect(viewSchema.parse(legacy)).toEqual({ showAddresses: true });
  });
});

it('validates the saved refresh interval without requiring it in older workspaces', () => {
  const base = { showAddresses: false };
  expect(viewSchema.parse(base).walletRefreshIntervalSeconds).toBeUndefined();
  expect(
    viewSchema.parse({ ...base, walletRefreshIntervalSeconds: 120 }).walletRefreshIntervalSeconds,
  ).toBe(120);
  for (const interval of [0, 9, 10.5, 86401, '60'])
    expect(viewSchema.safeParse({ ...base, walletRefreshIntervalSeconds: interval }).success).toBe(
      false,
    );
});
