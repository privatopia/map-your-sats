import { lazy, Suspense, useLayoutEffect, useRef } from 'react';
import { GitBranch, LoaderCircle, Plus } from 'lucide-react';
import type { WorkspaceController } from '../../useWorkspace';
import { InspectorPanel } from './InspectorPanel';
import { EntitiesPanel } from './EntitiesPanel';
import type { FlowSidebarPanel } from './Explorer/GraphExplorerView';

const GraphExplorerView = lazy(() => import('./Explorer/GraphExplorerView'));

/** Flow in the centre, Entities, Tags and Wallets on the left, Inspector and Scan on the right. */
export function GraphWorkbench({
  workspace,
  flowSidebarPanel,
}: {
  workspace: WorkspaceController;
  /** Content for the transaction open in Flow's sidebar, supplied by another workbench. */
  flowSidebarPanel?: FlowSidebarPanel;
}) {
  const {
    activeWorkspace,
    viewOwner,
    dialogs,
    connected,
    shownWorkbench,
    graphWorkspaceRef,
    workbenchEntry,
  } = workspace;
  const graphStageRef = useRef<HTMLElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const entry = workbenchEntry;
    if (
      shownWorkbench !== 'graph' ||
      !entry ||
      entry.workspaceId !== activeWorkspace?.id ||
      entry.workbench !== 'graph' ||
      (entry.target !== 'stage' && entry.target !== 'inspector')
    )
      return;
    const destination = entry.target === 'inspector' ? inspectorRef.current : graphStageRef.current;
    destination?.focus({ preventScroll: true });
  }, [activeWorkspace?.id, shownWorkbench, workbenchEntry]);
  const {
    mobile: shownMobilePanel,
    left: { collapsed: leftPanelCollapsed },
    right: { collapsed: rightPanelCollapsed },
  } = workspace.graph.panels;
  const { selected } = workspace.graph.projection;
  const emptyWorkspace =
    !!activeWorkspace && !selected && !Object.keys(activeWorkspace.chainData.transactions).length;
  if (!activeWorkspace) return null;
  return (
    <main
      hidden={shownWorkbench !== 'graph'}
      ref={graphWorkspaceRef}
      id="main-workspace"
      tabIndex={-1}
      className={`workbench show-${shownMobilePanel} ${leftPanelCollapsed ? 'left-panel-collapsed' : ''} ${rightPanelCollapsed ? 'right-panel-collapsed' : ''}`}
    >
      <EntitiesPanel workspace={workspace} />
      <section
        ref={graphStageRef}
        className="graph-stage"
        data-tour="graph-stage"
        aria-label="Flow"
        tabIndex={-1}
      >
        <div className="graph-stage-content">
          <div className="graph-renderer-region">
            {emptyWorkspace ? (
              <div className="graph-empty">
                <div className="graph-empty-mark">
                  <GitBranch size={38} />
                </div>
                <span className="eyebrow">AN OPEN FIELD</span>
                <h2>
                  Start with a wallet.
                  <br />
                  Or follow a transaction.
                </h2>
                <p>
                  Import a public key or paste a transaction, output, or address above. Expand only
                  the paths that matter to you.
                </p>
                <button onClick={() => dialogs.openAddWallet()} className="primary">
                  <Plus size={16} />
                  Add your first wallet
                </button>
                {!connected && (
                  <p className="small">Backend offline. You can still work with saved data.</p>
                )}
              </div>
            ) : (
              viewOwner === activeWorkspace.id && (
                <Suspense
                  fallback={
                    <div className="graph-empty">
                      <LoaderCircle className="spin" />
                      <p>Loading Flow…</p>
                    </div>
                  }
                >
                  <GraphExplorerView
                    key={activeWorkspace.id}
                    workspace={workspace}
                    sidebarPanel={flowSidebarPanel}
                  />
                </Suspense>
              )
            )}
          </div>
        </div>
      </section>
      <InspectorPanel workspace={workspace} focusRef={inspectorRef} />
    </main>
  );
}
