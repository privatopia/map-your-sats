import { describe, expect, it } from 'vitest';
import {
  liquidPegSwapWorkspace,
  PEG_IN_TXID,
  PEG_SWAP_LIQUID_WALLET_ID,
  SWAP_TXID,
} from '../../../../tests/fixtures/liquidPegSwapWorkspace';
import { validateWorkspace } from '../workspace';
import { LIQUID_SWAP_SOURCE, confirmLiquidSwapSale } from '../Trades/liquidSwapTrades';
import { removeLiquidWallet } from './liquidWalletRemoval';
import type { LiquidWallet } from './wallets';

const SALE_ID = '72000000-0000-4000-8000-000000000010';

describe('removing a Liquid wallet', () => {
  it('drops its Liquid data and unlinks a confirmed swap sale, keeping the sale itself', () => {
    const sold = confirmLiquidSwapSale(liquidPegSwapWorkspace(), SWAP_TXID, SALE_ID);
    const removed = removeLiquidWallet(sold, PEG_SWAP_LIQUID_WALLET_ID);
    expect(removed.wallets.liquid).toBeUndefined();
    expect(removed.chainData.liquid).toBeUndefined();
    // The Bitcoin side is untouched.
    expect(removed.wallets.definitions).toBe(sold.wallets.definitions);
    expect(removed.chainData.transactions).toBe(sold.chainData.transactions);
    const [sale] = removed.trades!.entries;
    expect(sale).toMatchObject({ id: SALE_ID, kind: 'sell' });
    expect(sale.liquidTxid).toBeUndefined();
    expect(sale.source).not.toBe(LIQUID_SWAP_SOURCE);
    expect(sale.occurredAt).toBeDefined();
    // The document stays valid; the synthetic Bitcoin wallet has no key, so it is left out here.
    expect(() =>
      validateWorkspace({ ...removed, wallets: { ...removed.wallets, definitions: [] } }, false),
    ).not.toThrow();
  });

  it('keeps transactions and histories another Liquid wallet still lists', () => {
    const workspace = liquidPegSwapWorkspace();
    const [wallet] = workspace.wallets.liquid!;
    // A second wallet watching the swap's change script only.
    const other: LiquidWallet = {
      ...wallet,
      id: '72000000-0000-4000-8000-000000000009',
      name: 'Other',
      addresses: [wallet.addresses[2]],
    };
    const both = { ...workspace, wallets: { ...workspace.wallets, liquid: [wallet, other] } };
    const removed = removeLiquidWallet(both, wallet.id);
    expect(removed.wallets.liquid).toEqual([other]);
    expect(Object.keys(removed.chainData.liquid!.transactions)).toEqual([SWAP_TXID]);
    expect(Object.keys(removed.chainData.liquid!.histories!)).toEqual([
      wallet.addresses[2].scripthash,
    ]);
    expect(removed.chainData.liquid!.transactions[PEG_IN_TXID]).toBeUndefined();
  });

  it('leaves a workspace without that wallet unchanged', () => {
    const workspace = liquidPegSwapWorkspace();
    expect(removeLiquidWallet(workspace, '72000000-0000-4000-8000-0000000000ff')).toBe(workspace);
  });
});
