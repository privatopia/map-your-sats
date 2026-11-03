// @vitest-environment jsdom
import { createElement, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  buildTestWorkspace,
  type TestWorkspaceStory,
} from '../../../../../tests/fixtures/test-workspace';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { transactionFiat } from '../../../../Core/Workspace/Trades/transactionTrade';
import { TradesWorkbenchView } from './TradesWorkbench';
import { TradeImportAction } from './TradeImportAction';
import { tradeNames } from '../../../../Core/Workspace/Trades/tradeExports';

let story: TestWorkspaceStory;
beforeAll(() => {
  story = buildTestWorkspace();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Renders the view over live state, so every edit lands in the next render. Edits that are
 * undo steps are counted apart from price updates, which are not. */
function mount(initial: Workspace) {
  const state = { current: initial, undoSteps: 0, notices: [] as string[] };
  function Host() {
    const [workspace, setWorkspace] = useState(initial);
    const apply = (update: (workspace: Workspace) => Workspace, undo: boolean) =>
      setWorkspace((current) => {
        const next = update(current);
        if (undo && next !== current && next !== state.current) state.undoSteps++;
        state.current = next;
        return next;
      });
    return createElement(TradesWorkbenchView, {
      workspace,
      shown: true,
      active: true,
      onChange: (update) => apply(update, true),
      onPrices: (update) => apply(update, false),
      onNotice: (message) => state.notices.push(message),
      onOpenRecord: () => {},
      onOpenBlackBoxes: () => state.notices.push('open black boxes'),
      importSlot: createElement(TradeImportAction, {
        workspace,
        active: true,
        onChange: (update) => apply(update, true),
        onNotice: (message) => state.notices.push(message),
      }),
    });
  }
  render(createElement(Host));
  return state;
}

describe('Buys & sells workbench', () => {
  it('shows each venue account with its kind and links to all black boxes', () => {
    const state = mount(story.workspace);
    const accounts = screen.getByRole('region', { name: 'Venue accounts' });
    expect(within(accounts).getByRole('button', { name: /Kraken account/ })).toBeTruthy();
    fireEvent.click(within(accounts).getByRole('button', { name: 'All black boxes' }));
    expect(state.notices).toEqual(['open black boxes']);
  });

  it('opens the next trade that needs information in its editor and saves its BTC amount', () => {
    const state = mount(story.workspace);
    fireEvent.click(screen.getByRole('button', { name: /Next missing/ }));
    const editor = screen.getByRole('region', { name: /Buy on 2026-09-20/ });
    const amount = within(editor).getByRole('textbox', { name: 'BTC' });
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: '0,0045' } });
    fireEvent.blur(amount);
    const trade = state.current.trades!.entries.find(
      (entry) => entry.id === story.scenarios.trades.unlinked,
    );
    expect(trade?.sats).toBe(450_000);
    // Only the link is missing now.
    expect(within(editor).getByText(/Link a transaction or venue account$/)).toBeTruthy();
  });

  it('edits a purchase recorded on a transaction through the same trade', () => {
    const state = mount(story.workspace);
    const txid = story.scenarios.trades.cashBuy;
    const row = screen.getAllByRole('row').find((entry) => within(entry).queryByText('€4,000.00'))!;
    fireEvent.click(within(row).getByRole('button', { name: /Edit buy/ }));
    const editor = screen.getByRole('region', { name: /Buy on/ });
    const premium = within(editor).getByRole('textbox', { name: 'Premium %' });
    fireEvent.focus(premium);
    fireEvent.change(premium, { target: { value: '5' } });
    fireEvent.blur(premium);
    expect(transactionFiat(state.current, txid)?.premiumPercent).toBe(5);
  });

  it('adds a cash meetup from a template and filters the ledger to it', () => {
    const state = mount(story.workspace);
    const before = state.current.trades!.entries.length;
    fireEvent.click(screen.getByRole('button', { name: 'Add trade' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cash meetup buy' }));
    const added = state.current.trades!.entries.at(-1)!;
    expect(state.current.trades!.entries).toHaveLength(before + 1);
    expect(added).toMatchObject({
      kind: 'buy',
      method: 'cash',
      paymentAccountId: story.scenarios.trades.paymentAccounts.cash,
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Needs information' }));
    const rows = within(screen.getAllByRole('table')[0]).getAllByRole('button', { name: /Edit/ });
    expect(rows).toHaveLength(2);
  });

  it('imports reviewed CSV rows into a venue account as one undo step', async () => {
    const state = mount(story.workspace);
    const before = state.current.trades!.entries.length;
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
    const kraken = [
      '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"',
      '"TX1","O1","XXBTZEUR","2026-10-01 10:00:00","buy","limit","90000","900.00","1.44","0.01","0","",""',
      '"TX2","O2","XXBTZEUR","2026-10-02 10:00:00","buy","limit","90000","450.00","0.72","0.005","0","",""',
    ].join('\n');
    fireEvent.change(screen.getByTestId('trade-import-file'), {
      target: { files: [new File([kraken], 'kraken.csv', { type: 'text/csv' })] },
    });
    await screen.findByLabelText('Format');
    fireEvent.change(screen.getByLabelText('Add to'), {
      target: { value: story.scenarios.trades.krakenAccountId },
    });
    const steps = state.undoSteps;
    fireEvent.click(screen.getByRole('button', { name: /^Import 2$/ }));
    await waitFor(() => expect(state.current.trades!.entries).toHaveLength(before + 2));
    expect(state.undoSteps).toBe(steps + 1);
    expect(state.current.trades!.entries.slice(-2)).toEqual([
      expect.objectContaining({
        externalRef: 'TX1',
        accountId: story.scenarios.trades.krakenAccountId,
      }),
      expect.objectContaining({ externalRef: 'TX2', sats: 500_000 }),
    ]);
    // The same file again: both rows are flagged as already in the ledger.
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
    fireEvent.change(screen.getByTestId('trade-import-file'), {
      target: { files: [new File([kraken], 'kraken.csv', { type: 'text/csv' })] },
    });
    await screen.findByLabelText('Format');
    const boxes = within(
      within(screen.getByRole('dialog', { name: 'Import CSV' })).getByRole('table'),
    ).getAllByRole('checkbox');
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([false, false]);
  });

  it('links mapped names to new counterparties and payment accounts in the same undo step and reuses the template', async () => {
    const state = mount(story.workspace);
    const before = state.current.trades!.entries.length;
    const parties = state.current.counterparties?.definitions.length ?? 0;
    const csv = [
      'Datum;Art;BTC;Betrag;Verkäufer;Bezahlt mit',
      '01.10.2026 18:00;Kauf;0,001;95,00;Erika Muster;Bargeld Umschlag',
      '08.10.2026 18:00;Kauf;0,002;190,00;Erika Muster;Bargeld Umschlag',
    ].join('\n');
    const upload = () =>
      fireEvent.change(screen.getByTestId('trade-import-file'), {
        target: { files: [new File([csv], 'meetups.csv', { type: 'text/csv' })] },
      });
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
    upload();
    const dialog = await screen.findByRole('dialog', { name: 'Import CSV' });
    await within(dialog).findByLabelText('Format');
    // Unknown names are suggested as new entities; give the counterparty its ramp kind.
    const ramp = within(dialog).getByRole('combobox', { name: 'Ramp kind' });
    fireEvent.change(ramp, { target: { value: 'p2p-cash' } });
    fireEvent.change(within(dialog).getByLabelText('Add to'), {
      target: { value: story.scenarios.trades.krakenAccountId },
    });
    const steps = state.undoSteps;
    fireEvent.click(within(dialog).getByRole('button', { name: /^Import 2$/ }));
    await waitFor(() => expect(state.current.trades!.entries).toHaveLength(before + 2));
    expect(state.undoSteps).toBe(steps + 1);
    const names = tradeNames(state.current);
    const added = state.current.trades!.entries.slice(-2);
    expect(added.map((trade) => names.counterparty(trade.counterpartyId))).toEqual([
      'Erika Muster',
      'Erika Muster',
    ]);
    expect(added.map((trade) => names.paymentAccount(trade.paymentAccountId))).toEqual([
      'Bargeld Umschlag',
      'Bargeld Umschlag',
    ]);
    expect(state.current.counterparties!.definitions).toHaveLength(parties + 1);
    expect(state.current.counterparties!.definitions.at(-1)?.rampKind).toBe('p2p-cash');
    expect(state.current.trades!.paymentAccounts!.at(-1)?.type).toBe('cash');
    expect(state.current.trades!.importTemplates).toEqual([
      expect.objectContaining({ name: 'meetups' }),
    ]);

    // The next file with the same columns uses the template and the entities it created.
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
    upload();
    const again = await screen.findByRole('dialog', { name: 'Import CSV' });
    expect((await within(again).findByRole('status')).textContent).toContain('meetups');
    expect((within(again).getByLabelText('Add to') as HTMLSelectElement).value).toBe(
      story.scenarios.trades.krakenAccountId,
    );
    // Both rows are already imported now.
    const boxes = within(within(again).getAllByRole('table').at(-1)!).getAllByRole('checkbox');
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([false, false]);
  });

  it('refreshes prices through the backend and explains when they are not set up', async () => {
    const fetch = vi.fn(async (_url: string) =>
      Response.json({ code: 'prices_not_configured' }, { status: 404 }),
    );
    vi.stubGlobal('fetch', fetch);
    const state = mount(story.workspace);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));
    const hint = await screen.findByRole('link', { name: /How to set them up/ });
    expect(hint.getAttribute('href')).toContain('deployment.md#optional-historical-prices');
    const start = Date.UTC(2024, 10, 1) / 1000;
    const prices = Array.from({ length: 800 }, (_, day) => ({
      time: start + day * 86_400,
      EUR: 80_000 + day * 10,
    }));
    fetch.mockImplementation(async (_url: string) => Response.json({ prices }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));
    await waitFor(() => expect(state.current.view.prices?.series).toHaveLength(1));
    expect(state.current.view.prices?.series[0]).toMatchObject({
      currency: 'EUR',
      source: 'mempool',
    });
    expect(String(fetch.mock.calls.at(-1)?.[0])).toContain(
      '/api/prices?network=testnet4&currency=EUR',
    );
    // Stored prices are not an undo step, and they reach the ledger: derived premiums appear.
    expect(state.undoSteps).toBe(0);
    expect(await screen.findByText(/Market prices from your mempool, daily/)).toBeTruthy();
    expect(screen.getAllByTitle('Derived from the market price').length).toBeGreaterThan(0);
  });
});
