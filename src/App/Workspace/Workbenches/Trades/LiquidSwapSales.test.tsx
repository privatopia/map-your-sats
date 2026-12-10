// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  liquidPegSwapWorkspace,
  SWAP_SENT_SATS,
  SWAP_TXID,
} from '../../../../../tests/fixtures/liquidPegSwapWorkspace';
import {
  liquidSwapSuggestions,
  liquidSwaps,
} from '../../../../Core/Workspace/Trades/liquidSwapTrades';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { LiquidSwapSales, swapSaleReceipts } from './LiquidSwapSales';

afterEach(cleanup);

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
    expect(swapSaleReceipts(liquidSwaps(sold), 'en').get(trade.id)).toBe('5,400.00 EURx');
  });

  it('renders nothing without Liquid swaps', () => {
    const workspace = liquidPegSwapWorkspace();
    const { container } = render(
      <LiquidSwapSales
        swaps={{ sales: [], reverse: [] }}
        workspace={workspace}
        active
        onChange={() => {}}
        onNotice={() => {}}
      />,
    );
    expect(container.textContent).toBe('');
  });
});
