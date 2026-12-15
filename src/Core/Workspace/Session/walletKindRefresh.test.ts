import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { createWorkspacePersistence } from '../Persistence';
import { WorkspaceStore } from './WorkspaceStore';
import { createChainDataAcquisition } from './chainDataAcquisition';
import { parseAddressList } from '../Wallets/addressList';
import {
  addWalletKind,
  createAddressSetWallet,
  scanAddressSetWallet,
} from '../Wallets/walletKinds';
import { MAX_ADDRESS_OBSERVATIONS } from '../budgets';

vi.mock('../Wallets/walletKinds', async (original) => ({
  ...(await original<typeof import('../Wallets/walletKinds')>()),
  scanAddressSetWallet: vi.fn(),
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LIST_ID = '53000000-0000-4000-8000-000000000001';
// BIP-173 public test vector.
const ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const TXID = 'c'.repeat(64);

function fixture() {
  const store = new WorkspaceStore(createWorkspacePersistence());
  const list = createAddressSetWallet(parseAddressList(ADDRESS, 'mainnet').addresses, {
    id: LIST_ID,
    name: 'Public list',
    color: '#7f7f7f',
  });
  const workspace = addWalletKind(createWorkspace('Public list refresh', 'mainnet'), {
    kind: 'address-list',
    wallet: list,
  }).workspace;
  store.open(workspace, 'public fixture password');
  const session = store.getUnlocked(workspace.id)!;
  vi.mocked(scanAddressSetWallet).mockImplementation(async (set) => ({
    wallet: {
      ...set,
      addresses: set.addresses.map((entry) => ({
        ...entry,
        history: [{ tx_hash: TXID, height: 800_000 }],
      })),
      scannedAt: new Date().toISOString(),
      scanComplete: true,
    },
    transactions: [
      {
        txid: TXID,
        vin: [{ coinbase: '00' }],
        vout: [{ n: 0, value: 1, scriptPubKey: { address: ADDRESS } }],
      },
    ],
    truncated: false,
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ result: [] }))),
  );
  const acquisition = createChainDataAcquisition({
    activeWorkspace: workspace,
    getUnlocked: store.getUnlocked,
    fetchScope: session.fetchScope,
  });
  const data = () => store.getUnlocked(workspace.id)!.data;
  return { session, acquisition, data };
}

describe('multisig and address-list wallet refresh', () => {
  it('reports coins dropped at the observation limit and withholds the refreshed mark', async () => {
    const f = fixture();
    // Other addresses' coin observations fill the workspace budget.
    const checkedAt = '2026-12-01T00:00:00.000Z';
    const full = Object.fromEntries(
      Array.from({ length: MAX_ADDRESS_OBSERVATIONS }, (_, index) => [
        `public-fixture-${index}`,
        { network: 'mainnet' as const, utxos: [], checkedAt },
      ]),
    );
    f.session.edit(
      (current) => ({ ...current, chainData: { ...current.chainData, addressUtxos: full } }),
      false,
    );
    const result = await f.acquisition.observe.walletKind(LIST_ID, { gap: 20, maxIndex: 200 });
    expect(result?.coins.errors).toEqual([
      {
        address: ADDRESS,
        message: 'The workspace observation limit was reached. These coins were not saved.',
      },
    ]);
    expect(f.data().chainData.addressUtxos?.[ADDRESS]).toBeUndefined();
    expect(f.data().wallets.addressSets![0].scanComplete).toBe(true);
    expect(f.data().wallets.addressSets![0].refreshedAt).toBeUndefined();

    // With room again, the same refresh saves the coins and completes.
    f.session.edit(
      (current) => ({ ...current, chainData: { ...current.chainData, addressUtxos: {} } }),
      false,
    );
    const again = await f.acquisition.observe.walletKind(LIST_ID, { gap: 20, maxIndex: 200 });
    expect(again?.coins.errors).toEqual([]);
    expect(f.data().chainData.addressUtxos?.[ADDRESS]).toBeDefined();
    expect(f.data().wallets.addressSets![0].refreshedAt).toBeDefined();
  });
});
