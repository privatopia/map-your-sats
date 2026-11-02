import { useMemo } from 'react';
import { fetchCurrentUtxo } from '../../../../../../Core/ChainData/utxoStatus';
import { useChainDataReads, useTransactionFetch } from '../../../../TransactionFetchProvider';
import type { Workspace } from '../../../../../../Core/Workspace/workspace';
import { useWorkspaceProvenance } from '../../../../useWorkspaceProvenance';
import { useColorTheme } from '../../../../../useColorTheme';
import { ShownSnapshot } from '../../../../shownSnapshot';
import { createChaingraphFetcher, explorerCacheFor } from './chaingraphFetcher';
import { createProvenanceStyleProvider, provenanceVersion } from './provenanceStyleProvider';

/** Explorer data from the user's own node and styling from the shared provenance snapshot. */
export function useExplorerDataSources(
  // Structural, so the workspace controller can compose the explorer without an import cycle.
  workspaceController: { activeWorkspace?: Workspace; shownWorkbench?: string },
) {
  const workspace = workspaceController.activeWorkspace;
  // Flow stays mounted behind other workbenches; its provenance colours keep the last shown
  // snapshot there instead of deriving provenance again for every accepted edit.
  const shown = (workspaceController.shownWorkbench ?? 'graph') === 'graph';
  const provenanceGate = useMemo(() => new ShownSnapshot<Workspace | undefined>(), []);
  const provenanceWorkspace = useMemo(
    () => provenanceGate.pass(workspace, shown),
    [provenanceGate, workspace, shown],
  );
  const network = workspace?.network;
  const transactions = workspace?.chainData.transactions;
  const visibleTransaction = useTransactionFetch('visible');
  const backgroundTransaction = useTransactionFetch('background');
  const reads = useChainDataReads();
  // One cache per session and network; the read surface changes identity with the session.
  const cache = useMemo(
    () => (network ? explorerCacheFor(reads, network) : undefined),
    [network, reads],
  );
  const fetcher = useMemo(() => {
    if (!network || !transactions || !cache) return undefined;
    const snapshot = { network, chainData: { transactions } };
    return createChaingraphFetcher({
      network,
      cache,
      getWorkspace: () => snapshot,
      reads: reads && {
        transaction: (id, signal, priority) =>
          (priority === 'background' ? backgroundTransaction : visibleTransaction)(
            network,
            id,
            signal,
          ),
        spending: reads.spending,
        addressHistory: reads.addressHistory,
        currentUtxo: (txid, vout, expected, signal) =>
          fetchCurrentUtxo(network, txid, vout, expected, signal),
      },
    });
  }, [network, transactions, cache, reads, visibleTransaction, backgroundTransaction]);
  const provenance = useWorkspaceProvenance(provenanceWorkspace, true);
  const theme = useColorTheme();
  const styleProvider = useMemo(
    () =>
      provenance
        ? createProvenanceStyleProvider(provenance, {
            version: provenanceVersion(provenance),
            theme,
          })
        : undefined,
    [provenance, theme],
  );
  // Transactions the explorer has read this session, for adding one to the workspace.
  const cachedTransaction = useMemo(
    () => (cache ? (txid: string) => cache.peek(txid) : undefined),
    [cache],
  );
  return useMemo(
    () => ({ fetcher, styleProvider, cachedTransaction }),
    [fetcher, styleProvider, cachedTransaction],
  );
}
