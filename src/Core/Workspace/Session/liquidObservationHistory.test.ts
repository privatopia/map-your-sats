import { describe, expect, it, vi } from 'vitest';
import { carryLiquidObservations } from './liquidObservationHistory';
import { WorkspaceStore } from './WorkspaceStore';
import type { Workspace } from '../workspace';
import type { LiquidWallet } from '../Wallets/wallets';
import { assertWorkspaceBudget } from '../budgets';
import { MAX_LIQUID_TRANSACTIONS } from '../chainData';
import {
  LIQUID_WALLET_ID,
  liquidLightningWorkspace,
} from '../../../../tests/fixtures/liquidLightningWorkspace';

const persistence = () => ({
  initialError: '',
  list: () => [],
  assertCurrent: () => {},
  save: vi.fn(async () => []),
  load: vi.fn(),
  remove: vi.fn(),
  readFile: vi.fn(),
  exportFile: vi.fn(),
});

/** The fixture before its first Liquid scan: the wallet holds no scan state, no chain data. */
function unscanned(): Workspace {
  const workspace = liquidLightningWorkspace();
  delete workspace.chainData.liquid;
  workspace.wallets.liquid = workspace.wallets.liquid!.map(
    ({ id, name, color, descriptor, scriptType }): LiquidWallet => ({
      id,
      name,
      color,
      descriptor,
      scriptType,
      addresses: [],
    }),
  );
  return workspace;
}

/** What a scan writes: Liquid chain data and the scan-owned fields of the wallet only. */
function scan(current: Workspace): Workspace {
  const scanned = liquidLightningWorkspace();
  const result = scanned.wallets.liquid![0];
  return {
    ...current,
    chainData: { ...current.chainData, liquid: scanned.chainData.liquid },
    wallets: {
      ...current.wallets,
      liquid: current.wallets.liquid!.map((wallet) =>
        wallet.id === LIQUID_WALLET_ID
          ? {
              ...wallet,
              addresses: result.addresses,
              scannedAt: result.scannedAt,
              refreshedAt: '2026-12-03T10:00:00.000Z',
              scanComplete: true,
              scanLimit: 40,
              scanGap: 20,
              historyLimitScripts: [result.addresses[0].scripthash],
            }
          : wallet,
      ),
    },
  };
}

const renameLiquidWallet = (name: string) => (current: Workspace) => ({
  ...current,
  wallets: {
    ...current.wallets,
    liquid: current.wallets.liquid!.map((wallet) => ({ ...wallet, name })),
  },
});

describe('Liquid observations in Undo and Redo', () => {
  it('keeps a Liquid scan when an earlier edit is undone and redone', async () => {
    const workspace = unscanned();
    const store = new WorkspaceStore(persistence());
    store.open(workspace, 'public test password');
    const session = () => store.getUnlocked(workspace.id)!;
    session().edit((current) => ({ ...current, name: 'Renamed' }));
    session().edit(scan, false);
    const scanned = session().data;
    expect(scanned.chainData.liquid).toBeDefined();
    session().undo();
    expect(session().data.name).toBe(workspace.name);
    expect(session().data.chainData.liquid).toEqual(scanned.chainData.liquid);
    expect(session().data.wallets.liquid).toEqual(scanned.wallets.liquid);
    session().redo();
    expect(session().data.name).toBe('Renamed');
    expect(session().data.chainData.liquid).toEqual(scanned.chainData.liquid);
    expect(session().data.wallets.liquid).toEqual(scanned.wallets.liquid);
    await session().lock();
  });

  it('keeps the wallet name, colour and the wallet itself as human edits', async () => {
    const workspace = unscanned();
    const store = new WorkspaceStore(persistence());
    store.open(workspace, 'public test password');
    const session = () => store.getUnlocked(workspace.id)!;
    session().edit(renameLiquidWallet('Spending'));
    session().edit(scan, false);
    session().undo();
    const [wallet] = session().data.wallets.liquid!;
    expect(wallet.name).toBe(workspace.wallets.liquid![0].name);
    expect(wallet).toMatchObject({ scanComplete: true, scanLimit: 40, scanGap: 20 });
    expect(wallet.addresses).toHaveLength(4);
    // Adding a Liquid wallet stays reversible; Undo removes it even after a scan.
    const added = { ...wallet, id: '70000000-0000-4000-8000-0000000000a1', addresses: [] };
    session().edit((current) => ({
      ...current,
      wallets: { ...current.wallets, liquid: [...current.wallets.liquid!, added] },
    }));
    session().edit(scan, false);
    session().undo();
    expect(session().data.wallets.liquid!.map(({ id }) => id)).toEqual([LIQUID_WALLET_ID]);
    expect(session().data.chainData.liquid).toBeDefined();
    await session().lock();
  });

  it('leaves no Liquid data behind when the first Liquid wallet is added, scanned and undone', async () => {
    const workspace = unscanned();
    const wallet = workspace.wallets.liquid![0];
    delete workspace.wallets.liquid;
    const store = new WorkspaceStore(persistence());
    store.open(workspace, 'public test password');
    const session = () => store.getUnlocked(workspace.id)!;
    session().edit((current) => ({
      ...current,
      wallets: { ...current.wallets, liquid: [wallet] },
    }));
    session().edit(scan, false);
    const scanned = session().data;
    expect(scanned.chainData.liquid).toBeDefined();
    session().undo();
    expect(session().data.wallets.liquid ?? []).toEqual([]);
    expect(session().data.chainData.liquid).toBeUndefined();
    expect('liquid' in session().data.chainData).toBe(false);
    session().redo();
    expect(session().data.chainData.liquid).toEqual(scanned.chainData.liquid);
    expect(session().data.wallets.liquid).toEqual(scanned.wallets.liquid);
    await session().lock();
  });

  it('carries a transaction a carried history lists even when the scan did not change it', () => {
    // The entry predates the transaction: another wallet's scan loaded it, and this wallet's
    // refresh then lists it in a history without changing the transaction itself.
    const latest = liquidLightningWorkspace();
    const chain = latest.chainData.liquid!;
    const [txid] = Object.keys(chain.transactions);
    const scripthash = Object.entries(chain.histories!).find(([, observation]) =>
      observation.history.some((entry) => entry.tx_hash === txid),
    )![0];
    const { [txid]: _shared, ...withoutShared } = chain.transactions;
    const listing = chain.histories![scripthash];
    const snapshot: Workspace = {
      ...latest,
      chainData: {
        ...latest.chainData,
        liquid: {
          ...chain,
          transactions: withoutShared,
          histories: {
            ...chain.histories,
            [scripthash]: {
              ...listing,
              history: listing.history.filter((entry) => entry.tx_hash !== txid),
            },
          },
        },
      },
    };
    const before: Workspace = {
      ...latest,
      chainData: {
        ...latest.chainData,
        liquid: { ...chain, histories: { ...snapshot.chainData.liquid!.histories } },
      },
    };
    const carried = carryLiquidObservations(snapshot, before, latest);
    expect(carried.chainData.liquid!.histories![scripthash]).toBe(listing);
    expect(carried.chainData.liquid!.transactions[txid]).toBe(chain.transactions[txid]);
  });

  it("keeps an entry's own Liquid data when the carried scan would exceed the Liquid budget", () => {
    const snapshot = liquidLightningWorkspace();
    const chain = snapshot.chainData.liquid!;
    // The entry still holds transactions a later edit removed: it is at the limit already.
    const filler = Object.fromEntries(
      Array.from(
        { length: MAX_LIQUID_TRANSACTIONS - Object.keys(chain.transactions).length },
        (_, i) => {
          const txid = (i + 1).toString(16).padStart(64, '0');
          return [txid, { txid, vin: [], vout: [] }];
        },
      ),
    );
    snapshot.chainData.liquid = { ...chain, transactions: { ...chain.transactions, ...filler } };
    const before = liquidLightningWorkspace();
    const [scripthash] = Object.keys(chain.histories!);
    const newTxid = 'fd'.repeat(32);
    const after: Workspace = {
      ...before,
      chainData: {
        ...before.chainData,
        liquid: {
          ...chain,
          transactions: { ...chain.transactions, [newTxid]: { txid: newTxid, vin: [], vout: [] } },
          histories: {
            ...chain.histories,
            [scripthash]: {
              ...chain.histories![scripthash],
              history: [
                ...chain.histories![scripthash].history,
                { tx_hash: newTxid, height: 3_000_100 },
              ],
            },
          },
        },
      },
    };
    const carried = carryLiquidObservations(snapshot, before, after);
    expect(carried).toBe(snapshot);
    expect(() => assertWorkspaceBudget(carried)).not.toThrow();
  });

  it('carries only the histories and transactions of the Liquid wallets an entry holds', () => {
    const snapshot = liquidLightningWorkspace();
    const [own] = snapshot.wallets.liquid!;
    const otherScripthash = 'ff'.repeat(32);
    const otherTxid = 'fe'.repeat(32);
    const other: LiquidWallet = {
      ...own,
      id: '70000000-0000-4000-8000-0000000000b1',
      descriptor: own.descriptor + ' other',
      addresses: [
        {
          ...own.addresses[0],
          scripthash: otherScripthash,
          scriptPubKey: '0014' + 'ff'.repeat(20),
        },
      ],
    };
    const chain = snapshot.chainData.liquid!;
    const before: Workspace = {
      ...snapshot,
      wallets: { ...snapshot.wallets, liquid: [own, other] },
    };
    const after: Workspace = {
      ...before,
      chainData: {
        ...before.chainData,
        liquid: {
          ...chain,
          transactions: {
            ...chain.transactions,
            [otherTxid]: { txid: otherTxid, vin: [], vout: [] },
          },
          histories: {
            ...chain.histories,
            [otherScripthash]: {
              history: [{ tx_hash: otherTxid, height: 3_000_100 }],
              truncated: false,
              scannedAt: '2026-12-03T10:00:00.000Z',
            },
          },
        },
      },
    };
    const carried = carryLiquidObservations(snapshot, before, after);
    expect(carried.chainData.liquid!.histories).not.toHaveProperty(otherScripthash);
    expect(carried.chainData.liquid!.transactions).not.toHaveProperty(otherTxid);
    expect(carried.chainData.liquid).toEqual(chain);
  });
});
