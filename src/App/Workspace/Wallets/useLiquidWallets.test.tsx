// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LBTC_ASSET_ID } from '../../../Core/Liquid/assets';
import {
  createFakeLiquidPrimitives,
  fakeCtDescriptorText,
} from '../../../Core/Liquid/fakeLiquidPrimitives';
import { createWorkspace } from '../../../Core/Workspace/createWorkspace';
import { createWorkspacePersistence } from '../../../Core/Workspace/Persistence';
import { WorkspaceStore } from '../../../Core/Workspace/Session/WorkspaceStore';
import { createChainDataAcquisition } from '../../../Core/Workspace/Session/chainDataAcquisition';
import { liquidWalletBalance } from '../../../Core/Workspace/Wallets/liquidBalances';
import type { Workspace } from '../../../Core/Workspace/workspace';
import { FakeLiquidIndexer } from '../../../../tests/fixtures/liquidIndexer';
import {
  LIQUID_TEST_BLINDING_KEY,
  LIQUID_TEST_XPUB,
} from '../../../../tests/fixtures/liquidLightningWorkspace';
import { LiquidWalletImport } from './Dialogs/LiquidWalletImport';
import { loadLiquidSupport, type LiquidSupport } from './liquidPrimitives';
import { useLiquidWallets } from './useLiquidWallets';

vi.mock('./liquidPrimitives', () => ({ loadLiquidSupport: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(loadLiquidSupport).mockReset();
});

const primitives = createFakeLiquidPrimitives();
const DESCRIPTOR = fakeCtDescriptorText(LIQUID_TEST_XPUB, LIQUID_TEST_BLINDING_KEY);

function session(support: LiquidSupport) {
  vi.mocked(loadLiquidSupport).mockResolvedValue(support);
  const store = new WorkspaceStore(createWorkspacePersistence());
  const workspace = createWorkspace('Liquid hook', 'mainnet');
  store.open(workspace, 'public fixture password');
  const current = () => store.getUnlocked(workspace.id)!;
  const transactions = createChainDataAcquisition({
    activeWorkspace: { id: workspace.id, network: 'mainnet', demo: false },
    getUnlocked: store.getUnlocked,
    fetchScope: current().fetchScope,
  });
  const indexer = new FakeLiquidIndexer();
  vi.stubGlobal('fetch', vi.fn(indexer.fetch));
  const props = () => ({
    core: {
      activeWorkspace: current().data as Workspace,
      workspaceId: workspace.id,
      workspaces: store,
      edit: (fn: (workspace: Workspace) => Workspace, undo?: boolean) => current().edit(fn, undo),
    },
    transactions,
    editable: true,
    gap: 5,
    maxIndex: 50,
  });
  const hook = renderHook((input: ReturnType<typeof props>) => useLiquidWallets(input), {
    initialProps: props(),
  });
  // Every store change reaches the hook as a new render, as the app's subscription does.
  const unsubscribe = store.subscribe(() => hook.rerender(props()));
  return { store, current, indexer, hook, unsubscribe };
}

describe('Liquid wallets in the app', () => {
  it('shows that Liquid support is not installed instead of a form or any balance', async () => {
    const f = session({ status: 'not-installed' });
    act(() => f.hook.result.current.prepare());
    await waitFor(() => expect(f.hook.result.current.support).toBe('not-installed'));
    expect(f.hook.result.current.canScan).toBe(false);
    expect(f.hook.result.current.add({ name: 'Liquid', descriptor: DESCRIPTOR })).toBeTruthy();
    expect(f.current().data.wallets.liquid).toBeUndefined();
    render(
      <LiquidWalletImport
        liquid={f.hook.result.current}
        bitcoinNetwork="mainnet"
        onAdded={() => {}}
      />,
    );
    expect(screen.getByText(/not installed/)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    f.unsubscribe();
  });

  it('adds a wallet from a CT descriptor and scans it into the workspace', async () => {
    const f = session({ status: 'ready', primitives });
    const descriptor = primitives.parseCtDescriptor(DESCRIPTOR, 'liquid');
    const receive = primitives.deriveScript(descriptor, 0, 1);
    const txid = f.indexer.add(
      [
        {
          kind: 'blinded',
          scriptPubKey: receive.scriptPubKey,
          asset: LBTC_ASSET_ID.liquid,
          amount: 70_000,
          blindedTo: primitives.blindingKeyFor(descriptor, receive.scriptPubKey),
        },
        { kind: 'fee', asset: LBTC_ASSET_ID.liquid, amount: 30 },
      ],
      3_000_200,
    );
    act(() => f.hook.result.current.prepare());
    await waitFor(() => expect(f.hook.result.current.canScan).toBe(true));
    let refused: string | undefined;
    act(() => {
      refused = f.hook.result.current.add({ name: 'Spending', descriptor: DESCRIPTOR });
    });
    expect(refused).toBeUndefined();
    await waitFor(() =>
      expect(f.current().data.chainData.liquid?.transactions[txid]).toBeDefined(),
    );
    await waitFor(() =>
      expect(Object.values(f.hook.result.current.scans).map((scan) => scan.status)).toEqual([
        'done',
      ]),
    );
    const data = f.current().data;
    const [wallet] = data.wallets.liquid!;
    expect(wallet.name).toBe('Spending');
    expect(liquidWalletBalance(wallet, data.chainData.liquid).assets[0].confirmed).toBe(70_000n);
    // The descriptor and its blinding key never left the browser.
    for (const body of f.indexer.requests) expect(body).not.toContain(LIQUID_TEST_BLINDING_KEY);

    // A second copy of the same wallet is refused with a message for the form.
    let duplicate: string | undefined;
    act(() => {
      duplicate = f.hook.result.current.add({ name: 'Again', descriptor: DESCRIPTOR });
    });
    expect(duplicate).toBeTruthy();

    // Stopping to watch it removes its Liquid data in one undoable step.
    act(() => f.hook.result.current.remove(wallet.id));
    expect(f.current().data.wallets.liquid).toBeUndefined();
    expect(f.current().data.chainData.liquid).toBeUndefined();
    act(() => f.current().undo());
    expect(f.current().data.chainData.liquid?.transactions[txid]).toBeDefined();
    f.unsubscribe();
  });

  it('refuses a seed phrase without echoing it', async () => {
    const f = session({ status: 'ready', primitives });
    act(() => f.hook.result.current.prepare());
    await waitFor(() => expect(f.hook.result.current.support).toBe('ready'));
    const seed =
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    let message: string | undefined;
    act(() => {
      message = f.hook.result.current.add({ name: 'Seed', descriptor: seed });
    });
    expect(message).toBeTruthy();
    expect(message).not.toContain('abandon');
    expect(f.current().data.wallets.liquid).toBeUndefined();
    f.unsubscribe();
  });

  it('ends a stuck scan at once when cancelled and keeps no late result', async () => {
    const f = session({ status: 'ready', primitives });
    act(() => f.hook.result.current.prepare());
    await waitFor(() => expect(f.hook.result.current.canScan).toBe(true));
    // Lookups after the network check never answer, as a hung scan would.
    const held: (() => void)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (url: string, init?: RequestInit) =>
          new Promise((resolve) => held.push(() => resolve(f.indexer.fetch(url, init)))),
      ),
    );
    act(() => {
      f.hook.result.current.add({ name: 'Stuck', descriptor: DESCRIPTOR });
    });
    const [wallet] = f.current().data.wallets.liquid!;
    await waitFor(() => expect(f.hook.result.current.scans[wallet.id]?.status).toBe('scanning'));
    act(() => f.hook.result.current.cancel(wallet.id));
    expect(f.hook.result.current.scans[wallet.id]).toBeUndefined();
    await act(async () => {
      for (const release of held.splice(0)) release();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(f.hook.result.current.scans[wallet.id]).toBeUndefined();
    expect(f.current().data.wallets.liquid![0].scannedAt).toBeUndefined();
    // The queue is free again: a refresh starts a new scan.
    act(() => f.hook.result.current.refresh(wallet.id));
    expect(f.hook.result.current.scans[wallet.id]?.status).toBe('queued');
    f.unsubscribe();
  });
});
