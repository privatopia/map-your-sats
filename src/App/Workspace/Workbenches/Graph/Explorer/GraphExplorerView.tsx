import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
} from 'lucide-react';
import type { WorkspaceController } from '../../../useWorkspace';
import { TransactionGraphExplorer } from './vendor';
import {
  flowAmountFormatter,
  readFlowAmountUnit,
  saveFlowAmountUnit,
  type FlowAmountUnit,
} from './flowAmountUnit';
import { useExplorerDataSources } from './adapter/useExplorerDataSources';
import { explorerNetwork } from './explorerNetwork';
import { flowRoots } from './flowRoots';
import { useWorkspaceProvenance } from '../../../useWorkspaceProvenance';
import { provenanceAttention } from '../../../../../Core/Workspace/Provenance/attention';
import { usePossibleOwnWallets } from '../../../usePossibleOwnWallets';
import { adjacentUnknown, flowUnknowns } from './flowUnknowns';
import { FlowOwnWalletSuggestion } from './FlowOwnWalletSuggestion';
import { FlowBoxPanel } from './FlowBoxPanel';
import { AttentionMark } from '../../../../Controls/Display/AttentionMark';
import './explorer-view.css';

const OUTPUT = /^out:([0-9a-f]{64}):\d+$/;
const LEGEND_KEY = 'map-your-sats.flow-legend-open';

/** The legend starts open until the user closes it in this browser. */
function readLegendOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(LEGEND_KEY) !== '0';
  } catch {
    return true;
  }
}

function saveLegendOpen(open: boolean) {
  try {
    globalThis.localStorage?.setItem(LEGEND_KEY, open ? '1' : '0');
  } catch {
    // The choice then lasts only while the legend stays mounted.
  }
}

/** The transaction a selected entity opens in Flow: itself, or an output's creating transaction. */
function focusTxidOf(id: string | undefined): string | undefined {
  if (id?.startsWith('tx:')) return id.slice(3);
  return id ? OUTPUT.exec(id)?.[1] : undefined;
}

/**
 * Host content for the transaction open in Flow's sidebar, such as the quick labels Provenance
 * supplies. It renders nothing when the transaction needs nothing.
 */
export type FlowSidebarPanel = (panel: {
  txid: string;
  /** A new value moves focus to the panel, after its marker or Next unknown opened it. */
  focusKey?: number;
  next: { count: number; onNext: () => void };
}) => ReactNode;

/** Typing in a field, or a shortcut with a modifier, is not a Flow shortcut. */
function isShortcut(event: KeyboardEvent) {
  const target = event.target as HTMLElement;
  return (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !target.isContentEditable &&
    !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
  );
}

/**
 * The Graph workbench's centre: the vendored transaction explorer rooted on the shared
 * selection, fed from the user's own node and coloured by provenance. Browsing never changes the
 * workspace; opening a transaction the workspace holds selects it for the Inspector, and a
 * transaction read from the node can be added explicitly.
 */
export default function GraphExplorerView({
  workspace,
  sidebarPanel,
}: {
  workspace: WorkspaceController;
  sidebarPanel?: FlowSidebarPanel;
}) {
  const {
    activeWorkspace,
    operation,
    shownWorkbench,
    edit,
    setNotice,
    viewOwner,
    workbench,
    lockingWorkspace,
    tour,
  } = workspace;
  const { selected, walletMatches, visibleGraph } = workspace.graph.projection;
  const { focusRequest, roots: requestedRoots, showTransactions } = workspace.graph.flow;
  const { scanTargets } = workspace.graph;
  const { select, selectedId, navigation, batch: selection } = workspace.selection;
  const { navigateSelection, addFetchedTransaction, showInFlow } = workspace.graph.actions;
  const {
    left: { collapsed: leftCollapsed },
    right: { collapsed: rightCollapsed },
    toggleSidePanels,
  } = workspace.graph.panels;
  const { fetcher, styleProvider, cachedTransaction, boxes } = useExplorerDataSources(workspace);
  // The black box lane whose details are open beside Flow
  const [boxLane, setBoxLane] = useState<string>();
  const openBox = boxes?.find((box) => `box:${box.counterpartyId}` === boxLane);
  const { openSection } = workspace.provenance.actions;
  const network = explorerNetwork(activeWorkspace?.network);
  const transactions = activeWorkspace?.chainData.transactions;
  // Requested roots apply while the selection is still the one they came with.
  const requested =
    requestedRoots && requestedRoots.anchorId === selectedId ? requestedRoots.txids : undefined;
  const entityIds = useMemo(() => visibleGraph.nodes.map((node) => node.id), [visibleGraph]);
  const roots = useMemo(
    () =>
      network && transactions
        ? flowRoots({ network, selected, transactions, requested, entityIds, walletMatches })
        : undefined,
    [network, selected, transactions, requested, entityIds, walletMatches],
  );
  // A handoff or another focus request on the current selection focuses it again, even when the
  // roots match. Requested roots refocus on each new request.
  const rootRequest =
    focusRequest && selected && focusRequest.id === selected.id
      ? focusRequest.token
      : requested
        ? requestedRoots?.token
        : undefined;
  // A selection made outside Flow (Entities, Inspector, a handoff) centres Flow on it; opening a
  // node inside Flow selects it without moving the view.
  const [browsedId, setBrowsedId] = useState<string>();
  const [legendOpen] = useState(readLegendOpen);
  const [unit, setUnit] = useState(readFlowAmountUnit);
  const chooseUnit = (next: FlowAmountUnit) => {
    setUnit(next);
    saveFlowAmountUnit(next);
  };
  const focusTxid = selectedId !== browsedId ? focusTxidOf(selectedId) : undefined;
  const focus = focusTxid
    ? {
        txid: focusTxid,
        key: `${selectedId}:${focusRequest?.id === selectedId ? focusRequest?.token : 0}`,
      }
    : undefined;
  // What still needs information: the "?" markers, the counter and Next unknown.
  const asking =
    (shownWorkbench ?? 'graph') === 'graph' && !!activeWorkspace?.wallets.definitions.length;
  const provenance = useWorkspaceProvenance(activeWorkspace, asking);
  const attention = provenance ? provenanceAttention(provenance) : undefined;
  // Undecided possible own wallets are asked about too, at either end of their path
  const possible = usePossibleOwnWallets(activeWorkspace, asking);
  const suggestionCount = possible?.clusters.length ?? 0;
  // The transaction whose quick labels were last opened; a new token focuses its panel.
  const [quick, setQuick] = useState<{ txid: string; token: number }>();
  const openQuick = (txid: string) =>
    setQuick((previous) => ({ txid, token: (previous?.token ?? 0) + 1 }));
  const questionCount = attention?.questions.length ?? 0;
  const unknowns = provenance ? flowUnknowns(provenance, possible) : [];
  const unknownCount = unknowns.length;
  const goToUnknown = (step: 1 | -1) => {
    if (!provenance) return;
    const current = focusTxidOf(selectedId) ?? quick?.txid;
    const txid = adjacentUnknown(provenance, unknowns, current, step);
    if (!txid) return;
    // Selecting it roots Flow on it when it is not shown, then centres and opens it.
    setBrowsedId(undefined);
    showInFlow(`tx:${txid}`);
    openQuick(txid);
  };
  const capped = roots && roots.total > roots.txids.length;
  const panelsCollapsed = leftCollapsed && rightCollapsed;
  const addDisabledReason = operation.status
    ? 'Wait for the current operation to finish.'
    : undefined;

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
          Select a transaction, output or address to follow its flow, or add transactions to the
          workspace.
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
        focus={focus}
        legendOpen={legendOpen}
        onLegendOpenChange={saveLegendOpen}
        formatAmount={flowAmountFormatter(unit)}
        onLaneActivate={setBoxLane}
        onAttention={openQuick}
        sidebarPanel={(txid) => {
          const focusKey = quick?.txid === txid ? quick.token : undefined;
          const cluster = possible?.byTransaction.get(txid);
          const host = sidebarPanel?.({
            txid,
            focusKey: cluster ? undefined : focusKey,
            next: { count: unknownCount, onNext: () => goToUnknown(1) },
          });
          if (!cluster || !activeWorkspace) return host;
          return (
            <>
              <FlowOwnWalletSuggestion
                key={cluster.id}
                cluster={cluster}
                focusKey={focusKey}
                editing={{
                  onChange: (update, group) => edit(update, true, group),
                  onNotice: setNotice,
                  active:
                    viewOwner === activeWorkspace.id &&
                    workbench === 'graph' &&
                    !lockingWorkspace &&
                    !tour.step,
                  busy: !!operation.status,
                }}
              />
              {host}
            </>
          );
        }}
        onSelectTx={(txid) => {
          // Only a transaction the workspace holds can be inspected or picked as a scan target;
          // others stay explorer-only until added.
          if (!activeWorkspace?.chainData.transactions[txid]) return;
          if (scanTargets.picking) select(`tx:${txid}`);
          else {
            setBrowsedId(`tx:${txid}`);
            select(`tx:${txid}`, { admit: false, pickTarget: false });
          }
        }}
        sidebarActions={(txid) =>
          activeWorkspace?.chainData.transactions[txid] || !cachedTransaction?.(txid) ? null : (
            <button
              type="button"
              className="cgx-btn cgx-btn--block"
              disabled={!!addDisabledReason}
              title={addDisabledReason ?? 'Save this transaction and list it in Entities'}
              onClick={() => {
                const transaction = cachedTransaction(txid);
                if (transaction) addFetchedTransaction(transaction);
              }}
            >
              <Plus size={13} aria-hidden /> Add to workspace
            </button>
          )
        }
        className="graph-explorer"
      />
    );

  return (
    <div
      className="graph-explorer-view"
      data-testid="flow-view"
      onKeyDown={(event) => {
        if (event.key.toLowerCase() !== 'n' || !isShortcut(event) || !unknownCount) return;
        event.preventDefault();
        goToUnknown(event.shiftKey ? -1 : 1);
      }}
    >
      <div className="graph-explorer-toolbar">
        <div className="graph-explorer-actions">
          <button
            type="button"
            className="icon-button"
            aria-label="Previous selection"
            title="Previous selection"
            disabled={navigation.index <= 0}
            onClick={() => navigateSelection(-1)}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Next selection"
            title="Next selection"
            disabled={navigation.index >= navigation.ids.length - 1}
            onClick={() => navigateSelection(1)}
          >
            <ArrowRight size={14} />
          </button>
          <button
            type="button"
            className={`selection-mode-toggle ${selection.mode ? 'active' : ''}`}
            aria-pressed={selection.mode}
            title="Choose several entities for batch labels, tags and icons. Ctrl or Cmd click in Entities also toggles an entity."
            disabled={scanTargets.picking}
            onClick={() => selection.setMode(!selection.mode)}
          >
            <CheckSquare size={14} /> Select
          </button>
          <button
            type="button"
            className={`icon-button ${panelsCollapsed ? 'active' : ''}`}
            aria-label={panelsCollapsed ? 'Show panels' : 'Hide panels'}
            title={
              panelsCollapsed ? 'Show the side panels' : 'Hide side panels to give Flow more room'
            }
            onClick={toggleSidePanels}
          >
            {panelsCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
          </button>
        </div>
        {attention && (
          <div className="graph-explorer-unknowns" role="group" aria-label="Transactions to label">
            {unknownCount ? (
              <>
                <span className="graph-explorer-unknown-count" role="status">
                  <AttentionMark kind="question" />
                  {questionCount.toLocaleString()} to label
                  {suggestionCount > 0 && (
                    <span className="graph-explorer-suggestion-count">
                      {' · '}
                      {suggestionCount.toLocaleString()} possible own{' '}
                      {suggestionCount === 1 ? 'wallet' : 'wallets'}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Previous unknown"
                  title="Previous unknown (Shift+N)"
                  onClick={() => goToUnknown(-1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="graph-explorer-next-unknown"
                  title="Next unknown (N)"
                  aria-keyshortcuts="N"
                  onClick={() => goToUnknown(1)}
                >
                  Next unknown <ChevronRight size={14} aria-hidden />
                </button>
              </>
            ) : (
              <span className="graph-explorer-note" role="status">
                Nothing left to label
              </span>
            )}
          </div>
        )}
        <div className="graph-explorer-unit" role="group" aria-label="Amount unit">
          {(['btc', 'sats'] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              aria-pressed={unit === choice}
              onClick={() => chooseUnit(choice)}
            >
              {choice === 'btc' ? 'BTC' : 'sats'}
            </button>
          ))}
        </div>
        {roots?.source === 'request' && (
          <span className="graph-explorer-note" role="status">
            Showing {roots.total.toLocaleString()} requested{' '}
            {roots.total === 1 ? 'transaction' : 'transactions'}
            <button
              type="button"
              className="text-button"
              onClick={() => showTransactions([], undefined)}
            >
              Back to selection
            </button>
          </span>
        )}
        {capped && (
          <span className="graph-explorer-note" role="status">
            Showing the {roots.txids.length} newest of {roots.total}{' '}
            {roots.source === 'entities'
              ? 'transactions listed in Entities'
              : roots.source === 'request'
                ? 'requested transactions'
                : 'transactions of this selection'}
          </span>
        )}
      </div>
      <div className="graph-explorer-body">
        {body}
        {openBox && (
          <FlowBoxPanel
            key={openBox.counterpartyId}
            box={openBox}
            formatAmount={flowAmountFormatter(unit)}
            onClose={() => setBoxLane(undefined)}
            onOpenProvenance={() => openSection('accounts')}
            onShowTransaction={(txid) => {
              setBrowsedId(undefined);
              showInFlow(`tx:${txid}`);
            }}
          />
        )}
      </div>
    </div>
  );
}
