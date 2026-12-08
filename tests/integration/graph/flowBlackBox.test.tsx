// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { walletTransactionCounterpartySubject } from '../../../src/Core/Workspace/Counterparties/walletCounterpartySubjects';
import {
  createCounterpartyFromTemplate,
  RAMP_TEMPLATES,
} from '../../../src/Core/Workspace/Counterparties/rampProfiles';
import { PROVENANCE_CLASS_COLORS } from '../../../src/App/Controls/Display/provenanceStatus';
import { installFlowHarness, SAVINGS, setup, SPEND, workspaceFixture } from './flowHarness';

installFlowHarness();

const PHOENIX = '20000000-0000-4000-8000-000000000001';

/** SPEND pays its outside output into the user's own Phoenix wallet. */
function fixture() {
  const workspace = workspaceFixture();
  const template = RAMP_TEMPLATES.find((entry) => entry.name === 'Phoenix')!;
  const subject = walletTransactionCounterpartySubject(workspace, SAVINGS, SPEND.txid, 'sent')!;
  return createCounterpartyFromTemplate(
    workspace,
    template,
    PHOENIX,
    PROVENANCE_CLASS_COLORS,
    subject,
  );
}

const chips = () => [...document.querySelectorAll('.graph-explorer [data-testid="flow-chip"]')];

it('draws an own account as a black box lane joined to the payment into it', async () => {
  setup(fixture());
  const label = await waitFor(() => {
    const found = document.querySelector<SVGGElement>('[data-testid="timeline-box-label"]');
    expect(found).not.toBeNull();
    return found!;
  });
  expect(label.getAttribute('aria-label')).toMatch(/^Phoenix, Lightning wallet: in /);
  const edges = document.querySelectorAll('[data-testid="timeline-box-edge"][data-direction="in"]');
  expect(edges).toHaveLength(1);
  // The payment connects to the lane, not to an Out chip
  expect(chips().some((chip) => /Phoenix/.test(chip.getAttribute('aria-label') ?? ''))).toBe(false);
});

it('opens the account from its lane name and goes on to Provenance', async () => {
  const f = setup(fixture());
  const label = await waitFor(() => {
    const found = document.querySelector<SVGGElement>('[data-testid="timeline-box-label"]');
    expect(found).not.toBeNull();
    return found!;
  });
  await act(async () => {
    fireEvent.click(label);
  });
  const panel = screen.getByTestId('flow-box-panel');
  expect(within(panel).getByRole('heading', { name: 'Phoenix' })).toBeTruthy();
  expect(
    within(panel).getByRole('button', { name: `Show transaction ${SPEND.txid} in Flow` }),
  ).toBeTruthy();
  await act(async () => {
    fireEvent.click(within(panel).getByRole('button', { name: 'Close account details' }));
  });
  expect(screen.queryByTestId('flow-box-panel')).toBeNull();
  // Opened again, it leads on to Provenance's Accounts and swaps
  await act(async () => {
    fireEvent.click(label);
  });
  await act(async () => {
    fireEvent.click(
      within(screen.getByTestId('flow-box-panel')).getByRole('button', {
        name: /Open in Provenance/,
      }),
    );
  });
  expect(f.controller().provenance.sectionRequest?.section).toBe('accounts');
});

it('draws one incoming Lightning account star on the on-chain funding transaction in Compact', async () => {
  setup(fixture());
  fireEvent.click(await screen.findByRole('button', { name: 'Compact' }));
  const endpoint = await screen.findByRole('button', { name: /Phoenix IN, Lightning wallet · IN/ });
  expect(endpoint.querySelector('.cgx-venue-star')).not.toBeNull();
  expect(
    document.querySelectorAll('[data-record-kind="endpoint"][aria-label*="Phoenix"]'),
  ).toHaveLength(1);
});
