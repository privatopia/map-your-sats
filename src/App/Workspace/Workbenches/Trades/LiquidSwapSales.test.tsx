// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  liquidPegSwapWorkspace,
  PEG_SWAP_LIQUID_WALLET_ID,
  SWAP_SENT_SATS,
  SWAP_TXID,
} from '../../../../../tests/fixtures/liquidPegSwapWorkspace';
import { LBTC_ASSET_ID } from '../../../../Core/Liquid/assets';
import {
  confirmLiquidSwapSale,
  liquidSwapSuggestions,
  liquidSwaps,
  unlinkRemovedLiquidTrades,
} from '../../../../Core/Workspace/Trades/liquidSwapTrades';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { LiquidSwapSales, swapTradeReceipts } from './LiquidSwapSales';

afterEach(cleanup);

const SALE_ID = '73000000-0000-4000-8000-000000000001';
const REVERSE_TXID = '6'.repeat(64);
const REVERSE_LBTC = 6_000_000;

/** Adds a swap that pays the EURx back to a market maker for L-BTC. The maker's input comes from
 * a transaction the wallet never loads; the wallet's scan is complete, so it counts as foreign. */
function withReverseSwap(workspace: Workspace): Workspace {
  const liquid = workspace.chainData.liquid!;
  const swap = liquid.transactions[SWAP_TXID];
  const eurx = swap.vout[0];
  const own = eurx.scriptPubKey!;
  liquid.transactions[REVERSE_TXID] = {
    txid: REVERSE_TXID,
    vin: [
      { txid: SWAP_TXID, vout: 0 },
      { txid: '7'.repeat(64), vout: 1 },
    ],
    vout: [
      {
        n: 0,
        kind: 'unblinded',
        scriptPubKey: own,
        asset: LBTC_ASSET_ID.liquid,
        amount: REVERSE_LBTC,
      },
      { n: 1, kind: 'blinded', scriptPubKey: '0014' + 'ee'.repeat(20) },
      { n: 2, kind: 'fee', asset: LBTC_ASSET_ID.liquid, amount: 30 },
    ],
    status: { kind: 'confirmed', blockHeight: 3_000_160, blocktime: 1_736_917_200 },
  };
  const scripthash = workspace.wallets.liquid![0].addresses.find(
    (address) => address.scriptPubKey === own,
  )!.scripthash;
  liquid.histories![scripthash].history.push({ tx_hash: REVERSE_TXID, height: 3_000_160 });
  return workspace;
}

describe('Liquid swap sales in Buys & sells', () => {
  it('records a suggested swap as a sale only when confirmed', () => {
    const workspace = liquidPegSwapWorkspace();
    const updates: ((workspace: Workspace) => Workspace)[] = [];
    render(
      <LiquidSwapSales
        swaps={liquidSwapSuggestions(workspace)}
        workspace={workspace}
        active
        priceAt={() => 90_000}
        onChange={(update) => updates.push(update)}
        onNotice={() => {}}
      />,
    );
    expect(screen.getByText(/5,400\.00 EURx/)).toBeTruthy();
    expect(workspace.trades?.entries ?? []).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /^Record the swap of/ }));
    expect(updates).toHaveLength(1);
    const sold = updates[0](workspace);
    expect(sold.trades!.entries).toEqual([
      expect.objectContaining({ kind: 'sell', sats: SWAP_SENT_SATS, liquidTxid: SWAP_TXID }),
    ]);
    expect(liquidSwapSuggestions(sold).sales).toEqual([]);
    // The EUR question for the new sale can name what the swap received.
    const [trade] = sold.trades!.entries;
    expect(swapTradeReceipts(liquidSwaps(sold), 'en').get(trade.id)).toBe('5,400.00 EURx');
  });

  it('records a swap back into L-BTC as a purchase only when confirmed', () => {
    const workspace = withReverseSwap(liquidPegSwapWorkspace());
    expect(liquidSwapSuggestions(workspace).purchases.map((record) => record.txid)).toEqual([
      REVERSE_TXID,
    ]);
    const updates: ((workspace: Workspace) => Workspace)[] = [];
    render(
      <LiquidSwapSales
        swaps={liquidSwapSuggestions(workspace)}
        workspace={workspace}
        active
        priceAt={() => 90_000}
        onChange={(update) => updates.push(update)}
        onNotice={() => {}}
      />,
    );
    expect(screen.getByText(/paid 5,400\.00 EURx/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Record the swap of .* as a purchase$/ }));
    expect(updates).toHaveLength(1);
    const bought = updates[0](workspace);
    expect(bought.trades!.entries).toEqual([
      expect.objectContaining({ kind: 'buy', sats: REVERSE_LBTC, liquidTxid: REVERSE_TXID }),
    ]);
    expect(liquidSwapSuggestions(bought).purchases).toEqual([]);
    const [trade] = bought.trades!.entries;
    expect(swapTradeReceipts(liquidSwaps(bought), 'en').get(trade.id)).toBe('5,400.00 EURx');
  });

  it('links a recorded swap that came back to its earlier trade', () => {
    const recorded = confirmLiquidSwapSale(liquidPegSwapWorkspace(), SWAP_TXID, SALE_ID);
    // The swap left the workspace and a later scan found it again.
    const workspace = unlinkRemovedLiquidTrades(recorded, (txid) => txid === SWAP_TXID);
    const swaps = liquidSwapSuggestions(workspace);
    expect(swaps.sales).toEqual([]);
    expect(swaps.relinks.map((record) => record.txid)).toEqual([SWAP_TXID]);
    const updates: ((workspace: Workspace) => Workspace)[] = [];
    render(
      <LiquidSwapSales
        swaps={swaps}
        workspace={workspace}
        active
        onChange={(update) => updates.push(update)}
        onNotice={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: /as a sale$/ })).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: /^Link the swap of .* to its trade again$/ }),
    );
    const linked = updates[0](workspace);
    expect(linked.trades!.entries).toEqual([
      expect.objectContaining({ id: SALE_ID, kind: 'sell', liquidTxid: SWAP_TXID }),
    ]);
    expect(liquidSwapSuggestions(linked).relinks).toEqual([]);
  });

  it('names Liquid wallets whose swaps wait for a complete scan', () => {
    const workspace = liquidPegSwapWorkspace();
    workspace.wallets.liquid![0].scanComplete = false;
    const swaps = liquidSwapSuggestions(workspace);
    expect(swaps.incompleteWalletIds).toEqual([PEG_SWAP_LIQUID_WALLET_ID]);
    render(
      <LiquidSwapSales
        swaps={swaps}
        workspace={workspace}
        active
        onChange={() => {}}
        onNotice={() => {}}
      />,
    );
    expect(
      screen.getByText('Swaps of Liquid savings are suggested once their scan is complete.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders nothing without Liquid swaps', () => {
    const workspace = liquidPegSwapWorkspace();
    const { container } = render(
      <LiquidSwapSales
        swaps={{ sales: [], purchases: [], relinks: [], incompleteWalletIds: [] }}
        workspace={workspace}
        active
        onChange={() => {}}
        onNotice={() => {}}
      />,
    );
    expect(container.textContent).toBe('');
  });
});
