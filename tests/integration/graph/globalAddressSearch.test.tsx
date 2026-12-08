// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { addressToScriptHash } from '../../../src/Core/Bitcoin';
import { createWorkspace } from '../../../src/Core/Workspace/createWorkspace';
import { addressOf, installFlowHarness, setup } from './flowHarness';

installFlowHarness();

it('refreshes a deduplicated workspace through the global action and keeps the dated observation when an address fails', async () => {
  const a = addressOf(1),
    b = addressOf(2),
    c = addressOf(3);
  const workspace = createWorkspace('Synthetic checks', 'mainnet');
  workspace.chainData.watchedAddresses = [a, b, c];
  workspace.trades = {
    entries: [{ id: crypto.randomUUID(), kind: 'withdrawal', address: a, sats: 2000 }],
  };
  const previous = {
    network: 'mainnet' as const,
    confirmedSats: 14,
    unconfirmedSats: 0,
    checkedAt: '2025-01-01T00:00:00Z',
  };
  workspace.chainData.addressBalances = { [c]: previous };
  const calls: string[] = [];
  const hashes = [a, b, c].map((s) => addressToScriptHash(s, 'mainnet'));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.method !== 'blockchain.scripthash.get_balance') throw new Error('Unexpected RPC');
      const hash = body.params[0];
      calls.push(hash);
      return hash === hashes[2]
        ? Response.json({ error: 'Unavailable' }, { status: 503 })
        : Response.json({
            result:
              hash === hashes[0]
                ? { confirmed: 1000, unconfirmed: -200 }
                : { confirmed: 0, unconfirmed: 0 },
          });
    }),
  );
  const f = setup(workspace);
  fireEvent.click(await screen.findByRole('button', { name: /^Address balances/ }));
  const panel = within(screen.getByRole('region', { name: 'Workspace balances' }));
  expect(calls).toEqual([]);
  fireEvent.click(panel.getByRole('button', { name: /Check all balances/ }));
  await waitFor(() => expect(f.data().chainData.addressBalances?.[a]?.unconfirmedSats).toBe(-200));
  expect(calls.sort()).toEqual(hashes.sort());
  expect(f.data().chainData.addressBalances?.[c]).toEqual(previous);
  expect(panel.getByText(/800\s+sats/)).toBeTruthy();
  expect(panel.getByText(/refresh failed/)).toBeTruthy();
  expect(panel.queryByText(b)).toBeNull();
});
