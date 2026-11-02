import { ConnectionScanTargetToolbar } from './Selection/ConnectionScanTargetToolbar';
import { GitBranch, List, LoaderCircle, LockKeyhole, Wallet as WalletIcon } from 'lucide-react';
import { SelectionToolbar } from './Selection/SelectionToolbar';
import type { ReactNode } from 'react';

import type { WorkspaceController } from './useWorkspace';
import { GraphWorkbench } from './Workbenches/Graph/GraphWorkbench';
import { WorkspaceToolbar } from './WorkspaceToolbar';
import { WalletWorkbench } from './Workbenches/Wallet/WalletWorkbench';
import { AnalysisWorkbench } from './Workbenches/Analysis/AnalysisWorkbench';
import { ProvenanceWorkbench } from './Workbenches/Wallet/Provenance/ProvenanceWorkbench';
import { FlowQuickLabel } from './Workbenches/Wallet/Provenance/ProvenanceQuickLabel';
import { TradesWorkbench } from './Workbenches/Trades/TradesWorkbench';
import { WalletScanPanel, showsScanPanel } from './Workbenches/Wallet/WalletScanPanel';

export function Workspace({
  workspace,
  connectionNotice,
}: {
  workspace: WorkspaceController;
  connectionNotice?: ReactNode;
}) {
  const {
    shownWorkbench,
    workbench,
    tour,
    activeWorkspace,
    history,
    annotations,
    setNotice,
    workspaces,
    operation: workspaceOperation,
  } = workspace;
  const operation = workspaceOperation.status;
  const lookup = workspace.graph.lookup;
  const {
    mobile: shownMobilePanel,
    setMobilePanel,
    right: { tab: shownRightTab },
  } = workspace.graph.panels;
  const { scanTargets: connectionScanTargets } = workspace.graph;
  const { batch: selection } = workspace.selection;
  const { visibleSelectionCount, matchingScope, graphFiltering, visibleGraph } =
    workspace.graph.projection;
  const { backgroundHistoryLoad: backgroundAddressHistoryLoad } = workspace.graph.address;
  const { setEntityHidden, prepareIsolation, updateFilters } = workspace.graph.actions;
  const { scan, refresh: walletRefresh } = workspace.wallet.discovery;
  // A single wallet refresh reports in the status bar; larger scans have their own panel.
  const singleScan =
    scan.run && !scan.run.finished && !showsScanPanel(scan.run) ? scan.run : undefined;

  if (!activeWorkspace) return null;
  return (
    <>
      <WorkspaceToolbar workspace={workspace} />
      {lookup.error && (
        <div className="lookup-error" id="lookup-error" role="alert">
          {lookup.error}
        </div>
      )}
      <div className="mobile-switch" hidden={shownWorkbench !== 'graph'}>
        <button
          className={shownMobilePanel === 'left' ? 'active' : ''}
          onClick={() => setMobilePanel('left')}
        >
          <WalletIcon size={15} />
          Browse
        </button>
        <button
          className={shownMobilePanel === 'graph' ? 'active' : ''}
          onClick={() => setMobilePanel('graph')}
        >
          <GitBranch size={15} />
          Graph
        </button>
        <button
          className={shownMobilePanel === 'right' ? 'active' : ''}
          onClick={() => setMobilePanel('right')}
        >
          <List size={15} />
          {shownRightTab === 'scan'
            ? 'Scan'
            : shownRightTab === 'addresses'
              ? 'Addresses'
              : shownRightTab === 'transactions'
                ? 'Transactions'
                : shownRightTab === 'utxos'
                  ? 'UTXOs'
                  : 'Inspector'}
        </button>
      </div>
      <GraphWorkbench
        workspace={workspace}
        flowSidebarPanel={(panel) => <FlowQuickLabel workspace={workspace} {...panel} />}
      />
      <WalletWorkbench workspace={workspace} />
      <AnalysisWorkbench workspace={workspace} />
      <ProvenanceWorkbench workspace={workspace} />
      <TradesWorkbench workspace={workspace} />
      <SelectionToolbar
        active={workbench === 'graph' && !tour.step && !connectionScanTargets.picking}
        workspace={activeWorkspace}
        selection={selection}
        visibleSelectedCount={visibleSelectionCount}
        hiddenSelectedCount={selection.count - visibleSelectionCount}
        matching={matchingScope}
        matchingPending={graphFiltering}
        onApply={annotations.applyBatch}
        undoToken={history.token}
        undoDescription={history.undoDescription}
        onSetHidden={setEntityHidden}
        onIsolate={(ids) => {
          prepareIsolation(ids);
          updateFilters({ includeIds: ids, preserveContext: true });
          setMobilePanel('graph');
          setNotice(
            `Isolated ${ids.length.toLocaleString()} selected entities. Clear the isolation filter in Entities to list them all again.`,
          );
        }}
        onUndo={() => history.undo()}
      />
      {connectionScanTargets.picking && connectionScanTargets.draft && (
        <ConnectionScanTargetToolbar
          ids={connectionScanTargets.draft.ids}
          onRemove={connectionScanTargets.toggle}
          onDone={() => connectionScanTargets.finish(true)}
          onCancel={() => connectionScanTargets.finish(false)}
          {...connectionScanTargets.preview}
        />
      )}
      <WalletScanPanel scan={scan} wallets={activeWorkspace.wallets.definitions} />
      <footer className={`statusbar${connectionNotice ? ' has-connection-notice' : ''}`}>
        <span>
          {operation ? (
            <>
              <LoaderCircle className="spin" size={13} />
              {operation}
              <button onClick={() => workspaceOperation.cancel()}>Cancel</button>
            </>
          ) : singleScan && walletRefresh.loading ? (
            <>
              <LoaderCircle className="spin" size={13} />
              {walletRefresh.message}
              {singleScan.kind === 'refresh' && <button onClick={scan.cancel}>Cancel</button>}
            </>
          ) : backgroundAddressHistoryLoad ? (
            <>
              <LoaderCircle className="spin" size={13} />
              {backgroundAddressHistoryLoad.phase === 'history'
                ? 'Checking address history…'
                : backgroundAddressHistoryLoad.phase === 'details'
                  ? `Loading address history ${backgroundAddressHistoryLoad.done}/${backgroundAddressHistoryLoad.total}`
                  : 'Checking address balance…'}
            </>
          ) : (
            <>
              <span className="status-dot" />
              <span data-testid="entity-count">
                {visibleGraph.nodes.length.toLocaleString()}{' '}
                {visibleGraph.nodes.length === 1 ? 'entity' : 'entities'}
              </span>
              <span className="status-separator">/</span>
              {Object.keys(activeWorkspace.chainData.transactions).length.toLocaleString()}{' '}
              {Object.keys(activeWorkspace.chainData.transactions).length === 1
                ? 'transaction'
                : 'transactions'}
            </>
          )}
        </span>
        {connectionNotice}
        <span className="save-status">
          <LockKeyhole size={12} />
          {workspaces.storageError
            ? 'Save failed'
            : workspaces.saving
              ? 'Encrypting…'
              : workspaces.active?.revision === workspaces.active?.savedRevision
                ? 'Encrypted · saved'
                : 'Unsaved changes'}
        </span>
      </footer>
    </>
  );
}
