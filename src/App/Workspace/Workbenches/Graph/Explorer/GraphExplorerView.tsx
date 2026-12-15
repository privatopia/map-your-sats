import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
} from 'lucide-react';
import type { WorkspaceController } from '../../../useWorkspace';
import { compactHopContext, type HopContext } from './adapter/compactHopContext';
import { compactWorkspaceRecords } from './adapter/compactWorkspaceRecords';
import { BoardOwnership, BoardSelection } from './boardSelection';
import { setAddressOwnership } from '../../../../../Core/Workspace/Annotations/ownWallets';
import { GraphTranslationProvider, TransactionGraphExplorer } from './vendor';
import { useLocale, useTranslation } from '../../../../i18n';
import { readLegendOpen, saveLegendOpen } from './flowLegend';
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
import { FlowLiquidPanel } from './FlowLiquidPanel';
import { liquidLaneId } from './adapter/liquidLanes';
import { AttentionMark } from '../../../../Controls/Display/AttentionMark';
import { usePrivate } from '../../../../privacyMode';
import './explorer-view.css';
import { hasBitcoinWallets } from '../../../../../Core/Workspace/Wallets/walletKinds';

const OUTPUT = /^out:([0-9a-f]{64}):\d+$/;

const LAYOUT_KEY = 'map-your-sats.flow-layout';
function readCompact() {
  try {
    return globalThis.localStorage?.getItem(LAYOUT_KEY) !== 'timeline';
  } catch {
    return true;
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
  onOpenBooking,
  context,
  closeContext,
}: {
  workspace: WorkspaceController;
  context?: HopContext;
  closeContext?: () => void;
  sidebarPanel?: FlowSidebarPanel;
  onOpenBooking?: (id: string) => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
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
  const { fetcher, styleProvider, cachedTransaction, boxes, liquid } =
    useExplorerDataSources(workspace);
  // The black box or Liquid wallet lane whose details are open beside Flow
  const [boxLane, setBoxLane] = useState<string>();
  const openBox = boxes?.find((box) => `box:${box.counterpartyId}` === boxLane);
  const openLiquid = liquid?.find((lane) => liquidLaneId(lane.walletId) === boxLane);
  const liquidNetwork = activeWorkspace?.chainData.liquid?.network;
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
  const lanes = styleProvider?.lanes;
  const paths = workspace.statementPaths?.report?.paths;
  const [compact, setCompact] = useState(readCompact);
  function rememberLayout(next: boolean) {
    if (!next && context) closeContext?.();
    setCompact(next);
    try {
      globalThis.localStorage?.setItem(LAYOUT_KEY, next ? 'compact' : 'timeline');
    } catch {
      // The selection still applies to this session.
    }
  }
  const [legendOpen, setLegendOpen] = useState(readLegendOpen);
  const [unit, setUnit] = useState(readFlowAmountUnit);
  // Privacy mode hides every amount Flow draws; a new formatter redraws them on a switch.
  const mask = usePrivate();
  const formatAmount = useMemo(() => {
    const format = flowAmountFormatter(unit);
    return (sats: number) => mask(format(sats));
  }, [unit, mask]);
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
    (shownWorkbench ?? 'graph') === 'graph' &&
    !!activeWorkspace &&
    (hasBitcoinWallets(activeWorkspace.wallets) || !!activeWorkspace.wallets.liquid?.length);
  const provenance = useWorkspaceProvenance(activeWorkspace, asking);
  const records = useMemo(
    () =>
      activeWorkspace
        ? context
          ? compactHopContext(activeWorkspace, context)
          : compactWorkspaceRecords(activeWorkspace, lanes ?? [], paths, provenance)
        : undefined,
    [activeWorkspace, lanes, paths, provenance, context],
  );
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
  const ownershipEditable =
    !!activeWorkspace &&
    viewOwner === activeWorkspace.id &&
    !lockingWorkspace &&
    !tour.step &&
    !scanTargets.picking;
  // The same edit as the selection toolbar's ownership buttons: one Undo step per answer.
  const decideOwnership = ownershipEditable
    ? (address: string, status: 'confirmed' | 'rejected') => {
        const id = activeWorkspace.id,
          network = activeWorkspace.network;
        workspace.annotations.applyBatch('Address ownership updated', (current) =>
          current.id === id && current.network === network
            ? setAddressOwnership(current, [address], status)
            : current,
        );
      }
    : undefined;
  const capped = roots && roots.total > roots.txids.length;
  const panelsCollapsed = leftCollapsed && rightCollapsed;
  const addDisabledReason = operation.status
    ? t('Wait for the current operation to finish.')
    : undefined;

  let body: ReactNode;
  if (!network)
    body = (
      <div className="graph-explorer-message" role="status">
        <p>{t('Flow is not supported for this network.')}</p>
      </div>
    );
  else if (
    !roots ||
    (!roots.txids.length &&
      !records?.nodes.length &&
      (Object.keys(transactions ?? {}).length > 0 || !styleProvider?.lanes?.length)) ||
    !fetcher
  )
    body = (
      <div className="graph-explorer-message">
        <GitBranch size={28} aria-hidden />
        <p>
          {t(
            'Select a transaction, output or address to follow its flow, or add transactions to the workspace.',
          )}
        </p>
      </div>
    );
  else
    body = (
      <TransactionGraphExplorer
        key={
          context
            ? 'context:' + context.addresses.join('|')
            : roots.txids.length
              ? 'transactions'
              : 'lanes'
        }
        fetcher={fetcher}
        styleProvider={styleProvider}
        network={network}
        rootTxids={context ? [] : roots.txids}
        rootRequest={rootRequest}
        focus={focus}
        compactRecords={records}
        onOpenBooking={onOpenBooking ?? workspace.trades.openBooking}
        initialCompact={!!context || compact}
        onLayoutChange={rememberLayout}
        legendOpen={legendOpen}
        onLegendOpenChange={(open) => {
          setLegendOpen(open);
          saveLegendOpen(open);
        }}
        formatAmount={formatAmount}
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
              title={addDisabledReason ?? t('Save this transaction and list it in Entities')}
              onClick={() => {
                const transaction = cachedTransaction(txid);
                if (transaction) addFetchedTransaction(transaction);
              }}
            >
              <Plus size={13} aria-hidden /> {t('Add to workspace')}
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
            aria-label={t('Previous selection')}
            title={t('Previous selection')}
            disabled={navigation.index <= 0}
            onClick={() => navigateSelection(-1)}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={t('Next selection')}
            title={t('Next selection')}
            disabled={navigation.index >= navigation.ids.length - 1}
            onClick={() => navigateSelection(1)}
          >
            <ArrowRight size={14} />
          </button>
          <div role="group" aria-label={t('Whiteboard mouse mode')}>
            {['Pan', 'Select'].map((mode, i) => (
              <button
                key={mode}
                type="button"
                className={`selection-mode-toggle ${selection.mode === !!i ? 'active' : ''}`}
                aria-pressed={selection.mode === !!i}
                disabled={scanTargets.picking}
                title={t(
                  i
                    ? 'Drag on empty space to select cards. Shift-drag to add.'
                    : 'Drag on empty space to move the board.',
                )}
                onClick={() => selection.setMode(!!i)}
              >
                {t(mode)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`icon-button ${panelsCollapsed ? 'active' : ''}`}
            aria-label={t(panelsCollapsed ? 'Show panels' : 'Hide panels')}
            title={t(
              panelsCollapsed ? 'Show the side panels' : 'Hide side panels to give Flow more room',
            )}
            onClick={toggleSidePanels}
          >
            {panelsCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
          </button>
        </div>
        {attention && (
          <div
            className="graph-explorer-unknowns"
            role="group"
            aria-label={t('Transactions to label')}
          >
            {unknownCount ? (
              <>
                <span className="graph-explorer-unknown-count" role="status">
                  <AttentionMark kind="question" />
                  {t('{count} to label', { count: questionCount.toLocaleString(locale) })}
                  {suggestionCount > 0 && (
                    <span className="graph-explorer-suggestion-count">
                      {' · '}
                      {t(
                        suggestionCount === 1
                          ? '{count} possible own wallet'
                          : '{count} possible own wallets',
                        { count: suggestionCount.toLocaleString(locale) },
                      )}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('Previous unknown')}
                  title={t('Previous unknown (Shift+N)')}
                  onClick={() => goToUnknown(-1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="graph-explorer-next-unknown"
                  title={t('Next unknown (N)')}
                  aria-keyshortcuts="N"
                  onClick={() => goToUnknown(1)}
                >
                  {t('Next unknown')} <ChevronRight size={14} aria-hidden />
                </button>
              </>
            ) : (
              <span className="graph-explorer-note" role="status">
                {t('Nothing left to label')}
              </span>
            )}
          </div>
        )}
        <div className="graph-explorer-unit" role="group" aria-label={t('Amount unit')}>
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
            {t(
              roots.total === 1
                ? 'Showing {count} requested transaction'
                : 'Showing {count} requested transactions',
              { count: roots.total.toLocaleString(locale) },
            )}
            <button
              type="button"
              className="text-button"
              onClick={() => showTransactions([], undefined)}
            >
              {t('Back to selection')}
            </button>
          </span>
        )}
        {capped && (
          <span className="graph-explorer-note" role="status">
            {t(
              roots.source === 'entities'
                ? 'Showing the {shown} newest of {total} transactions listed in Entities'
                : roots.source === 'request'
                  ? 'Showing the {shown} newest of {total} requested transactions'
                  : 'Showing the {shown} newest of {total} transactions of this selection',
              { shown: roots.txids.length, total: roots.total },
            )}
          </span>
        )}
      </div>
      <div className="graph-explorer-body">
        <BoardSelection.Provider value={tour.step || scanTargets.picking ? undefined : selection}>
          <BoardOwnership.Provider value={decideOwnership}>
            <GraphTranslationProvider translate={t} language={locale}>
              {body}
            </GraphTranslationProvider>
          </BoardOwnership.Provider>
        </BoardSelection.Provider>
        {openBox && (
          <FlowBoxPanel
            key={openBox.counterpartyId}
            box={openBox}
            formatAmount={formatAmount}
            onClose={() => setBoxLane(undefined)}
            onOpenProvenance={() => openSection('accounts')}
            onShowTransaction={(txid) => {
              setBrowsedId(undefined);
              showInFlow(`tx:${txid}`);
            }}
          />
        )}
        {openLiquid && liquidNetwork && (
          <FlowLiquidPanel
            key={openLiquid.walletId}
            lane={openLiquid}
            network={liquidNetwork}
            formatAmount={formatAmount}
            onClose={() => setBoxLane(undefined)}
            onOpenWallet={() => workspace.switchWorkbench('wallet', { focus: 'workbench' })}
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
