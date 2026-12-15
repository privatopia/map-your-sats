import { useGlobalAddressScan } from './useGlobalAddressScan';
import { useStatementPaths } from './useStatementPaths';
import type { StatementPath } from '../../Core/Workspace/Trades/statementPaths';
import { resolveWalletUtxoObservation } from '../../Core/Workspace/Wallets/WalletUtxos/walletUtxoObservation';
import { useWalletUtxos } from './Wallets/WalletUtxos';
import type { WalletUtxoRecord } from '../../Core/Workspace/Wallets/walletRecords';
import { useFlowInputs } from './Workbenches/Graph/TransactionFlow/useFlowInputs';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useWorkspaceSelection } from './Selection/useWorkspaceSelection';
import { useWorkspaceFilters } from './Workbenches/Graph/Filters/useWorkspaceFilters';
import { useFlowFocus } from './Workbenches/Graph/useFlowFocus';
import type { WorkspaceCore } from './workspaceCore';
import type { GraphHandoff } from './Workbenches/workbenchHandoff';
import { graphPanelsInView, useGraphPanels } from './Workbenches/Graph/useGraphPanels';
import { useEntityRemoval } from './useEntityRemoval';
import { useGraphLookupState } from './Workbenches/Graph/Navigation/useGraphLookupState';
import { useDialogState } from './useDialogState';
import { useWorkspaceHistory } from './useWorkspaceHistory';
import { useAnnotations } from './Annotations/useAnnotations';
import { useConnectionScanTargets } from './Selection/useConnectionScanTargets';
import { setNodesHidden } from './GraphState/visibility';
import { useWorkspaceAnalysis } from './Workbenches/Analysis/useWorkspaceAnalysis';
import type { Wallet } from '../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../Core/Workspace/workspace';

import { useTour } from '../Help/useTour';
import type { useAppState } from '../useAppState';
import type { WorkbenchEntryTarget, WorkbenchMode, WorkbenchSwitchOptions } from './workbenchTypes';
import { download } from '../../Core/Browser/download';
import { isModalOpen } from '../Controls/useDialogFocus';
import { useGraphProjection } from './Workbenches/Graph/useGraphProjection';
import { useAddressEvidence } from './Workbenches/Graph/Address/useAddressEvidence';
import { useAddressNavigation } from './Workbenches/Graph/Address/useAddressNavigation';
import { useGraphExpansion } from './Workbenches/Graph/Navigation/useGraphExpansion';
import { useGraphLookup } from './Workbenches/Graph/Navigation/useGraphLookup';
import { useWorkspaceOperation } from './useWorkspaceOperation';
import { useWalletActivity } from './Workbenches/Wallet/useWalletActivity';
import { usePossibleOwnWalletsDeepSearch } from './usePossibleOwnWalletsDeepSearch';
import { useLiquidWallets } from './Wallets/useLiquidWallets';
import { useWalletKinds } from './Wallets/useWalletKinds';
import { useChainConsent } from '../ChainConsent/useChainConsent';
import { useChainConsentActions, type ConsentedChainAction } from './useChainConsentActions';
import { HOSTED_MODE } from '../../buildMode';
import {
  useWalletNavigationSessions,
  walletNavigationFor,
} from './Workbenches/Wallet/useWalletNavigation';
import { useGraphActions } from './Workbenches/Graph/useGraphActions';
import { createWalletActions } from './Workbenches/Wallet/walletActions';
import { createAnalysisActions } from './Workbenches/Analysis/analysisActions';
import { createProvenanceActions } from './Workbenches/Wallet/Provenance/provenanceActions';
import type { ProvenanceSection } from './Workbenches/Wallet/Provenance/provenanceView';

function resolveWalletUtxoObservationFromEvidence(
  input: WalletUtxoObservationInput | undefined,
  wallet: Pick<Wallet, 'addresses'> | undefined,
  view: { records: WalletUtxoRecord[]; checkedAt: string } | undefined,
  selectedId: string | undefined,
) {
  return resolveWalletUtxoObservation(input, wallet, view, selectedId);
}
type WalletUtxoObservationInput = Pick<Workspace, 'id' | 'network'> & {
  chainData: Pick<Workspace['chainData'], 'transactions'>;
};
type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest] ? Rest : never;
type WorkbenchReturnPoint = {
  workspaceId: string;
  workbench: WorkbenchMode;
  element?: HTMLElement;
};
type WorkbenchEntryRequest = {
  workspaceId: string;
  workbench: WorkbenchMode;
  interaction: NonNullable<WorkbenchSwitchOptions['interaction']>;
  target: WorkbenchEntryTarget;
};

export function useWorkspace(app: ReturnType<typeof useAppState>) {
  const {
    workspaces,
    activeWorkspace,
    fetchScope,
    getUnlockedWorkspace,
    workspaceId,
    networks,
    discoveryError,
    displayNetwork,
    status,
    unsupportedNetwork,
    connected,
    setNotice,
    setNoticeSequence,
    setError,
    activeWorkspaceRef,
  } = app;
  const lookup = useGraphLookupState(activeWorkspace);
  const focusLookup = lookup.focus;
  const workspaceNetwork = activeWorkspace?.network;
  const workspaceTransactions = activeWorkspace?.chainData.transactions;

  const dialogs = useDialogState(activeWorkspace);
  const [viewOwner, setViewOwner] = useState<string>();
  const graphPanels = useGraphPanels({
    workspace: activeWorkspace,
    workspaceId,
    getWorkspace: getUnlockedWorkspace,
  });
  const { setRightTab, setMobilePanel, setPanels } = graphPanels;
  const flowFocus = useFlowFocus(workspaceId);
  const { setFocusRequest } = flowFocus;
  const filters = useWorkspaceFilters();
  const { graph: graphFilters, setGraph: setGraphFilters } = filters;
  const analysis = useWorkspaceAnalysis(workspaces.unlocked);
  const walletNavigationSession = useWalletNavigationSessions(workspaces.unlocked);
  const [lockingWorkspace, setLockingWorkspace] = useState(false);
  const [workbench, setWorkbench] = useState<WorkbenchMode>('graph');
  const [returnWorkbench, setReturnWorkbench] = useState<WorkbenchMode>();
  // A section another workbench asked Provenance to show; the token repeats a request.
  const [provenanceSection, setProvenanceSection] = useState<{
    section: ProvenanceSection;
    token: number;
  }>();
  const graphWorkspaceRef = useRef<HTMLElement>(null);
  const analysisWorkspaceRef = useRef<HTMLElement>(null);
  const walletWorkspaceRef = useRef<HTMLElement>(null);
  const provenanceWorkspaceRef = useRef<HTMLElement>(null);
  const [bookingRequest, setBookingRequest] = useState<{ workspaceId: string; id: string }>();
  const tradesWorkspaceRef = useRef<HTMLElement>(null);
  const returnPoint = useRef<WorkbenchReturnPoint | undefined>(undefined);
  const [workbenchEntry, setWorkbenchEntry] = useState<WorkbenchEntryRequest>();
  const workbenchSection = useCallback(
    (mode: WorkbenchMode) =>
      mode === 'graph'
        ? graphWorkspaceRef.current
        : mode === 'analysis'
          ? analysisWorkspaceRef.current
          : mode === 'provenance'
            ? provenanceWorkspaceRef.current
            : mode === 'trades'
              ? tradesWorkspaceRef.current
              : walletWorkspaceRef.current,
    [
      graphWorkspaceRef,
      analysisWorkspaceRef,
      walletWorkspaceRef,
      provenanceWorkspaceRef,
      tradesWorkspaceRef,
    ],
  );
  // Workspace restores a returning control or focuses a workbench root. Graph resolves
  // its own stage and Inspector entry targets without exposing its DOM to Workspace.
  useLayoutEffect(() => {
    if (
      !workbenchEntry ||
      workbenchEntry.workspaceId !== activeWorkspace?.id ||
      workbenchEntry.workbench !== workbench ||
      workbenchEntry.target === 'stage' ||
      workbenchEntry.target === 'inspector'
    )
      return;
    const section = workbenchSection(workbench);
    const element =
      workbenchEntry.interaction === 'return' ? returnPoint.current?.element : undefined;
    if (
      returnPoint.current?.workspaceId === activeWorkspace.id &&
      returnPoint.current.workbench === workbench &&
      element?.isConnected &&
      section?.contains(element) &&
      !element.matches(':disabled') &&
      element.getClientRects().length
    )
      element.focus({ preventScroll: true });
    else section?.focus({ preventScroll: true });
  }, [activeWorkspace?.id, workbench, workbenchEntry, workbenchSection]);
  const selection = useWorkspaceSelection({
    workspaceId: activeWorkspace?.id,
    currentRef: activeWorkspaceRef,
    sessions: workspaces,
    setGraphFilters,
    revealSelected: graphPanels.revealInspector,
  });
  const {
    selectedId,
    setSelectedId,
    selectedWallet,
    setSelectedWallet,
    select,
    setNavigation,
    prune,
  } = selection;
  const [prefetchDepth, setPrefetchDepth] = useState<0 | 1 | 2>(0);
  const [operation, setOperation] = useState('');
  const active = workspaces.active;
  const edit = useCallback(
    (fn: (data: Workspace) => Workspace, undo = true, group?: string, description?: string) => {
      active?.edit(fn, undo, group, description);
    },
    [active],
  );
  const core: WorkspaceCore = {
    activeWorkspace,
    activeWorkspaceRef,
    workspaceId,
    workspaces,
    edit,
    setNotice,
    setError,
    setOperation,
  };
  const workspaceOperation = useWorkspaceOperation(core);
  const tour = useTour({
    workspaceId: activeWorkspace?.id,
    hasSelection: !!selectedId,
    hasTransactions:
      !!activeWorkspace && Object.keys(activeWorkspace.chainData.transactions).length > 0,
  });
  const tourStep = tour.step;
  // Tour previews never change saved workspace state or selection history.
  const shownWorkbench = tourStep ? (tourStep.view?.workbench ?? 'graph') : workbench;
  const shownPanels = graphPanelsInView(graphPanels.saved, {
    preview: tourStep?.view,
    previewing: !!tourStep,
    hasSelectedWallet: !!activeWorkspace?.wallets.definitions.some(
      (item) => item.id === selectedWallet,
    ),
  });
  const {
    right: { tab: shownRightTab },
  } = shownPanels;
  const savedRightTab = graphPanels.saved.right.tab;
  const connectionScanTargets = useConnectionScanTargets({
    workspaceId: activeWorkspace?.id,
    setPickHandler: selection.setPickHandler,
    canPick:
      shownWorkbench === 'graph' && shownRightTab === 'scan' && !lockingWorkspace && !tourStep,
    onSelectSource: setSelectedId,
    onShowPanel: setMobilePanel,
  });
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
      const current = activeWorkspaceRef.current;
      if (event.key.toLowerCase() === 's' && current) {
        event.preventDefault();
        void workspaces
          .getUnlocked(current.id)
          ?.persist()
          .catch((error) =>
            setError(error instanceof Error ? error.message : 'Encrypted save failed.'),
          );
      } else if (event.key.toLowerCase() === 'k' && current && !isModalOpen()) {
        event.preventDefault();
        focusLookup();
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [workspaces, activeWorkspaceRef, setError, focusLookup]);
  // Graph and Analysis read the entity projection; Wallet and Provenance do not, so a scan
  // running behind them does not rebuild it on every accepted edit.
  const graphProjection = useGraphProjection({
    activeWorkspace,
    shown: shownWorkbench === 'graph' || shownWorkbench === 'analysis',
    graphFilters,
    selectedId,
    selection: selection.batch,
  });
  const { recoveryGraph, recoveryNodesById, selected, live: projectionLive } = graphProjection;
  useEffect(() => {
    // An earlier snapshot is not evidence that a newer selection is gone.
    if (projectionLive) prune(recoveryNodesById);
  }, [recoveryNodesById, prune, projectionLive]);
  const wallet = activeWorkspace?.wallets.definitions.find((x) => x.id === selectedWallet);
  const tx = selected?.txid ? activeWorkspace?.chainData.transactions[selected.txid] : undefined;
  const annotations = useAnnotations({
    current: activeWorkspace,
    sessions: workspaces,
    edit: edit,
    setError,
    setNotice,
    context: {
      walletView: workbench === 'wallet',
      walletId: wallet?.id,
      selectedIds: selection.batch.ids.length
        ? selection.batch.ids
        : selectedId
          ? [selectedId]
          : [],
    },
  });
  const resetWorkspacePresentation = useEffectEvent(() => {
    workspaceOperation.cancel();
    setOperation('');
    setSelectedId(activeWorkspace?.view.selectionId);
    connectionScanTargets.reset();
    setSelectedWallet(
      activeWorkspace?.view.selectedWallet &&
        activeWorkspace.wallets.definitions.some(
          (item) => item.id === activeWorkspace.view.selectedWallet,
        )
        ? activeWorkspace.view.selectedWallet
        : activeWorkspace?.wallets.definitions[0]?.id,
    );
    const savedView = activeWorkspace?.view.workbench;
    setWorkbench(
      savedView === 'transactions' || savedView === 'trace' ? 'graph' : (savedView ?? 'graph'),
    );
    setBookingRequest(undefined);
    setReturnWorkbench(undefined);
    returnPoint.current = undefined;
    setWorkbenchEntry(undefined);
    setLockingWorkspace(false);
    setPrefetchDepth(activeWorkspace?.view.prefetchDepth ?? 0);
    setViewOwner(activeWorkspace?.id);
    setError('');
    setNotice('');
    dialogs.closeAll();
    annotations.closeLabelTransfer();
    lookup.clear();
    lookup.setError('');
    setFocusRequest(undefined);
    filters.hydrate(activeWorkspace?.view.filters);
    setNavigation(
      activeWorkspace?.view.selectionId
        ? { ids: [activeWorkspace.view.selectionId], index: 0 }
        : { ids: [], index: -1 },
    );
  });
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Aborts running work and restores a saved presentation when the workspace changes.
    resetWorkspacePresentation();
  }, [workspaceId]);
  // Hydration has its own owner so a workspace switch never writes the previous
  // presentation into the newly active workspace. Presentation does not consume annotation undo.
  const presentationFilters = filters.persistable(activeWorkspace?.view.filters);
  useEffect(() => {
    if (!workspaceId || viewOwner !== workspaceId) return;
    getUnlockedWorkspace(workspaceId)?.edit((current) => {
      const presentation = {
        selectionId: selectedId,
        selectedWallet,
        filters: presentationFilters,
        workbench: workbench === 'provenance' ? ('wallet' as const) : workbench,
        prefetchDepth,
      };
      // Compare only these UI settings, never the saved graph geometry or membership.
      const unchanged = (Object.keys(presentation) as (keyof typeof presentation)[]).every(
        (key) => JSON.stringify(current.view[key]) === JSON.stringify(presentation[key]),
      );
      return unchanged ? current : { ...current, view: { ...current.view, ...presentation } };
    }, false);
  }, [
    workspaceId,
    viewOwner,
    selectedId,
    selectedWallet,
    presentationFilters,
    workbench,
    prefetchDepth,
    getUnlockedWorkspace,
  ]);
  const entityRemoval = useEntityRemoval({
    activeWorkspace,
    activeWorkspaceRef,
    workspaces,
    workspaceId,
    selectedId,
    setSelectedId,
    clearFocusRequest: () => setFocusRequest(undefined),
    setNotice,
  });
  const canLoadChainData =
    connected &&
    !!activeWorkspace &&
    !!networks?.includes(activeWorkspace.network) &&
    !activeWorkspace.demo;
  const chainDataDisabledReason =
    app.chainDataUnavailableReason ??
    (activeWorkspace?.demo
      ? 'Legacy synthetic workspace. Live lookups are disabled.'
      : unsupportedNetwork
        ? `Backend does not support ${activeWorkspace!.network}.`
        : discoveryError ||
          (!networks
            ? 'Discovering supported networks…'
            : !status
              ? `Checking ${activeWorkspace?.network ?? displayNetwork ?? 'Bitcoin'} connection…`
              : !connected
                ? status.error ||
                  `${activeWorkspace?.network ?? displayNetwork ?? 'Bitcoin'} backend is unavailable.`
                : undefined));
  const canTraceAncestry = canLoadChainData;
  const transactionEvidence = app.chainDataAcquisition;
  const evidenceWallet = wallet ?? activeWorkspace?.wallets.definitions[0];
  const walletDiscovery = useWalletActivity({
    core,
    transactions: transactionEvidence,
    operation: workspaceOperation,
    canLoadChainData,
    automatic: {
      walletId: evidenceWallet?.id,
      ready: canLoadChainData && viewOwner === workspaceId && !lockingWorkspace && !tourStep,
      busy: !!operation,
    },
  });
  const liquid = useLiquidWallets({
    core,
    transactions: transactionEvidence,
    editable: viewOwner === workspaceId && !lockingWorkspace && !tourStep,
    gap: walletDiscovery.gapLimit,
    maxIndex: walletDiscovery.addressesPerBranch,
  });
  const walletKinds = useWalletKinds({
    core,
    transactions: transactionEvidence,
    canLoadChainData,
    editable: viewOwner === workspaceId && !lockingWorkspace && !tourStep,
    gap: walletDiscovery.gapLimit,
    maxIndex: walletDiscovery.addressesPerBranch,
  });
  // Hosted: a chain action in a workspace that is not connected asks for consent first.
  const chainConsent = useChainConsent(workspaces.active);
  const chainActions = useChainConsentActions({
    consent: chainConsent,
    workspaceId,
    canLoadChainData,
    liquidReady: liquid.canScan,
    connectionFailed:
      HOSTED_MODE &&
      !!app.publicChain &&
      ((!!status && !connected) || app.publicProviderState.kind === 'unavailable'),
    run: runConsentedChainAction,
  });
  function runConsentedChainAction(action: ConsentedChainAction) {
    if (action.kind === 'liquid-refresh') return liquid.refresh(action.walletId);
    if (action.kind === 'lookup') return void submitGraphLookup(action.text);
    if (action.kind === 'wallet-kind-refresh') return walletKinds.refresh(action.walletId);
    const target = activeWorkspace?.wallets.definitions.find(
      (entry) => entry.id === action.walletId,
    );
    if (target) void walletDiscovery.run(target);
  }
  /** Hosted, not connected: the Liquid controls ask for consent instead of staying disabled. */
  const liquidWallets = chainActions.needed
    ? {
        ...liquid,
        notConnected: true,
        refresh: (walletId: string) =>
          void chainActions.request({ kind: 'liquid-refresh', walletId }),
      }
    : liquid;
  /** Hosted, not connected: multisig and address-list Refresh ask for consent first. */
  const walletKindsController = chainActions.needed
    ? {
        ...walletKinds,
        notConnected: true,
        refresh: (walletId: string) =>
          void chainActions.request({ kind: 'wallet-kind-refresh', walletId }),
      }
    : walletKinds;
  const possibleOwnWalletSearch = usePossibleOwnWalletsDeepSearch({
    core,
    transactions: transactionEvidence,
    canLoadChainData,
    chainDataDisabledReason,
  });
  const walletUtxos = useWalletUtxos({
    workspace: activeWorkspace,
    wallet: evidenceWallet,
    transactions: transactionEvidence,
    completedCheck: evidenceWallet ? walletDiscovery.coinChecks[evidenceWallet.id] : undefined,
    enabled:
      canLoadChainData &&
      viewOwner === activeWorkspace?.id &&
      !lockingWorkspace &&
      !tourStep &&
      (workbench === 'wallet' || (workbench === 'graph' && savedRightTab === 'utxos')),
  });
  const walletUtxoObservation = useMemo(
    () =>
      resolveWalletUtxoObservationFromEvidence(
        workspaceId && workspaceNetwork && workspaceTransactions
          ? {
              id: workspaceId,
              network: workspaceNetwork,
              chainData: { transactions: workspaceTransactions },
            }
          : undefined,
        evidenceWallet,
        walletUtxos.utxos,
        selectedId,
      ),
    [
      workspaceId,
      workspaceNetwork,
      workspaceTransactions,
      evidenceWallet,
      walletUtxos.utxos,
      selectedId,
    ],
  );
  const addressEvidence = useAddressEvidence({
    core,
    selection,
    transactions: transactionEvidence,
    operation: workspaceOperation,
    selected,
    canLoadChainData,
  });
  const addressNavigation = useAddressNavigation({
    core,
    selection,
    transactions: transactionEvidence,
    operation: workspaceOperation,
    evidence: addressEvidence,
    selected,
    setFocusRequest,
    canLoadChainData,
    revealLookup,
  });
  const graphLookup = useGraphLookup({
    core,
    selection,
    state: lookup,
    transactions: transactionEvidence,
    operation: workspaceOperation,
    addressEvidence,
    canLoadChainData,
    prefetchDepth,
    reveal: revealLookup,
  });
  const graphExpansion = useGraphExpansion({
    core,
    selection,
    transactions: transactionEvidence,
    operation: workspaceOperation,
    setGraphFilters,
    setFocusRequest,
    recoveryGraph,
    canTraceAncestry,
  });
  const graphAddress = {
    history: addressEvidence.addressHistory,
    balance: addressEvidence.addressBalance,
    utxos: addressEvidence.addressUtxos,
    historyLoad: addressEvidence.addressHistoryLoad,
    backgroundHistoryLoad: addressEvidence.backgroundAddressHistoryLoad,
    actions: {
      openHistory: addressNavigation.openAddressHistory,
      loadHistory: addressEvidence.startAddressHistoryLoad,
      refreshBalance: addressEvidence.refreshAddressBalance,
      loadUtxos: addressEvidence.loadAddressUtxos,
      openHistoryTransaction: addressNavigation.openAddressHistoryTransaction,
    },
  };
  const { run } = workspaceOperation;
  const flowInputs = useFlowInputs({
    workspace: activeWorkspace,
    selected,
    enabled: canTraceAncestry && !operation && workbench === 'graph',
    fetch: (id, signal) => transactionEvidence.read.transaction(id, signal, 'visible'),
    update: (id, fn, undo) => workspaces.getUnlocked(id)?.edit(fn, undo),
  });
  function revealLookup(id: string) {
    if (!activeWorkspace) return;
    const address = id.startsWith('addr:') ? id.slice(5) : undefined;
    active?.edit((current) => ({
      ...setNodesHidden(current, [id], false),
      view: {
        ...current.view,
        hiddenNodeIds: current.view.hiddenNodeIds?.filter((hidden) => hidden !== id),
        showAddresses: !!address || current.view.showAddresses,
      },
      chainData: {
        ...current.chainData,
        watchedAddresses: address
          ? [...new Set([...current.chainData.watchedAddresses, address])]
          : current.chainData.watchedAddresses,
      },
    }));
    select(id);
    setGraphFilters({});
    setPanels((current) => ({
      ...current,
      left: { ...current.left, tab: 'entities' },
      mobile: 'graph',
    }));
    setFocusRequest((previous) => ({ id, token: (previous?.token ?? 0) + 1 }));
  }
  async function exportWorkspace() {
    const id = activeWorkspaceRef.current?.id;
    if (!id) return;
    await run(async () => {
      setOperation('Encrypting workspace export…');
      const { name, contents } = await workspaces.exportEncrypted(id);
      download(`${name.replace(/[^a-z0-9_-]/gi, '-')}.chaingraph`, contents);
      setNotice('Encrypted workspace exported. Keep the file and password safe.');
    });
  }
  const history = useWorkspaceHistory({ workspaces });
  const graphActions = useGraphActions({
    core,
    selection,
    projection: graphProjection,
    filters,
    panels: graphPanels,
    flow: flowFocus,
    scanTargets: connectionScanTargets,
    annotations,
    transactions: transactionEvidence,
    operation: workspaceOperation,
  });
  function captureReturnPoint(origin: WorkbenchMode): WorkbenchReturnPoint | undefined {
    if (!activeWorkspace) return;
    const section = workbenchSection(origin);
    const activeElement = document.activeElement;
    return {
      workspaceId: activeWorkspace.id,
      workbench: origin,
      element:
        activeElement instanceof HTMLElement && section?.contains(activeElement)
          ? activeElement
          : undefined,
    };
  }
  function changeWorkbench(
    next: WorkbenchMode,
    options: WorkbenchSwitchOptions = {},
    capturedOrigin?: WorkbenchReturnPoint,
  ) {
    const interaction = options.interaction ?? 'switch';
    if (interaction === 'handoff' && activeWorkspace) {
      const origin =
        capturedOrigin?.workspaceId === activeWorkspace.id
          ? capturedOrigin
          : captureReturnPoint(workbench);
      if (origin && origin.workbench !== next) {
        returnPoint.current = origin;
        setReturnWorkbench(origin.workbench);
      }
    }
    const target =
      options.focus ??
      (interaction === 'handoff'
        ? next === 'graph'
          ? 'stage'
          : 'workbench'
        : interaction === 'return'
          ? 'workbench'
          : undefined);
    setWorkbenchEntry(
      target && activeWorkspace
        ? {
            workspaceId: activeWorkspace.id,
            workbench: next,
            interaction,
            target,
          }
        : undefined,
    );
    setWorkbench(next);
  }
  function switchWorkbench(next: WorkbenchMode, options?: WorkbenchSwitchOptions) {
    changeWorkbench(next, options);
  }
  function workbenchActionSwitch(origin: WorkbenchMode) {
    const capturedOrigin = captureReturnPoint(origin);
    return (next: WorkbenchMode, options?: WorkbenchSwitchOptions) =>
      changeWorkbench(next, options, capturedOrigin);
  }
  async function submitGraphLookup(text: string) {
    // Not loaded here and not connected yet: ask first; after Connect the lookup runs again.
    if (chainActions.needed && !lookup.resolveLoaded(text.trim()))
      if (await chainActions.request({ kind: 'lookup', text })) return false;
    const showGraph = workbenchActionSwitch(workbench);
    const completed = await graphLookup.submit(text);
    if (completed)
      showGraph('graph', { interaction: workbench === 'graph' ? 'switch' : 'handoff' });
    return completed;
  }
  // The factory only creates event handlers; refs are read when an action runs, not during render.
  // oxlint-disable-next-line react/refs
  // What Graph publishes to the other workbenches, assembled once.
  const graphHandoff: GraphHandoff = {
    ...graphActions,
    graph: graphProjection.graph,
    recoveryGraph: graphProjection.recoveryGraph,
    showRecordTab: setRightTab,
    showPanel: setMobilePanel,
    revealEntities: graphPanels.revealEntities,
  };
  const walletCommands = createWalletActions({
    activeWorkspace,
    workspaces,
    setNotice,
    select,
    replaceSelection: selection.batch.replace,
    setSelectionMode: selection.batch.setMode,
    handoff: graphHandoff,
    transactions: transactionEvidence,
    operation: workspaceOperation,
    wallet,
    shownRightTab,
    setGraphFilters,
  });

  const analysisCommands = createAnalysisActions({
    activeWorkspace,
    workspaces,
    setNotice,
    handoff: graphHandoff,
    transactions: transactionEvidence,
    operation: workspaceOperation,
    canLoadChainData,
  });

  function captureCurrent(workspaceId: string) {
    const generation = selection.generation.current;
    return () =>
      activeWorkspaceRef.current?.id === workspaceId && selection.generation.current === generation;
  }
  function walletActionRuntime() {
    return { captureCurrent, switchWorkbench: workbenchActionSwitch('wallet') };
  }
  function analysisActionRuntime() {
    return {
      captureCurrent,
      hasActiveOperation: workspaceOperation.isActive,
      switchWorkbench: workbenchActionSwitch('analysis'),
    };
  }
  const walletActions = {
    openCounterparty: (partyId: string) => {
      if (!activeWorkspace?.counterparties?.definitions.some((party) => party.id === partyId))
        return;
      const targetWallet = wallet ?? activeWorkspace.wallets.definitions[0];
      const session = workspaces.getUnlocked(activeWorkspace.id);
      if (!targetWallet || !session) {
        setNotice('Add a wallet to inspect counterparty activity.');
        switchWorkbench('wallet', { interaction: 'handoff' });
        return;
      }
      walletNavigationFor(
        walletNavigationSession(session.fetchScope),
        targetWallet.id,
        activeWorkspace.view.wallet?.[targetWallet.id],
      ).openCounterparty(partyId);
      selection.invalidate();
      setSelectedWallet(targetWallet.id);
      switchWorkbench('wallet', { interaction: 'handoff' });
    },
    selectWalletRecord: (...args: Tail<Parameters<typeof walletCommands.selectWalletRecord>>) =>
      walletCommands.selectWalletRecord(walletActionRuntime(), ...args),
    openWalletRecord: (...args: Tail<Parameters<typeof walletCommands.openWalletRecord>>) =>
      walletCommands.openWalletRecord(walletActionRuntime(), ...args),
  };
  const provenanceCommands = createProvenanceActions({
    activeWorkspace,
    workspaces,
    handoff: graphHandoff,
  });
  const provenanceActions = {
    openRecord: (...args: Tail<Parameters<typeof provenanceCommands.openRecord>>) =>
      provenanceCommands.openRecord(
        { switchWorkbench: workbenchActionSwitch('provenance') },
        ...args,
      ),
    /** Shows a Provenance section, for example the KYC + noKYC events from a Flow warning. */
    openSection: (section: ProvenanceSection) => {
      setProvenanceSection((previous) => ({ section, token: (previous?.token ?? 0) + 1 }));
      workbenchActionSwitch(workbench)('provenance', { interaction: 'handoff' });
    },
  };
  const analysisActions = {
    showFindingOnGraph: (...args: Tail<Parameters<typeof analysisCommands.showFindingOnGraph>>) =>
      analysisCommands.showFindingOnGraph(analysisActionRuntime(), ...args),
  };

  const search = useStatementPaths(
    activeWorkspace,
    fetchScope,
    canLoadChainData && viewOwner === workspaceId && !lockingWorkspace && !tourStep,
    transactionEvidence,
  );
  const globalScan = useGlobalAddressScan(
    activeWorkspace,
    fetchScope,
    canLoadChainData && viewOwner === workspaceId && !lockingWorkspace && !tourStep,
    transactionEvidence,
    search.report?.paths,
  );
  function openStatementPath(path: StatementPath) {
    if (
      !workspaceId ||
      !search.report?.paths.includes(path) ||
      !fetchScope ||
      fetchScope.closed ||
      workspaces.getUnlocked(workspaceId)?.fetchScope !== fetchScope
    )
      return;
    if (!transactionEvidence.observe.transactions(workspaceId, path.transactions)) return;
    if (graphActions.showOnGraph(path.transactions.map((tx) => 'tx:' + tx.txid))) {
      if (workbench !== 'graph')
        workbenchActionSwitch(workbench)('graph', { interaction: 'handoff' });
    }
  }
  return {
    globalScan,
    statementPaths: {
      ...search,
      open: openStatementPath,
      offlineReason:
        app.chainDataUnavailableReason ??
        (activeWorkspace?.demo
          ? 'Live lookups are disabled in this demo.'
          : unsupportedNetwork
            ? 'This server does not support the workspace network.'
            : discoveryError ||
              (!networks || !status
                ? 'Checking the connection…'
                : status.error || chainDataDisabledReason)),
      recheck:
        !app.chainDataUnavailableReason &&
        !activeWorkspace?.demo &&
        (discoveryError || status?.error)
          ? () => app.setConnectionCheck((n) => n + 1)
          : undefined,
    },
    graph: {
      projection: graphProjection,
      flow: flowFocus,
      panels: { ...graphPanels, ...shownPanels },
      filters,
      actions: graphActions,
      address: graphAddress,
      navigation: graphExpansion,
      lookup: { ...lookup, submit: submitGraphLookup },
      flowInputs,
      scanTargets: connectionScanTargets,
    },
    wallet: {
      selected: wallet,
      navigationSession: walletNavigationSession,
      utxos: walletUtxos,
      utxoObservation: walletUtxoObservation,
      discovery: walletDiscovery,
      sectionRef: walletWorkspaceRef,
      actions: walletActions,
      liquid: liquidWallets,
      kinds: walletKindsController,
      /** Refresh one wallet now, or ask for consent first on a hosted workspace not connected. */
      refresh: (target: Wallet) => {
        if (canLoadChainData) void walletDiscovery.run(target);
        else void chainActions.request({ kind: 'wallet-refresh', walletId: target.id });
      },
    },
    analysis: {
      sessions: analysis.sessions,
      sectionRef: analysisWorkspaceRef,
      actions: analysisActions,
    },
    provenance: {
      sectionRef: provenanceWorkspaceRef,
      actions: provenanceActions,
      sectionRequest: provenanceSection,
      deepSearch: possibleOwnWalletSearch,
    },
    trades: {
      bookingRequest,
      openBooking(id: string) {
        if (!activeWorkspace?.trades?.entries.some((entry) => entry.id === id)) return;
        setBookingRequest({ workspaceId: activeWorkspace.id, id });
        switchWorkbench('trades', { interaction: 'handoff' });
      },
      sectionRef: tradesWorkspaceRef,
      actions: {
        openRecord: (...args: Tail<Parameters<typeof provenanceCommands.openRecord>>) =>
          provenanceCommands.openRecord(
            { switchWorkbench: workbenchActionSwitch('trades') },
            ...args,
          ),
      },
    },
    selection,
    annotations,
    history,
    dialogs,
    activeWorkspace,
    switchWorkbench,
    setNotice,
    setNoticeSequence,
    operation: { ...workspaceOperation, status: operation },
    selectedTransaction: tx,
    canTraceAncestry,
    chainDataDisabledReason,
    /** Hosted: this workspace may connect and is not connected; chain actions ask first. */
    chainConsentNeeded: chainActions.needed,
    /** Hosted: ask for consent after a wallet was added, so its first scan can run. */
    askChainConsent: () => void chainActions.request(),
    /** Offline by design (hosted and not connected, or the demo), not because of a failure. */
    chainDataOffline: HOSTED_MODE && !chainConsent.connected,
    edit,
    canLoadChainData,
    fetchScope,
    shownWorkbench,
    lockingWorkspace,
    activeWorkspaceRef,
    workspaces,
    workbench,
    workbenchEntry,
    viewOwner,
    connected,
    graphWorkspaceRef,
    returnWorkbench,
    prefetchDepth,
    setPrefetchDepth,
    exportWorkspace,
    setLockingWorkspace,
    setError,
    entityRemoval,
    tour,
  };
}
export type WorkspaceController = ReturnType<typeof useWorkspace>;
