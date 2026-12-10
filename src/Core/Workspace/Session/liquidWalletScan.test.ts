import { afterEach, describe, expect, it, vi } from 'vitest';
import { LBTC_ASSET_ID } from '../../Liquid/assets';
import {
  createFakeLiquidPrimitives,
  fakeCtDescriptorText,
} from '../../Liquid/fakeLiquidPrimitives';
import { createWorkspace } from '../createWorkspace';
import { createWorkspacePersistence } from '../Persistence';
import { createLiquidWallet } from '../Wallets/liquidWallets';
import { liquidWalletBalance } from '../Wallets/liquidBalances';
import { WorkspaceStore } from './WorkspaceStore';
import { createChainDataAcquisition } from './chainDataAcquisition';
import { FakeLiquidIndexer } from '../../../../tests/fixtures/liquidIndexer';
import {
  LIQUID_TEST_BLINDING_KEY,
  LIQUID_TEST_XPUB,
} from '../../../../tests/fixtures/liquidLightningWorkspace';

afterEach(() => vi.unstubAllGlobals());

const primitives = createFakeLiquidPrimitives();
const DESCRIPTOR = fakeCtDescriptorText(LIQUID_TEST_XPUB, LIQUID_TEST_BLINDING_KEY);
const WALLET_ID = '73000000-0000-4000-8000-000000000001';

function fixture() {
  const store = new WorkspaceStore(createWorkspacePersistence());
  const workspace = createWorkspace('Liquid session', 'mainnet');
  store.open(workspace, 'public fixture password');
  const session = () => store.getUnlocked(workspace.id)!;
  const acquisition = createChainDataAcquisition({
    activeWorkspace: { id: workspace.id, network: 'mainnet', demo: false },
    getUnlocked: store.getUnlocked,
    fetchScope: session().fetchScope,
  });
  const indexer = new FakeLiquidIndexer();
  const descriptor = primitives.parseCtDescriptor(DESCRIPTOR, 'liquid');
  const receive = primitives.deriveScript(descriptor, 0, 0);
  const txid = indexer.add(
    [
      {
        kind: 'blinded',
        scriptPubKey: receive.scriptPubKey,
        asset: LBTC_ASSET_ID.liquid,
        amount: 125_000,
        blindedTo: primitives.blindingKeyFor(descriptor, receive.scriptPubKey),
      },
      { kind: 'fee', asset: LBTC_ASSET_ID.liquid, amount: 30 },
    ],
    3_000_100,
  );
  vi.stubGlobal('fetch', vi.fn(indexer.fetch));
  return { store, session, acquisition, indexer, txid };
}

describe('Liquid wallet scans in a session', () => {
  it('accepts a scan as an observation that survives Undo and Redo while adding the wallet stays reversible', async () => {
    const f = fixture();
    f.session().edit((current) => ({
      ...current,
      wallets: {
        ...current.wallets,
        liquid: [
          createLiquidWallet(
            { id: WALLET_ID, name: 'Liquid', color: '#17becf', descriptor: DESCRIPTOR },
            current,
            primitives,
          ),
        ],
      },
    }));
    f.session().edit((current) => ({ ...current, name: 'Renamed' }));

    const result = await f.acquisition.observe.liquidWallet(WALLET_ID, {
      primitives,
      gap: 5,
      maxIndex: 50,
    });
    expect(result?.transactions.map((transaction) => transaction.txid)).toEqual([f.txid]);
    const scanned = f.session().data;
    expect(scanned.chainData.liquid?.transactions[f.txid]).toBeDefined();
    const balance = liquidWalletBalance(scanned.wallets.liquid![0], scanned.chainData.liquid);
    expect(balance.assets.map((asset) => [asset.known?.ticker, asset.confirmed])).toEqual([
      ['L-BTC', 125_000n],
    ]);
    // Only script hashes, transaction IDs and heights reached the proxy.
    for (const body of f.indexer.requests) {
      expect(body).not.toContain(LIQUID_TEST_BLINDING_KEY);
      expect(body).not.toContain('slip77');
      expect(body).not.toContain(LIQUID_TEST_XPUB);
    }

    // Undoing the rename keeps the scan.
    f.session().undo();
    expect(f.session().data.name).toBe('Liquid session');
    expect(f.session().data.chainData.liquid?.transactions[f.txid]).toBeDefined();
    expect(f.session().data.wallets.liquid![0].scannedAt).toBe(
      scanned.wallets.liquid![0].scannedAt,
    );
    expect(f.session().data.wallets.liquid![0].addresses).toBe(
      scanned.wallets.liquid![0].addresses,
    );

    // Undoing the addition removes the wallet; Redo brings it back scanned.
    f.session().undo();
    expect(f.session().data.wallets.liquid ?? []).toEqual([]);
    // Without the wallet, none of its unblinded data stays in the workspace.
    expect(f.session().data.chainData.liquid).toBeUndefined();
    f.session().redo();
    const restored = f.session().data;
    expect(restored.wallets.liquid![0].scannedAt).toBe(scanned.wallets.liquid![0].scannedAt);
    expect(liquidWalletBalance(restored.wallets.liquid![0], restored.chainData.liquid)).toEqual(
      balance,
    );
  });

  it('drops a scan whose wallet was removed meanwhile', async () => {
    const f = fixture();
    f.session().edit((current) => ({
      ...current,
      wallets: {
        ...current.wallets,
        liquid: [
          createLiquidWallet(
            { id: WALLET_ID, name: 'Liquid', color: '#17becf', descriptor: DESCRIPTOR },
            current,
            primitives,
          ),
        ],
      },
    }));
    const pending = f.acquisition.observe.liquidWallet(WALLET_ID, {
      primitives,
      gap: 5,
      maxIndex: 50,
    });
    f.session().edit((current) => ({
      ...current,
      wallets: { ...current.wallets, liquid: [] },
    }));
    await expect(pending).resolves.toBeUndefined();
    expect(f.session().data.chainData.liquid).toBeUndefined();
  });

  it('settles at once when cancelled, even while lookups never answer, and ignores a late result', async () => {
    const f = fixture();
    f.session().edit((current) => ({
      ...current,
      wallets: {
        ...current.wallets,
        liquid: [
          createLiquidWallet(
            { id: WALLET_ID, name: 'Liquid', color: '#17becf', descriptor: DESCRIPTOR },
            current,
            primitives,
          ),
        ],
      },
    }));
    // Every request waits until the test releases it, ignoring the abort signal.
    const held: (() => void)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (url: string, init?: RequestInit) =>
          new Promise((resolve) => held.push(() => resolve(f.indexer.fetch(url, init)))),
      ),
    );
    const controller = new AbortController();
    const pending = f.acquisition.observe.liquidWallet(WALLET_ID, {
      primitives,
      gap: 5,
      maxIndex: 50,
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(held.length).toBeGreaterThan(0));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    for (const release of held.splice(0)) release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(f.session().data.chainData.liquid).toBeUndefined();
    expect(f.session().data.wallets.liquid![0].scannedAt).toBeUndefined();
  });
});
