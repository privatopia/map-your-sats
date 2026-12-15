import { describe, expect, it, vi } from 'vitest';
import { createWorkspacePersistence } from '../../Core/Workspace/Persistence';
import { createWorkspace } from '../../Core/Workspace/createWorkspace';
import type { Workspace } from '../../Core/Workspace/workspace';
import { TEST_WORKSPACE_ID, TEST_WORKSPACE_PASSWORD } from '../../../tests/fixtures/test-workspace';
import {
  DEMO_WORKSPACE_ID,
  DEMO_WORKSPACE_PASSWORD,
  DEMO_WORKSPACE_PATH,
  loadDemoWorkspace,
} from './demoWorkspace';
import { HOSTED_DEMO_FILE } from '../../../scripts/hostedSite';
import { createPublicChainConsent } from '../../Core/ChainData/esplora/consent';

const persistence = createWorkspacePersistence();

async function demoFile(
  id = DEMO_WORKSPACE_ID,
  password = DEMO_WORKSPACE_PASSWORD,
  extra: Partial<Workspace> = {},
) {
  const workspace = { ...createWorkspace('Demo', 'testnet4'), id, ...extra };
  return (await persistence.exportFile(workspace, password)).contents;
}

describe('demo workspace', () => {
  it('opens the file the hosted build generates from the test workspace fixture', () => {
    expect(DEMO_WORKSPACE_ID).toBe(TEST_WORKSPACE_ID);
    expect(DEMO_WORKSPACE_PASSWORD).toBe(TEST_WORKSPACE_PASSWORD);
    expect(DEMO_WORKSPACE_PATH).toBe(HOSTED_DEMO_FILE);
  });

  it('loads the demo from this site and unlocks it with the public password', async () => {
    const contents = await demoFile();
    const fetchFile = vi.fn(async () => new Response(contents));
    const workspace = await loadDemoWorkspace(persistence, undefined, fetchFile);
    expect(workspace.id).toBe(DEMO_WORKSPACE_ID);
    expect(fetchFile).toHaveBeenCalledWith(`/${DEMO_WORKSPACE_PATH}`, expect.anything());
  });

  it('refuses a missing file or a different workspace', async () => {
    await expect(
      loadDemoWorkspace(persistence, undefined, async () => new Response('', { status: 404 })),
    ).rejects.toThrow(/demo workspace/);
    const other = await demoFile(crypto.randomUUID());
    await expect(
      loadDemoWorkspace(persistence, undefined, async () => new Response(other)),
    ).rejects.toThrow(/demo workspace/);
  });

  it('opens the demo file without any stored public server consent', async () => {
    const consent = createPublicChainConsent('blockstream', new Date('2026-12-15T08:00:00Z'));
    const contents = await demoFile(DEMO_WORKSPACE_ID, DEMO_WORKSPACE_PASSWORD, {
      publicChainAccess: consent,
      description: 'Demo description',
    });
    const workspace = await loadDemoWorkspace(
      persistence,
      undefined,
      async () => new Response(contents),
    );
    expect('publicChainAccess' in workspace).toBe(false);
    expect(workspace).toMatchObject({ id: DEMO_WORKSPACE_ID, description: 'Demo description' });
  });
});
