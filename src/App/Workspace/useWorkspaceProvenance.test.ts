import { expect, it } from 'vitest';
import { provenancePerformanceWorkspace } from '../../../tests/fixtures/provenance-performance';
import { workspaceProvenance } from './useWorkspaceProvenance';

it('reuses derived provenance across refresh dates and coin checks it does not read', () => {
  const workspace = provenancePerformanceWorkspace(400);
  const first = workspaceProvenance(workspace);
  const [wallet] = workspace.wallets.definitions;
  // A quiet refresh replaces the wallet object with new dates but the same addresses.
  const refreshed = {
    ...workspace,
    wallets: {
      ...workspace.wallets,
      definitions: workspace.wallets.definitions.map((entry) =>
        entry === wallet
          ? {
              ...entry,
              scannedAt: '2026-11-02T10:00:00.000Z',
              refreshedAt: '2026-11-02T10:00:00.000Z',
            }
          : entry,
      ),
    },
  };
  expect(workspaceProvenance(refreshed)).toBe(first);
  // A coin check of an address outside every wallet is not read by provenance.
  const outside = {
    ...refreshed,
    chainData: {
      ...refreshed.chainData,
      addressUtxos: {
        ...refreshed.chainData.addressUtxos,
        bc1qnotawalletaddressxxxxxxxxxxxxxxxxxxxxxx: {
          network: 'mainnet' as const,
          checkedAt: '2026-11-02T10:00:00.000Z',
          utxos: [],
        },
      },
    },
  };
  expect(workspaceProvenance(outside)).toBe(first);
  // A changed coin set at a wallet address is read, so it derives again.
  const walletCoins = {
    ...outside,
    chainData: {
      ...outside.chainData,
      addressUtxos: {
        ...outside.chainData.addressUtxos,
        [wallet.addresses[0].address]: {
          network: 'mainnet' as const,
          checkedAt: '2026-11-02T10:00:00.000Z',
          utxos: [],
        },
      },
    },
  };
  expect(workspaceProvenance(walletCoins)).not.toBe(first);
});
