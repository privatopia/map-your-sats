import { ConnectionScanTargetToolbar } from './Selection/ConnectionScanTargetToolbar';
import { GitBranch, List, LoaderCircle, Wallet as WalletIcon } from 'lucide-react';
import { SelectionToolbar } from './Selection/SelectionToolbar';
import { useState, type ReactNode } from 'react';
import { useTranslation } from '../i18n';
import { WorkspaceActivity, WorkspaceCounts, WorkspaceSaveStatus } from './WorkspaceStatus';
import type { HoldingLocation } from '../../Core/Workspace/Trades/holdingsByLocation';
import { HoldingsView } from './Workbenches/Trades/HoldingsView';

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
  const t = useTranslation();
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

  const [locationRequest, setLocationRequest] = useState<
    Pick<HoldingLocation, 'id' | 'kind'> & { workspaceId: string; revision: number }
  >();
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
          {t('Browse')}
        </button>
        <button
          className={shownMobilePanel === 'graph' ? 'active' : ''}
          onClick={() => setMobilePanel('graph')}
        >
          <GitBranch size={15} />
          {t('Graph')}
        </button>
        <button
          className={shownMobilePanel === 'right' ? 'active' : ''}
          onClick={() => setMobilePanel('right')}
        >
          <List size={15} />
          {t(
            shownRightTab === 'scan'
              ? 'Scan'
              : shownRightTab === 'addresses'
                ? 'Addresses'
                : shownRightTab === 'transactions'
                  ? 'Transactions'
                  : shownRightTab === 'utxos'
                    ? 'UTXOs'
                    : 'Inspector',
          )}
        </button>
      </div>
      <div className="workspace-with-holdings">
        <div className="workspace-workbenches">
          <GraphWorkbench
            workspace={workspace}
            location={
              locationRequest?.workspaceId === activeWorkspace.id ? locationRequest : undefined
            }
            flowSidebarPanel={(panel) => <FlowQuickLabel workspace={workspace} {...panel} />}
          />
          <WalletWorkbench workspace={workspace} />
          <AnalysisWorkbench workspace={workspace} />
          <ProvenanceWorkbench workspace={workspace} />
          <TradesWorkbench workspace={workspace} />
        </div>
        <HoldingsView
          key={activeWorkspace.id}
          workspace={activeWorkspace}
          onLocationSelected={(location) => {
            setLocationRequest((previous) => ({
              ...location,
              workspaceId: activeWorkspace.id,
              revision: (previous?.revision ?? 0) + 1,
            }));
            workspace.switchWorkbench('graph');
            setMobilePanel('graph');
          }}
        />
      </div>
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
              <WorkspaceActivity message={operation} />
              <button onClick={() => workspaceOperation.cancel()}>{t('Cancel')}</button>
            </>
          ) : singleScan && walletRefresh.loading ? (
            <>
              <LoaderCircle className="spin" size={13} />
              <WorkspaceActivity message={walletRefresh.message} />
              {singleScan.kind === 'refresh' && (
                <button onClick={scan.cancel}>{t('Cancel')}</button>
              )}
            </>
          ) : backgroundAddressHistoryLoad ? (
            <>
              <LoaderCircle className="spin" size={13} />
              {backgroundAddressHistoryLoad.phase === 'history'
                ? t('Checking address history…')
                : backgroundAddressHistoryLoad.phase === 'details'
                  ? t('Loading address history {done}/{total}', {
                      done: backgroundAddressHistoryLoad.done,
                      total: backgroundAddressHistoryLoad.total,
                    })
                  : t('Checking address balance…')}
            </>
          ) : (
            <WorkspaceCounts
              entities={visibleGraph.nodes.length}
              transactions={Object.keys(activeWorkspace.chainData.transactions).length}
            />
          )}
        </span>
        {connectionNotice}
        <WorkspaceSaveStatus
          failed={Boolean(workspaces.storageError)}
          saving={workspaces.saving}
          saved={workspaces.active?.revision === workspaces.active?.savedRevision}
        />
      </footer>
    </>
  );
}
