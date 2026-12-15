import { describe, expect, it } from 'vitest';
import { liquidLightningWorkspace } from '../../../../../tests/fixtures/liquidLightningWorkspace';
import { createPublicChainConsent } from '../../../ChainData/esplora/consent';
import type { Workspace } from '../../workspace';
import { createWorkspacePersistence, withoutPublicChainConsent } from '../workspacePersistence';
import { createBrowserWorkspaceStore } from './workspaceStoreFixture';

// Whoever opens a workspace file must agree to public chain access themselves: every file
// import drops the stored consent. A workspace saved in this browser keeps it on unlock.
const password = 'imported consent fixture';
const consent = createPublicChainConsent('blockstream', new Date('2026-12-15T08:00:00.000Z'));
const persistence = createWorkspacePersistence();

function connectedWorkspace(): Workspace {
  const workspace = liquidLightningWorkspace();
  workspace.description = 'Shared with a friend';
  workspace.publicChainAccess = consent;
  const transaction = workspace.chainData.liquid!.transactions['1'.repeat(64)];
  transaction.status = {
    ...transaction.status!,
    kind: 'confirmed',
    observation: { source: 'esplora', provider: 'blockstream', observedAt: '2026-12-15T09:00:00Z' },
  };
  return workspace;
}

const withoutConsent = (workspace: Workspace) => {
  const { publicChainAccess: _consent, ...rest } = workspace;
  return rest;
};

async function importFile(workspace: Workspace) {
  const file = await persistence.exportFile(workspace, password);
  return persistence.readFile(new Blob([file.contents]), password);
}

function memoryStorage() {
  let raw: string | null = null;
  return {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      raw = value;
    },
  };
}

describe('consent on imported workspace files', () => {
  it('drops the consent and keeps everything else unchanged', async () => {
    const workspace = connectedWorkspace();
    const imported = await importFile(workspace);
    expect('publicChainAccess' in imported).toBe(false);
    expect(imported).toEqual(withoutConsent(workspace));
    // Esplora observations are data, not consent: they stay.
    expect(imported.chainData.liquid!.transactions['1'.repeat(64)].status?.observation).toEqual(
      workspace.chainData.liquid!.transactions['1'.repeat(64)].status?.observation,
    );
  });

  it('opens a file without consent exactly as before', async () => {
    const workspace = withoutConsent(connectedWorkspace());
    const imported = await importFile(workspace);
    expect(imported).toEqual(workspace);
    expect(Object.keys(imported).sort()).toEqual(Object.keys(workspace).sort());
  });

  it('never changes the workspace it is given', () => {
    const workspace = connectedWorkspace();
    const before = structuredClone(workspace);
    const stripped = withoutPublicChainConsent(workspace);
    expect(workspace).toEqual(before);
    expect(stripped).toEqual(withoutConsent(before));
    const plain = withoutConsent(before) as Workspace;
    expect(withoutPublicChainConsent(plain)).toBe(plain);
  });

  it('starts an imported workspace with empty undo history that cannot bring consent back', async () => {
    const store = createBrowserWorkspaceStore({ storage: memoryStorage() });
    const imported = await importFile(connectedWorkspace());
    store.open(imported, password);
    const session = store.getUnlocked(imported.id)!;
    expect(session.history).toEqual([]);
    expect(session.redoHistory).toEqual([]);
    expect(session.data.publicChainAccess).toBeUndefined();

    session.edit((data) => ({ ...data, name: 'Renamed after import' }));
    expect(store.getUnlocked(imported.id)!.history).toHaveLength(1);
    store.getUnlocked(imported.id)!.undo();
    expect(store.getUnlocked(imported.id)!.data).toEqual(imported);
    store.getUnlocked(imported.id)!.redo();
    expect(store.getUnlocked(imported.id)!.data).toMatchObject({ name: 'Renamed after import' });
    expect(store.getUnlocked(imported.id)!.data.publicChainAccess).toBeUndefined();
  });

  it('imports a copy of an open connected workspace without touching the original', async () => {
    const store = createBrowserWorkspaceStore({ storage: memoryStorage() });
    const original = connectedWorkspace();
    store.open(original, password);
    store.getUnlocked(original.id)!.edit((data) => ({ ...data, name: 'Edited original' }));
    const before = store.getUnlocked(original.id)!;

    // The same id is already open, so the import opens a copy (as App does).
    const imported = await importFile(original);
    const copy = { ...imported, id: crypto.randomUUID(), name: `${imported.name} (copy)` };
    store.open(copy, password);

    expect(store.getUnlocked(copy.id)!.data.publicChainAccess).toBeUndefined();
    expect(store.getUnlocked(copy.id)!.history).toEqual([]);
    const after = store.getUnlocked(original.id)!;
    expect(after.data).toEqual(before.data);
    expect(after.data.publicChainAccess).toEqual(consent);
    expect(after.history).toEqual(before.history);
  });

  it('keeps the consent when a workspace saved in this browser is unlocked', async () => {
    const store = createBrowserWorkspaceStore({ storage: memoryStorage() });
    const workspace = connectedWorkspace();
    store.open(workspace, password);
    await store.lock(workspace.id);
    await store.unlock(store.getSnapshot().saved[0], password);
    expect(store.getUnlocked(workspace.id)!.data).toEqual(workspace);
    expect(store.getUnlocked(workspace.id)!.data.publicChainAccess).toEqual(consent);
  });
});
