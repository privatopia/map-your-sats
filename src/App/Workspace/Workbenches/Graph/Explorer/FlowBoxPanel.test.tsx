// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createWorkspace } from '../../../../../Core/Workspace/createWorkspace';
import { saveCounterparty } from '../../../../../Core/Workspace/Counterparties/counterparties';
import { importLightningEntries } from '../../../../../Core/Workspace/Lightning/ledger';
import type { LightningEntry } from '../../../../../Core/Workspace/Lightning/lightningRecords';
import { blackBoxes } from '../../../../../Core/Workspace/Trades/blackBoxes';
import { FlowBoxPanel } from './FlowBoxPanel';

afterEach(cleanup);

const PHOENIX = '20000000-0000-4000-8000-000000000009';
const DAY = 86_400_000;
const START = Date.parse('2026-01-01T00:00:00Z');

describe('Flow account panel', () => {
  it('lists a 50,000-entry Lightning history as days, newest first in reach', () => {
    let workspace = createWorkspace('Flow', 'mainnet');
    workspace = saveCounterparty(workspace, { id: PHOENIX, name: 'Phoenix' });
    workspace.counterparties!.definitions = [{ id: PHOENIX, rampKind: 'own-account' }];
    const entries: LightningEntry[] = Array.from({ length: 50_000 }, (_, index) => ({
      id: `phoenix:${index}`,
      // 250 days of 200 payments.
      time: new Date(START + Math.floor(index / 200) * DAY + (index % 200) * 1000).toISOString(),
      msat: index % 200 === 0 ? 10_000_000 : -1000,
      feeMsat: 0,
      kind: index % 200 === 0 ? 'receipt' : 'payment',
    }));
    workspace = importLightningEntries(workspace, PHOENIX, entries).workspace;
    const [box] = blackBoxes(workspace, [], undefined);
    render(
      createElement(FlowBoxPanel, {
        box,
        formatAmount: (sats: number) => `${sats} sat`,
        onClose: () => {},
        onOpenProvenance: () => {},
        onShowTransaction: () => {},
      }),
    );
    const panel = screen.getByRole('complementary');
    const list = () => within(panel).getAllByRole('listitem');
    expect(list()).toHaveLength(100);
    // Each day: 10,000 sats in, 199 sats out; the last day ends at 250 × 9,801 sats.
    expect(list().at(-1)!.textContent).toMatch(/200 Lightning entries.*\+9801 sat.*→ 2450250 sat/);
    fireEvent.click(within(panel).getByRole('button', { name: /^Show earlier \(150\)/ }));
    expect(list()).toHaveLength(200);
  });
});
