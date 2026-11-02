import { useMemo, type ReactNode } from 'react';
import { GitBranch } from 'lucide-react';
import type { WorkspaceController } from '../../../useWorkspace';
import { TransactionGraphExplorer } from './vendor';
import { useExplorerDataSources } from './adapter/useExplorerDataSources';
import { explorerNetwork } from './explorerNetwork';
import { flowRoots } from './flowRoots';
import './explorer-view.css';

/**
 * The Graph workbench's Flow view: the vendored transaction explorer rooted on the shared
 * selection, fed from the user's own node and coloured by provenance. Browsing never changes the
 * workspace; opening a transaction the workspace holds selects it for the Inspector.
 */
export default function GraphExplorerView({
  workspace,
  viewSwitch,
}: {
  workspace: WorkspaceController;
  viewSwitch: ReactNode;
}) {
  const { activeWorkspace } = workspace;
  const { selected, walletMatches } = workspace.graph.projection;
  const { focusRequest } = workspace.graph.canvas;
  const { select } = workspace.selection;
  const { fetcher, styleProvider } = useExplorerDataSources(workspace);
  const network = explorerNetwork(activeWorkspace?.network);
  const transactions = activeWorkspace?.chainData.transactions;
  const graphNodeIds = activeWorkspace?.view.graphNodeIds;
  const roots = useMemo(
    () =>
      network && transactions
        ? flowRoots({ network, selected, transactions, graphNodeIds, walletMatches })
        : undefined,
    [network, selected, transactions, graphNodeIds, walletMatches],
  );
  // A handoff or Center on the current selection focuses it again, even when the roots match.
  const rootRequest =
    focusRequest && selected && focusRequest.id === selected.id ? focusRequest.token : undefined;
  const capped = roots && roots.total > roots.txids.length;

  let body: ReactNode;
  if (!network)
    body = (
      <div className="graph-explorer-message" role="status">
        <p>Flow is not supported for this network.</p>
      </div>
    );
  else if (!roots?.txids.length || !fetcher)
    body = (
      <div className="graph-explorer-message">
        <GitBranch size={28} aria-hidden />
        <p>
          Select a transaction, output or address to follow its flow, or add wallet transactions to
          the graph.
        </p>
      </div>
    );
  else
    body = (
      <TransactionGraphExplorer
        fetcher={fetcher}
        styleProvider={styleProvider}
        network={network}
        rootTxids={roots.txids}
        rootRequest={rootRequest}
        onSelectTx={(txid) => {
          // Only a transaction the workspace holds can be inspected; others stay explorer-only.
          if (activeWorkspace?.chainData.transactions[txid])
            select(`tx:${txid}`, { admit: false, pickTarget: false, preserveCamera: true });
        }}
        className="graph-explorer"
      />
    );

  return (
    <div className="graph-explorer-view">
      <div className="graph-explorer-toolbar">
        {viewSwitch}
        {capped && (
          <span className="graph-explorer-note" role="status">
            Showing the {roots.txids.length} newest of {roots.total}{' '}
            {roots.source === 'graph'
              ? 'wallet transactions on the graph'
              : 'transactions of this selection'}
          </span>
        )}
      </div>
      <div className="graph-explorer-body">{body}</div>
    </div>
  );
}
