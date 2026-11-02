// @vitest-environment jsdom
import { createElement, useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  buildTestWorkspace,
  type TestWorkspaceStory,
} from '../../../../../tests/fixtures/test-workspace';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { transactionFiat } from '../../../../Core/Workspace/Trades/transactionTrade';
import { TradesWorkbenchView } from './TradesWorkbench';

let story: TestWorkspaceStory;
beforeAll(() => {
  story = buildTestWorkspace();
});
afterEach(cleanup);

/** Renders the view over live state, so every edit lands in the next render. */
function mount(initial: Workspace) {
  const state: { current: Workspace } = { current: initial };
  function Host() {
    const [workspace, setWorkspace] = useState(initial);
    return createElement(TradesWorkbenchView, {
      workspace,
      shown: true,
      active: true,
      onChange: (update) =>
        setWorkspace((current) => {
          state.current = update(current);
          return state.current;
        }),
      onNotice: () => {},
      onOpenRecord: () => {},
    });
  }
  render(createElement(Host));
  return state;
}

describe('Buys & sells workbench', () => {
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
});
