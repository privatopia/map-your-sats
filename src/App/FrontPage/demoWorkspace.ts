import {
  MAX_ENCRYPTED_FILE_BYTES,
  type WorkspacePersistence,
} from '../../Core/Workspace/Persistence';
import type { Workspace } from '../../Core/Workspace/workspace';
import { HOSTED_DEMO_WORKSPACE_ID } from '../../Core/ChainData/esplora/consent';

/**
 * The public demo of the hosted build: the made-up testnet4 test workspace
 * (tests/fixtures/test-workspace.ts), generated into the build at `DEMO_WORKSPACE_PATH`.
 * Its password is published in the documentation, so the demo is unlocked without asking.
 */
export const DEMO_WORKSPACE_ID = HOSTED_DEMO_WORKSPACE_ID;
export const DEMO_WORKSPACE_PASSWORD = 'test-workspace';
export const DEMO_WORKSPACE_PATH = 'demo/test-workspace.chaingraph';

/** Loads the demo file from this site and decrypts it with the public demo password. */
export async function loadDemoWorkspace(
  persistence: Pick<WorkspacePersistence, 'readFile'>,
  signal?: AbortSignal,
  fetchFile: typeof fetch = fetch,
): Promise<Workspace> {
  const failed = () =>
    new Error('Could not load the demo workspace. Reload the page and try again.');
  const response = await fetchFile(`${import.meta.env.BASE_URL}${DEMO_WORKSPACE_PATH}`, {
    signal,
    cache: 'no-cache',
    credentials: 'same-origin',
  }).catch(() => {
    signal?.throwIfAborted();
    throw failed();
  });
  if (!response.ok) throw failed();
  const file = await response.blob();
  if (file.size > MAX_ENCRYPTED_FILE_BYTES) throw failed();
  const data = await persistence.readFile(file, DEMO_WORKSPACE_PASSWORD, signal);
  if (data.id !== DEMO_WORKSPACE_ID) throw failed();
  return data;
}
