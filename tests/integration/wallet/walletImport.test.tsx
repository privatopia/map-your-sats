// @vitest-environment jsdom
import { useLayoutEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HDKey } from '@scure/bip32';
import { bytesToHex } from '@noble/hashes/utils.js';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { useAppState } from '../../../src/App/useAppState';
import { useWorkspace } from '../../../src/App/Workspace/useWorkspace';
import { appServices } from '../../../src/App/appServices';
import { WalletScanPanel } from '../../../src/App/Workspace/Workbenches/Wallet/WalletScanPanel';
import { WalletWorkbench } from '../../../src/App/Workspace/Workbenches/Wallet/WalletWorkbench';
import { createWorkspace } from '../../../src/Core/Workspace/createWorkspace';
import { deriveAddresses } from '../../../src/Core/Workspace/Wallets/walletDerivation';
import type { Wallet } from '../../../src/Core/Workspace/Wallets/wallets';
import { installDomStubs } from '../../domStubs';

installDomStubs();
vi.mock('../../../src/App/useBackendNetworks', () => ({
  useBackendNetworks: () => ({
    networks: ['mainnet', 'testnet4'],
    statuses: {
      mainnet: { network: 'mainnet', connected: true },
      testnet4: { network: 'testnet4', connected: true },
    },
    discoveryError: '',
  }),
}));
vi.mock('../../../src/App/appServices', async () => {
  const { WorkspaceStore } = await import('../../../src/Core/Workspace/Session/WorkspaceStore');
  const persistence = {
    initialError: '',
    list: () => [],
    assertCurrent: () => {},
    save: vi.fn(async () => []),
    load: vi.fn(),
    remove: vi.fn(),
    readFile: vi.fn(),
    exportFile: vi.fn(),
  };
  return { appServices: { persistence, workspaceStore: new WorkspaceStore(persistence) } };
});

let current: { workspace: ReturnType<typeof useWorkspace> };
function Harness() {
  const app = useAppState();
  const workspace = useWorkspace(app);
  useLayoutEffect(() => {
    current = { workspace };
  });
  const data = workspace.activeWorkspace;
  return data ? (
    <>
      <WalletWorkbench workspace={workspace} />
      <WalletScanPanel scan={workspace.wallet.discovery.scan} wallets={data.wallets.definitions} />
    </>
  ) : null;
}

/** A synthetic chain: each wallet has `used` receive addresses, each paid by one transaction. */
function syntheticWallets(count: number, used = 3) {
  const histories = new Map<string, { tx_hash: string; height: number }[]>();
  const utxos = new Map<string, unknown[]>();
  const transactions = new Map<string, unknown>();
  const scripthashOwner = new Map<string, number>();
  const wallets: Wallet[] = [];
  for (let w = 0; w < count; w++) {
    const seed = new Uint8Array(32);
    seed[0] = w + 1;
    seed[1] = 42;
    const key = HDKey.fromMasterSeed(seed).derive("m/84'/0'/0'").publicExtendedKey;
    wallets.push({
      id: `40000000-0000-4000-8000-${(w + 1).toString().padStart(12, '0')}`,
      name: `Wallet ${w + 1}`,
      key,
      scriptType: 'p2wpkh',
      color: '#336699',
      addresses: [],
    });
    for (const branch of [0, 1] as const)
      for (const address of deriveAddresses(key, 'mainnet', 'p2wpkh', branch, 0, 40))
        scripthashOwner.set(address.scripthash, w);
    for (const address of deriveAddresses(key, 'mainnet', 'p2wpkh', 0, 0, used)) {
      const n = w * 100 + address.index + 1;
      const txid = n.toString(16).padStart(64, '0');
      const height = 800_000 + n;
      const hex = bytesToHex(bitcoinAddress.toOutputScript(address.address));
      histories.set(address.scripthash, [{ tx_hash: txid, height }]);
      utxos.set(address.scripthash, [{ tx_hash: txid, tx_pos: 0, height, value: 10_000 + n }]);
      transactions.set(txid, {
        txid,
        vin: [{ txid: 'f'.repeat(64), vout: n }],
        vout: [
          { n: 0, value: (10_000 + n) / 1e8, scriptPubKey: { hex, address: address.address } },
        ],
        confirmations: 10,
        blocktime: 1_700_000_000 + n,
      });
    }
  }
  return { wallets, histories, utxos, transactions, scripthashOwner };
}
type Chain = ReturnType<typeof syntheticWallets>;
type Call = { method: string; params: unknown[] };

/** Answers the Electrum and Core calls a wallet refresh makes. `hold` can delay or fail calls. */
function backend(
  chain: Chain,
  hold: (
    call: Call,
    wallet: number | undefined,
    signal?: AbortSignal | null,
  ) => Promise<void> | void,
) {
  const calls: Call[] = [];
  let aborted = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const call = JSON.parse(String(init?.body)) as Call;
      calls.push(call);
      const owner = chain.scripthashOwner.get(call.params[0] as string);
      try {
        await hold(call, owner, init?.signal);
      } catch (error) {
        if (init?.signal?.aborted) aborted++;
        if (error instanceof Response) return error;
        throw error;
      }
      const result =
        call.method === 'blockchain.scripthash.get_history'
          ? (chain.histories.get(call.params[0] as string) ?? [])
          : call.method === 'blockchain.scripthash.listunspent'
            ? (chain.utxos.get(call.params[0] as string) ?? [])
            : call.method === 'getrawtransaction'
              ? chain.transactions.get(call.params[0] as string)
              : undefined;
      if (result === undefined) throw new Error('Unexpected synthetic RPC request');
      return new Response(JSON.stringify({ result }));
    }),
  );
  return { calls, aborted: () => aborted };
}

function gate() {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => (release = resolve));
  return { opened, release };
}
function abortable(promise: Promise<void>, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), {
      once: true,
    });
    void promise.then(resolve);
  });
}

beforeEach(() => {
  vi.stubEnv('SSR', true);
  localStorage.setItem('chaingraph.tour.seen', '1');
});
afterEach(async () => {
  cleanup();
  for (const session of appServices.workspaceStore.getSnapshot().unlocked) await session.lock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** Opens a workspace and adds the wallets the way the bulk import dialog does. */
function importWallets(wallets: Wallet[]) {
  const data = createWorkspace('Public import fixture', 'mainnet');
  data.view.workbench = 'wallet';
  data.wallets.definitions = [wallets[0]];
  appServices.workspaceStore.open(data, 'public test password');
  const session = () => appServices.workspaceStore.getUnlocked(data.id)!;
  render(<Harness />);
  act(() =>
    session().edit((workspace) => ({
      ...workspace,
      wallets: { ...workspace.wallets, definitions: wallets },
    })),
  );
  return { id: data.id, session };
}
const panel = () => screen.getByRole('region', { name: /wallet scan progress/i });

it('imports 30 wallets through one scan with one edit per wallet and few saves', async () => {
  const chain = syntheticWallets(30);
  const server = backend(chain, () => {});
  const save = vi.mocked(appServices.persistence.save);
  const update = vi.spyOn(appServices.workspaceStore, 'update');
  const f = importWallets(chain.wallets);
  const editsBefore = update.mock.calls.length;
  const savesBefore = save.mock.calls.length;
  await waitFor(() => expect(within(panel()).getByText(/imported 30 wallets/i)).toBeDefined(), {
    timeout: 30_000,
  });
  const data = f.session().data;
  expect(data.wallets.definitions.every((wallet) => wallet.scannedAt)).toBe(true);
  expect(Object.keys(data.chainData.transactions)).toHaveLength(90);
  // Only the 90 addresses with history were queried for coins and stored.
  expect(server.calls.filter((call) => call.method.endsWith('listunspent'))).toHaveLength(90);
  expect(Object.keys(data.chainData.addressUtxos ?? {})).toHaveLength(90);
  // One accepted edit per wallet, one for the deferred analysis, and presentation writes.
  const edits = update.mock.calls.length - editsBefore;
  expect(edits).toBeGreaterThanOrEqual(30);
  expect(edits).toBeLessThanOrEqual(36);
  await waitFor(() => expect(f.session().revision).toBe(f.session().savedRevision));
  expect(save.mock.calls.length - savesBefore).toBeLessThanOrEqual(4);
  // More than ten wallets: monitoring stays off unless the workspace turns it on.
  expect(current.workspace.wallet.discovery.monitorActivity).toBe(false);
  console.info(
    `30-wallet import: ${edits} workspace edits, ${save.mock.calls.length - savesBefore} saves, ${server.calls.length} RPC calls`,
  );
}, 60_000);

it('isolates a failing wallet, reports skipped addresses and retries from the panel', async () => {
  const chain = syntheticWallets(3);
  const [, second, third] = chain.wallets;
  const limited = deriveAddresses(third.key, 'mainnet', 'p2wpkh', 0, 0, 1)[0];
  let failing = true;
  backend(chain, (call, owner) => {
    if (call.method !== 'blockchain.scripthash.get_history') return;
    if (owner === 1 && failing)
      throw new Response(JSON.stringify({ error: 'Upstream unavailable' }), { status: 500 });
    if (call.params[0] === limited.scripthash)
      throw new Response(
        JSON.stringify({ error: 'History too large', code: 'address_history_limit' }),
        { status: 413 },
      );
  });
  const f = importWallets(chain.wallets);
  await waitFor(() => expect(within(panel()).getByText(/imported 2 wallets/i)).toBeDefined(), {
    timeout: 10_000,
  });
  const wallets = () => f.session().data.wallets.definitions;
  expect(wallets()[0].scannedAt).toBeDefined();
  expect(wallets()[1].scannedAt).toBeUndefined();
  // The address over the limit is a warning on a completed wallet, not a failure.
  expect(wallets()[2].scannedAt).toBeDefined();
  expect(wallets()[2].historyLimitAddresses).toEqual([limited.address]);
  const rows = within(panel()).getAllByRole('listitem');
  expect(within(rows[1]).getByText(/failed/i)).toBeDefined();
  expect(within(rows[2]).getByText(/1 address skipped/i)).toBeDefined();
  failing = false;
  await act(async () => {
    fireEvent.click(within(panel()).getByRole('button', { name: `Retry ${second.name}` }));
  });
  await waitFor(() => expect(wallets()[1].scannedAt).toBeDefined());
  await waitFor(() => expect(within(panel()).getByText(/imported 3 wallets/i)).toBeDefined());
});

it('keeps scanning when another wallet is selected, and pauses, resumes and cancels', async () => {
  const chain = syntheticWallets(4);
  const holds = new Map([1, 2].map((wallet) => [wallet, gate()]));
  const server = backend(chain, (call, owner, signal) => {
    const held = owner === undefined ? undefined : holds.get(owner);
    if (held) return abortable(held.opened, signal);
  });
  const f = importWallets(chain.wallets);
  const wallets = () => f.session().data.wallets.definitions;
  await waitFor(() => expect(wallets()[0].scannedAt).toBeDefined());
  await waitFor(() =>
    expect(within(panel()).getByRole('status').textContent).toMatch(/importing 2 of 4 wallets/i),
  );
  // Selecting a wallet is foreground work; it does not cancel the scan.
  const picker = await screen.findByRole(
    'combobox',
    { name: /selected wallet/i },
    { timeout: 5000 },
  );
  await act(async () => {
    fireEvent.change(picker, { target: { value: chain.wallets[3].id } });
  });
  expect(current.workspace.wallet.selected?.id).toBe(chain.wallets[3].id);
  expect(server.aborted()).toBe(0);
  expect(current.workspace.wallet.discovery.scan.run?.wallets[chain.wallets[1].id]?.status).toBe(
    'scanning',
  );
  await act(async () => {
    fireEvent.click(within(panel()).getByRole('button', { name: /pause/i }));
  });
  expect(server.aborted()).toBeGreaterThan(0);
  expect(within(panel()).getByRole('status').textContent).toMatch(/paused · 1 of 4/i);
  holds.get(1)!.release();
  holds.delete(1);
  await act(async () => {
    fireEvent.click(within(panel()).getByRole('button', { name: /resume/i }));
  });
  await waitFor(() => expect(wallets()[1].scannedAt).toBeDefined());
  await waitFor(() =>
    expect(current.workspace.wallet.discovery.scan.run?.wallets[chain.wallets[2].id]?.status).toBe(
      'scanning',
    ),
  );
  await act(async () => {
    fireEvent.click(within(panel()).getByRole('button', { name: /cancel/i }));
  });
  await waitFor(() => expect(within(panel()).getByText(/import cancelled/i)).toBeDefined());
  // Completed wallets are kept; the cancelled and queued ones were not scanned.
  expect(wallets().map((wallet) => !!wallet.scannedAt)).toEqual([true, true, false, false]);
  expect(within(panel()).getAllByText(/not scanned/i)).toHaveLength(2);
});
