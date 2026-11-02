import type { Network } from '../Bitcoin';
import { CURRENT_WORKSPACE_VERSION, type Workspace } from './workspace';

/** Creates a new live workspace. Persistence only encodes it after the user edits or saves it. */
export function createWorkspace(name: string, network: Network): Workspace {
  return {
    version: CURRENT_WORKSPACE_VERSION,
    id: crypto.randomUUID(),
    name,
    network,
    createdAt: new Date().toISOString(),
    demo: false,
    view: { showAddresses: false, graphNodeIds: [] },
    wallets: { definitions: [] },
    chainData: { transactions: {}, watchedAddresses: [] },
    annotations: { entities: {} },
    analysis: { findings: [] },
  };
}
