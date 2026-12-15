import { GlobalAddressSearch } from './GlobalAddressSearch';
import { HOSTED_MODE } from '../../../../buildMode';
import { scannedHopContext, type HopContext } from './Explorer/adapter/compactHopContext';
import type { AddressNeighborhoods } from '../../../../Core/Workspace/ConnectionScan/addressNeighborhoods';
import { TradeImportAction } from '../Trades/TradeImportAction';
import type { HoldingLocation } from '../../../../Core/Workspace/Trades/holdingsByLocation';
import { StatementAddressList } from './StatementAddressList';
import { useTranslation } from '../../../i18n';
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { GitBranch, LoaderCircle, Plus } from 'lucide-react';
import type { WorkspaceController } from '../../useWorkspace';
import { InspectorPanel } from './InspectorPanel';
import { EntitiesPanel } from './EntitiesPanel';
import type { FlowSidebarPanel } from './Explorer/GraphExplorerView';
import { hasBitcoinWallets } from '../../../../Core/Workspace/Wallets/walletViews';

const GraphExplorerView = lazy(() => import('./Explorer/GraphExplorerView'));

/** Flow in the centre, Entities, Tags and Wallets on the left, Inspector and Scan on the right. */
export function GraphWorkbench({
  workspace,
  flowSidebarPanel,
  location,
}: {
  workspace: WorkspaceController;
  location?: Pick<HoldingLocation, 'kind' | 'id'> & { revision: number };
  /** Content for the transaction open in Flow's sidebar, supplied by another workbench. */
  flowSidebarPanel?: FlowSidebarPanel;
}) {
  const t = useTranslation();
  const {
    activeWorkspace,
    viewOwner,
    dialogs,
    connected,
    shownWorkbench,
    graphWorkspaceRef,
    workbenchEntry,
  } = workspace;
  // A finished connection scan shows its hops on the whiteboard until the user hides them or
  // narrows them. A choice applies only to the report it was made for.
  const report = workspace.globalScan?.report;
  const [hopChoice, setHopChoice] = useState<{
    report: AddressNeighborhoods;
    context?: HopContext;
  }>();
  const automaticContext = useMemo(() => report && scannedHopContext(report), [report]);
  const context = hopChoice && hopChoice.report === report ? hopChoice.context : automaticContext;
  const setHopContext = (value?: HopContext) => {
    if (report) setHopChoice({ report, context: value });
  };
  const [expandedWorkspace, setExpandedWorkspace] = useState<string>();
  type BoardRoute = { view: 'board' | 'list' } | { view: 'booking'; id: string };
  const routes = useRef(new Map<string, BoardRoute>());
  useLayoutEffect(() => {
    routes.current.clear();
  }, [activeWorkspace?.id, workspace.lockingWorkspace]);
  const restoreRoute = useEffectEvent((event: PopStateEvent) => {
    const route = routes.current.get(event.state?.satsBoardEntry);
    if (
      !route ||
      !activeWorkspace ||
      workspace.lockingWorkspace ||
      !['graph', 'trades'].includes(shownWorkbench)
    )
      return;
    if (route.view === 'booking') workspace.trades.openBooking(route.id);
    else {
      setExpandedWorkspace(route.view === 'list' ? activeWorkspace.id : undefined);
      if (shownWorkbench !== 'graph') workspace.switchWorkbench('graph', { interaction: 'return' });
    }
  });
  useEffect(() => {
    const pop = (event: PopStateEvent) => restoreRoute(event);
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  const [lastLocation, setLastLocation] = useState(location);
  if (lastLocation !== location) {
    setLastLocation(location);
    if (location) setExpandedWorkspace(activeWorkspace?.id);
  }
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
  const canEdit =
    viewOwner === activeWorkspace.id && !workspace.lockingWorkspace && !workspace.tour.step;
  const hasLanes = !!(
    activeWorkspace.trades?.venueAccounts?.length ||
    hasBitcoinWallets(activeWorkspace.wallets) ||
    activeWorkspace.wallets.liquid?.length ||
    activeWorkspace.annotations.ownWallets?.some((w) => w.status === 'confirmed')
  );
  const hasStatements = !!(
    location ||
    activeWorkspace.trades?.entries.length ||
    activeWorkspace.trades?.venueAccounts?.length
  );
  const listOnly = emptyWorkspace && hasStatements && !hasLanes;
  const listOpen = expandedWorkspace === activeWorkspace.id || (listOnly && !context);
  function remember(route: BoardRoute) {
    const history = window.history;
    const prior = history.state?.satsBoardEntry;
    const current: BoardRoute = { view: listOpen ? 'list' : 'board' };
    // A reused browser entry may now show a different workspace or a manually reopened board.
    if (!routes.current.has(prior) || routes.current.get(prior)?.view !== current.view) {
      const token = crypto.randomUUID();
      routes.current.set(token, current);
      history.replaceState({ ...history.state, satsBoardEntry: token }, '');
    }
    const token = crypto.randomUUID();
    routes.current.set(token, route);
    history.pushState({ ...history.state, satsBoardEntry: token }, '');
  }
  function openBooking(id: string) {
    remember({ view: 'booking', id });
    workspace.trades.openBooking(id);
  }
  function showList(show: boolean) {
    if (show !== listOpen) remember({ view: show ? 'list' : 'board' });
    setExpandedWorkspace(show ? activeWorkspace?.id : undefined);
  }
  const openTransaction = (id: string) => {
    showList(false);
    workspace.graph.actions.showOnGraph(['tx:' + id]);
  };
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
          {shownWorkbench === 'graph' && !workspace.tour.step && (
            <div className="graph-statement-tools">
              <button
                type="button"
                aria-expanded={listOpen}
                disabled={listOnly}
                onClick={() => showList(!listOpen)}
              >
                {t('Address list')}
              </button>
              {workspace.statementPaths?.hasPair && (
                <button
                  type="button"
                  onClick={() => {
                    showList(true);
                    requestAnimationFrame(() =>
                      graphStageRef.current
                        ?.querySelector('.statement-paths')
                        ?.scrollIntoView?.({ block: 'nearest' }),
                    );
                  }}
                >
                  {t('On-chain paths')}
                  {workspace.statementPaths.report &&
                    ' (' + workspace.statementPaths.report.paths.length + ')'}
                </button>
              )}
              <TradeImportAction
                workspace={activeWorkspace}
                active={canEdit}
                onChange={(update) => workspace.edit(update, true)}
                onNotice={workspace.setNotice}
              />
            </div>
          )}
          {shownWorkbench === 'graph' && canEdit && workspace.globalScan && (
            <GlobalAddressSearch
              key={activeWorkspace.id}
              workspace={workspace}
              context={context}
              show={(value) => {
                setHopContext(value);
                if (value) showList(false);
              }}
            />
          )}
          {shownWorkbench === 'graph' &&
            (listOpen || (!workspace.tour.step && workspace.statementPaths?.hasPair)) && (
              <div className="graph-statement-panel" hidden={!listOpen}>
                <StatementAddressList
                  key={activeWorkspace.id}
                  workspace={activeWorkspace}
                  selection={canEdit ? workspace.selection.batch : undefined}
                  selectedLocation={location}
                  onChange={canEdit ? (update) => workspace.edit(update, true) : undefined}
                  lookup={
                    canEdit
                      ? (address) => {
                          showList(false);
                          void workspace.graph.lookup.submit(address);
                        }
                      : undefined
                  }
                  openBooking={openBooking}
                  openTransaction={openTransaction}
                  pathSearch={
                    workspace.statementPaths && {
                      ...workspace.statementPaths,
                      open(path) {
                        showList(false);
                        workspace.statementPaths.open(path);
                      },
                    }
                  }
                />
              </div>
            )}
          <div className="graph-renderer-region">
            {emptyWorkspace && !hasLanes && !hasStatements && !context ? (
              <div className="graph-empty">
                <div className="graph-empty-mark">
                  <GitBranch size={38} />
                </div>
                <span className="eyebrow">{t('AN OPEN FIELD')}</span>
                <h2>
                  {t('Start with a wallet.')} <br />
                  {t('Or follow a transaction.')}
                </h2>
                <p>
                  {t(
                    'Import a public key or paste a transaction, output, or address above. Expand only the paths that matter to you.',
                  )}
                </p>
                <button onClick={() => dialogs.openAddWallet()} className="primary">
                  <Plus size={16} />
                  {t('Add your first wallet')}
                </button>
                {/* Hosted: the connection notice says why; there is no backend to be offline. */}
                {!connected && !HOSTED_MODE && (
                  <p className="small">
                    {t('Backend offline. You can still work with saved data.')}
                  </p>
                )}
              </div>
            ) : (
              viewOwner === activeWorkspace.id && (
                <Suspense
                  fallback={
                    <div className="graph-empty">
                      <LoaderCircle className="spin" />
                      <p>{t('Loading Flow…')}</p>
                    </div>
                  }
                >
                  <GraphExplorerView
                    key={activeWorkspace.id}
                    workspace={workspace}
                    context={context}
                    closeContext={() => setHopContext(undefined)}
                    onOpenBooking={openBooking}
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
