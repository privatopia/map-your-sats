// @vitest-environment jsdom
import { address } from 'bitcoinjs-lib';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TransactionFetchScope } from '../../../../Core/ChainData/transactionScheduler';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { createChainDataAcquisition } from '../../../../Core/Workspace/Session/chainDataAcquisition';
import { setLocale } from '../../../i18n';
import { useStatementPaths } from '../../useStatementPaths';
import { StatementPathResults } from './StatementPathResults';

afterEach(() => {
  cleanup();
  setLocale('en');
  vi.unstubAllGlobals();
});

it('retains an output from an incomplete history and verifies it after a retry through the node', async () => {
  setLocale('de');
  const workspace = createWorkspace('History retry', 'testnet4');
  const endpoint = address.toBech32(new Uint8Array(20).fill(3), 0, 'tb');
  const booking = { address: endpoint, occurredAt: '2023-03-01T12:00:00Z', sats: 15_000 };
  const matched = '1'.repeat(64);
  const missing = '2'.repeat(64);
  workspace.trades = {
    entries: [
      { ...booking, id: 'w', source: 'bitcoin-de', kind: 'withdrawal' },
      { ...booking, id: 'd', source: 'bitvavo', kind: 'deposit', reportedTxid: matched },
    ],
  };
  const scope = new TransactionFetchScope('testnet4');
  const edit = vi.fn();
  const acquisition = createChainDataAcquisition({
    activeWorkspace: workspace,
    fetchScope: scope,
    getUnlocked: () => ({ data: workspace, fetchScope: scope, locking: false, edit }),
  });
  let available = false;
  const reply = (result: unknown) => new Response(JSON.stringify({ result }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      if (method === 'blockchain.scripthash.get_history')
        return reply([
          { tx_hash: missing, height: 124 },
          { tx_hash: matched, height: 123 },
        ]);
      if (method === 'getblockheader')
        return reply({
          hash: params[0],
          height: params[0] === matched ? 123 : 124,
          confirmations: 100,
        });
      if (method === 'getrawtransaction' || method === 'blockchain.transaction.get') {
        const id = params[0];
        if (id === missing && !available)
          return new Response(JSON.stringify({ error: 'Synthetic upstream failure' }), {
            status: 502,
          });
        return reply({
          txid: id,
          confirmations: 100,
          blockhash: id,
          blocktime: Date.parse(booking.occurredAt) / 1000,
          vin: [{ txid: '3'.repeat(64), vout: 0 }],
          vout: [
            {
              n: 0,
              value: (id === matched ? booking.sats : 1234) / 1e8,
              scriptPubKey: { address: endpoint },
            },
          ],
        });
      }
      throw new Error('Unexpected RPC');
    }),
  );
  const open = vi.fn();
  function Connections() {
    const search = useStatementPaths(workspace, scope, true, acquisition);
    return <StatementPathResults search={{ ...search, open }} accountName={(b) => b.source!} />;
  }
  render(<Connections />);
  const retry = await screen.findByRole('button', { name: /Node-Abfrage wiederholen/ });
  expect(screen.getByRole('status').textContent).toMatch(/Pfadsuche nicht gestartet/);
  expect(screen.getByText(matched + ':0')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Weg in Flow/ })).toBeNull();
  available = true;
  fireEvent.click(retry);
  const path = await screen.findByText(/Derselbe Bitcoin-Ausgang/);
  fireEvent.click(path);
  fireEvent.click(screen.getByRole('button', { name: /Weg in Flow/ }));
  expect(open).toHaveBeenCalledWith(
    expect.objectContaining({ outpoints: ['out:' + matched + ':0'] }),
  );
  expect(edit).not.toHaveBeenCalled();
});
