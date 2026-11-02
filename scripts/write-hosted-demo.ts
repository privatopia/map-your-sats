import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { HOSTED_DEMO_FILE, HOSTED_OUT_DIR } from './hostedSite';
import { exportTestWorkspace } from './generate-test-workspace';

// Adds the made-up testnet4 test workspace to the hosted build as its public demo. Generated on
// every build from tests/fixtures/test-workspace.ts, so no encrypted binary is committed.
const target = resolve(process.argv[2] ?? HOSTED_OUT_DIR, HOSTED_DEMO_FILE);
await mkdir(dirname(target), { recursive: true });
await writeFile(target, await exportTestWorkspace());
console.info(`Wrote the demo workspace to ${HOSTED_DEMO_FILE}.`);
