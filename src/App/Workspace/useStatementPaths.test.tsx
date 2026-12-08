// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../Core/Workspace/createWorkspace';
import type { Workspace } from '../../Core/Workspace/workspace';
import { TransactionFetchScope } from '../../Core/ChainData/transactionScheduler';
import type { ChainDataAcquisition } from '../../Core/Workspace/Session/chainDataAcquisition';
import { searchStatementPaths } from '../../Core/Workspace/Trades/statementPaths';
import { useStatementPaths } from './useStatementPaths';
import { StatementPathResults } from './Workbenches/Graph/StatementPathResults';

vi.mock('../../Core/Workspace/Trades/statementPaths', () => ({ searchStatementPaths: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('activates once from Connections and rejects a stale result after cancellation or a workspace switch', async () => {
  const w = createWorkspace('Scope fixture', 'testnet4');
  const saved: Workspace = {
    ...w,
    trades: {
      entries: [
        { id: crypto.randomUUID(), kind: 'withdrawal', source: 'bitcoin-de', address: 'fixture' },
        { id: crypto.randomUUID(), kind: 'deposit', source: 'bitvavo', address: 'fixture' },
      ],
    },
  };
  const scope = new TransactionFetchScope('testnet4');
  let finish: () => void = () => {};
  vi.mocked(searchStatementPaths).mockImplementation(async (_w, _r, _scope, _signal, progress) => {
    progress(0, 2, 'address');
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    return { paths: [], issues: [], traced: true, partial: false };
  });
  const open = vi.fn();
  function Host({
    visible,
    workspace,
    ready,
  }: {
    visible: boolean;
    workspace: Workspace;
    ready: boolean;
  }) {
    const search = useStatementPaths(workspace, scope, ready, { read: {} } as ChainDataAcquisition);
    return visible ? (
      <StatementPathResults search={{ ...search, open }} accountName={() => 'venue'} />
    ) : null;
  }
  const view = render(<Host visible={false} ready workspace={saved} />);
  expect(searchStatementPaths).not.toHaveBeenCalled();
  view.rerender(<Host visible ready={false} workspace={saved} />);
  expect(screen.getByText('Path search is paused.')).toBeTruthy();
  expect(searchStatementPaths).not.toHaveBeenCalled();
  view.rerender(<Host visible ready workspace={saved} />);
  await waitFor(() => expect(searchStatementPaths).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: 'Stop search' }));
  expect(vi.mocked(searchStatementPaths).mock.calls[0][3].aborted).toBe(true);
  await act(async () => finish());
  expect(screen.getByText('Search stopped.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Search again' }));
  await waitFor(() => expect(searchStatementPaths).toHaveBeenCalledTimes(2));
  view.rerender(<Host visible ready workspace={w} />);
  expect(vi.mocked(searchStatementPaths).mock.calls[1][3].aborted).toBe(true);
  await act(async () => finish());
  expect(
    screen.queryByText('No path found within six transaction hops in the checked data.'),
  ).toBeNull();
});

it('shows the upstream timeout and offers a new connection check without starting a path search', () => {
  const recheck = vi.fn();
  const reason =
    'Electrum did not respond in time. Check the host, TLS port and connection on your laptop.';
  render(
    <StatementPathResults
      search={{
        hasPair: true,
        activate: vi.fn(),
        cancel: vi.fn(),
        retry: vi.fn(),
        open: vi.fn(),
        status: 'offline',
        offlineReason: reason,
        recheck,
      }}
      accountName={() => 'venue'}
    />,
  );
  expect(screen.getByRole('status').textContent).toBe(reason);
  fireEvent.click(screen.getByRole('button', { name: 'Check connection again' }));
  expect(recheck).toHaveBeenCalledOnce();
  expect(searchStatementPaths).not.toHaveBeenCalled();
});
