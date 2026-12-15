// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { saveCounterparty } from '../../../../Core/Workspace/Counterparties/counterparties';
import { importLightningEntries } from '../../../../Core/Workspace/Lightning/ledger';
import { buildTradeLedger } from '../../../../Core/Workspace/Trades/ledger';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { TradesWorkbenchView } from './TradesWorkbench';

afterEach(cleanup);

const PHOENIX = '20000000-0000-4000-8000-000000000009';
const ZEUS = '20000000-0000-4000-8000-00000000000a';
const OWN_HASH = 'aa'.repeat(32);

/** Two Lightning wallets: Phoenix pays two others and sends one payment to Zeus. */
function fixture(): Workspace {
  let workspace = createWorkspace('Hint', 'mainnet');
  workspace = saveCounterparty(workspace, { id: PHOENIX, name: 'Phoenix' });
  workspace = saveCounterparty(workspace, { id: ZEUS, name: 'Zeus' });
  workspace.counterparties!.definitions = [
    { id: PHOENIX, rampKind: 'own-account' },
    { id: ZEUS, rampKind: 'own-account' },
  ];
  workspace = importLightningEntries(workspace, PHOENIX, [
    { id: 'p1', time: '2026-03-01T10:00:00Z', msat: -100_000_000, feeMsat: 1000, kind: 'payment' },
    { id: 'p2', time: '2026-03-05T10:00:00Z', msat: -50_000_000, feeMsat: 0, kind: 'payment' },
    {
      id: 'p3',
      time: '2026-03-06T10:00:00Z',
      msat: -70_000_000,
      feeMsat: 0,
      kind: 'payment',
      paymentHash: OWN_HASH,
    },
  ]).workspace;
  return importLightningEntries(workspace, ZEUS, [
    {
      id: 'z1',
      time: '2026-03-06T10:00:01Z',
      msat: 70_000_000,
      feeMsat: 0,
      kind: 'receipt',
      paymentHash: OWN_HASH,
    },
  ]).workspace;
}

describe('Lightning payments beside Buys & sells', () => {
  it('names payments to others without turning them into sales', () => {
    const workspace = fixture();
    const onOpenBlackBoxes = vi.fn();
    render(
      createElement(TradesWorkbenchView, {
        workspace,
        shown: true,
        active: true,
        onChange: () => {},
        onPrices: () => {},
        onView: () => {},
        onNotice: () => {},
        onOpenRecord: () => {},
        onOpenBlackBoxes,
      }),
    );
    const hint = screen.getByRole('note');
    // The payment to Zeus is a transfer between own accounts and stays out.
    expect(hint.textContent).toMatch(/^2 Lightning payments to others, 2026-03-01 to 2026-03-05/);
    expect(hint.textContent).toMatch(/0\.00\s150\s001/);
    fireEvent.click(within(hint).getByRole('button', { name: 'Open in Black boxes' }));
    expect(onOpenBlackBoxes).toHaveBeenCalled();
    // A sale added by hand never reaches the tax report, so the hint leads to the CSV import.
    expect(hint.textContent).not.toMatch(/Add a sale/);
    expect(hint.textContent).toMatch(/only sales imported from a CSV file count/);
    expect(screen.queryByRole('dialog', { name: 'Import CSV' })).toBeNull();
    fireEvent.click(within(hint).getByRole('button', { name: 'Import sales from CSV' }));
    expect(screen.getByRole('dialog', { name: 'Import CSV' })).toBeTruthy();
    // Only recorded buys and sells enter the ledger.
    expect(buildTradeLedger(workspace, undefined).rows).toEqual([]);
  });

  it('stays away without Lightning payments', () => {
    render(
      createElement(TradesWorkbenchView, {
        workspace: createWorkspace('Plain', 'mainnet'),
        shown: true,
        active: true,
        onChange: () => {},
        onPrices: () => {},
        onView: () => {},
        onNotice: () => {},
        onOpenRecord: () => {},
      }),
    );
    expect(screen.queryByRole('note')).toBeNull();
  });
});
