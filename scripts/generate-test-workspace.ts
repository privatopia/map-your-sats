import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkspacePersistence } from '../src/Core/Workspace/Persistence';
import { buildTestWorkspace, TEST_WORKSPACE_PASSWORD } from '../tests/fixtures/test-workspace';

/** Default output, ignored by git. */
export const TEST_WORKSPACE_FILE = 'test-data/test-workspace.chaingraph';

/**
 * Encrypt the made-up test workspace exactly as **Export workspace** does. The decrypted
 * document is identical on every run; the file bytes differ because each encryption uses a
 * fresh salt and IV.
 */
export async function exportTestWorkspace(): Promise<string> {
  const { workspace } = buildTestWorkspace();
  const file = await createWorkspacePersistence().exportFile(workspace, TEST_WORKSPACE_PASSWORD);
  return file.contents;
}

async function main() {
  const target = resolve(process.argv[2] ?? TEST_WORKSPACE_FILE);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, await exportTestWorkspace());
  console.info(`Wrote ${target}`);
  console.info(
    `Open it with "Open file" on the Workspaces screen and the password "${TEST_WORKSPACE_PASSWORD}".`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
