// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { addressToScriptHash } from '../../../src/Core/Bitcoin';
import type { Wallet } from '../../../src/Core/Workspace/Wallets/wallets';
import {
  addressOf,
  id,
  installFlowHarness,
  out,
  SAVINGS,
  setup,
  sidebar,
  tx,
  workspaceFixture,
} from './flowHarness';

installFlowHarness();

const SPENDING: Wallet = {
  ...SAVINGS,
  id: '10000000-0000-4000-8000-000000000002',
  name: 'Spending',
  addresses: [3, 4].map((address, index) => ({
    address: addressOf(address),
    scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
};
// SPEND's change moves through an outside address (80) into the Spending wallet, in full.
const AWAY = tx(4, [{ txid: id(2), vout: 0 }], [out(0, 80, 0.5999)]);
const BACK = tx(5, [{ txid: id(4), vout: 0 }], [out(0, 3, 0.5998)]);

const chips = (band?: string) =>
  [...document.querySelectorAll<SVGGElement>('.graph-explorer [data-testid="flow-chip"]')].filter(
    (chip) => !band || chip.getAttribute('data-band') === band,
  );
const unknowns = () => screen.getByRole('group', { name: 'Transactions to label' });

it('opens the quick labels from a "?" chip, and labelling moves the chip to the labelled row', async () => {
  setup();
  await waitFor(() => expect(chips('in-unknown')).toHaveLength(1));
  const question = chips('in-unknown')[0]!;
  expect(question.getAttribute('aria-label')).toMatch(/Unknown source/);
  await act(async () => {
    fireEvent.click(question);
  });
  await waitFor(() => expect(within(sidebar()!).queryByTestId('quick-label')).not.toBeNull());
  const quickLabel = within(sidebar()!).getByTestId('quick-label');
  await act(async () => {
    fireEvent.click(within(quickLabel).getByRole('button', { name: 'Cash meetup' }));
  });
  await waitFor(() => expect(chips('in-unknown')).toHaveLength(0));
  expect(chips('in').map((chip) => chip.getAttribute('aria-label'))).toEqual([
    expect.stringMatching(/^Cash meetup, /),
  ]);
  // The outflow's unknown recipient keeps asking
  expect(chips('out-unknown')).toHaveLength(1);
});

function suggestionFixture() {
  const workspace = workspaceFixture([AWAY, BACK]);
  workspace.wallets.definitions = [SAVINGS, SPENDING];
  return workspace;
}

async function openSuggestion() {
  const f = setup(suggestionFixture());
  await waitFor(() =>
    expect(chips().filter((chip) => chip.hasAttribute('data-suggestion'))).toHaveLength(2),
  );
  expect(unknowns().textContent).toMatch(/1 possible own wallet/);
  const ends = chips().filter((chip) => chip.hasAttribute('data-suggestion'));
  expect(ends.map((chip) => chip.getAttribute('data-band')).sort()).toEqual([
    'in-unknown',
    'out-unknown',
  ]);
  await act(async () => {
    fireEvent.click(ends.find((chip) => chip.getAttribute('data-band') === 'out-unknown')!);
  });
  await waitFor(() =>
    expect(within(sidebar()!).queryByTestId('own-wallet-suggestion')).not.toBeNull(),
  );
  return { f, section: within(sidebar()!).getByTestId('own-wallet-suggestion') };
}

it('confirms a possible own wallet from its chip in one Undo step', async () => {
  const { f, section } = await openSuggestion();
  fireEvent.change(within(section).getByRole('textbox'), { target: { value: 'Old phone' } });
  await act(async () => {
    fireEvent.click(within(section).getByRole('button', { name: 'This is mine' }));
  });
  expect(f.data().annotations.ownWallets).toEqual([
    expect.objectContaining({ status: 'confirmed', name: 'Old phone' }),
  ]);
  // Its end chips leave the "?" rows, and the counter no longer counts it
  await waitFor(() =>
    expect(chips().filter((chip) => chip.hasAttribute('data-suggestion'))).toHaveLength(0),
  );
  expect(unknowns().textContent).not.toMatch(/possible own/);
  act(() => f.store.undo(f.data().id));
  expect(f.data().annotations.ownWallets ?? []).toEqual([]);
  await waitFor(() =>
    expect(chips().filter((chip) => chip.hasAttribute('data-suggestion'))).toHaveLength(2),
  );
});

it('rejects a possible own wallet in one Undo step, leaving plain unknowns', async () => {
  const { f, section } = await openSuggestion();
  await act(async () => {
    fireEvent.click(within(section).getByRole('button', { name: 'Reject' }));
  });
  expect(f.data().annotations.ownWallets).toEqual([
    expect.objectContaining({ status: 'rejected' }),
  ]);
  await waitFor(() =>
    expect(chips().filter((chip) => chip.hasAttribute('data-suggestion'))).toHaveLength(0),
  );
  expect(chips('out-unknown').some((chip) => chip.hasAttribute('data-unknown'))).toBe(true);
  act(() => f.store.undo(f.data().id));
  expect(f.data().annotations.ownWallets ?? []).toEqual([]);
});

it('visits possible own wallets with Next unknown', async () => {
  setup(suggestionFixture());
  await waitFor(() => expect(unknowns().textContent).toMatch(/possible own wallet/));
  const seen = new Set<string>();
  for (let step = 0; step < 6; step++) {
    await act(async () => {
      fireEvent.click(within(unknowns()).getByRole('button', { name: 'Next unknown' }));
    });
    await waitFor(() => expect(sidebar()).not.toBeNull());
    if (within(sidebar()!).queryByTestId('own-wallet-suggestion')) seen.add('suggestion');
    if (within(sidebar()!).queryByTestId('quick-label')) seen.add('question');
  }
  expect([...seen].sort()).toEqual(['question', 'suggestion']);
});
