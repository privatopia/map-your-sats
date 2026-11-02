import {
  graphNavigationTransactionIds,
  prepareGraphNavigation,
  type GraphNavigationOptions,
} from '../graphHandoffNavigation';
import { addGraphNodes, hideGraphNodes } from '../../GraphState/graphMembership';
import type { GraphFilters } from '../../../../Core/Workspace/view';
import { showAllNodes } from '../../GraphState/visibility';
import { promoteInputContext } from '../../../../Core/Workspace/transactionContext';
import { mapLimit, MAX_SCAN_TRANSACTIONS } from '../../../../Core/ChainData/api';

import { transactionReference } from '../../../../Core/Workspace/entityReferences';
import type { Transaction } from '../../../../Core/ChainData';
import { ADDRESS_DISPLAY_NOTICE } from '../../workspaceNotices';

import type { GraphProjection } from './useGraphProjection';
import type { ChainDataAcquisition } from '../../../../Core/Workspace/Session/chainDataAcquisition';
import type { WorkspaceOperation } from '../../useWorkspaceOperation';
import type { WorkspaceCore } from '../../workspaceCore';
import type { WorkspaceSelection } from '../../Selection/useWorkspaceSelection';
import type { ConnectionScanTargets } from '../../Selection/useConnectionScanTargets';
import type { WorkspaceAnnotations } from '../../Annotations/useAnnotations';
import type { WorkspaceFilters } from './Filters/useWorkspaceFilters';
import type { GraphPanels } from './useGraphPanels';
import type { FlowFocus } from './useFlowFocus';
interface Inputs {
  core: WorkspaceCore;
  selection: WorkspaceSelection;
  projection: GraphProjection;
  filters: WorkspaceFilters;
  panels: GraphPanels;
  flow: FlowFocus;
  scanTargets: ConnectionScanTargets;
  annotations: WorkspaceAnnotations;
  transactions: ChainDataAcquisition;
  operation: WorkspaceOperation;
}
export function useGraphActions({
  core,
  selection,
  projection,
  filters,
  panels,
  flow,
  scanTargets,
  annotations,
  transactions,
  operation,
}: Inputs) {
  const {
    activeWorkspace,
    activeWorkspaceRef,
    workspaces,
    edit,
    setNotice,
    setError,
    setOperation,
  } = core;
  const {
    invalidate: invalidateSelection,
    select,
    selectedId,
    setSelectedId,
    navigation,
    setNavigation,
  } = selection;
  const { admittedIds } = projection;
  const { setGraph: setGraphFilters } = filters;
  const { setPanels, setRightTab, setMobilePanel } = panels;
  const { setFocusRequest } = flow;
  const { cancelPicking: cancelScanTargetPicking } = scanTargets;
  const { edit: metadataEdit } = annotations;
  const requestMetadataEdit = metadataEdit.request;
  const { transaction: getTransaction } = transactions.read;
  const { run } = operation;

  const setEntityHidden = (ids: string[], hidden: boolean) => {
    try {
      if (hidden) invalidateSelection();
      edit((current) => (hidden ? hideGraphNodes(current, ids) : addGraphNodes(current, ids)));
      if (hidden) setFocusRequest(undefined);
      if (
        !hidden &&
        !activeWorkspace?.view.showAddresses &&
        ids.some((id) => id.startsWith('addr:'))
      )
        setNotice(ADDRESS_DISPLAY_NOTICE);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Entity visibility could not be updated.');
    }
  };
  const revealGraphNodes = (ids: string[]) => {
    if (!ids.length) return;
    edit((current) => {
      const revealed = addGraphNodes(current, ids);
      return {
        ...revealed,
        view: {
          ...revealed.view,
          showAddresses: revealed.view.showAddresses || ids.some((id) => id.startsWith('addr:')),
        },
      };
    });
    // Explicit Add makes its result visible in the Entities list.
    setGraphFilters({});
  };
  const showAllHidden = () => edit(showAllNodes);
  const editNode = (id: string, target: 'label' | 'tags' | 'icon' = 'label') => {
    setNotice('');
    cancelScanTargetPicking();
    select(id, { pickTarget: false });
    setPanels((current) => ({
      ...current,
      right: { tab: 'inspect', collapsed: false },
      mobile: 'right',
    }));
    requestMetadataEdit(target);
  };
  /** Opens an entity in Flow and centres the explorer on it, adding it back if it was hidden or removed. */
  function showInFlow(id = selectedId) {
    if (!id) return;
    if (!admittedIds.has(id) || activeWorkspace?.view.hiddenNodeIds?.includes(id))
      edit((current) => addGraphNodes(current, [id]));
    if (id !== selectedId) select(id, { pickTarget: false });
    setMobilePanel('graph');
    setFocusRequest((previous) => ({ id, token: (previous?.token ?? 0) + 1 }));
  }
  function navigateSelection(delta: number) {
    const index = navigation.index + delta;
    const id = navigation.ids[index];
    if (!id) return;
    invalidateSelection();
    setNavigation({ ...navigation, index });
    setSelectedId(id);
    setRightTab('inspect');
  }
  function updateFilters(filters: GraphFilters) {
    setGraphFilters(filters);
  }
  function showOnGraph(ids: readonly string[], options: GraphNavigationOptions = {}) {
    const current = workspaces.getUnlocked(activeWorkspaceRef.current?.id ?? '')?.data;
    if (!current) return false;
    const navigation = prepareGraphNavigation(current, ids, options);
    if (!navigation) return false;
    workspaces
      .getUnlocked(current.id)
      ?.edit((latest) => prepareGraphNavigation(latest, ids, options)!.workspace, false);
    select(navigation.selectedId, { pickTarget: false });
    setGraphFilters(navigation.filters);
    // Several transactions root Flow on all of them; one is opened and centred.
    const txids = graphNavigationTransactionIds(navigation.ids);
    if (txids.length > 1) flow.showTransactions(txids, navigation.selectedId);
    setFocusRequest((previous) => ({
      id: navigation.selectedId,
      token: (previous?.token ?? 0) + 1,
    }));
    setMobilePanel('graph');
    return true;
  }
  async function loadGraphTransactions(ids: readonly string[], signal: AbortSignal) {
    const current = workspaces.getUnlocked(activeWorkspace?.id ?? '')?.data;
    if (!current) return [];
    const missing = graphNavigationTransactionIds(ids).filter(
      (id) => !current.chainData.transactions[id],
    );
    if (missing.length > MAX_SCAN_TRANSACTIONS)
      throw new Error('Select at most 500 missing transactions to show on graph at once.');
    if (missing.length) setOperation('Loading graph selection…');
    return mapLimit(missing, 4, (id) => getTransaction(id, signal));
  }
  function prepareIsolation(ids: string[]) {
    const transactionIds = [
      ...new Set(
        ids.flatMap((nodeId) => {
          const match = /^(?:tx|out):([0-9a-f]{64})/.exec(nodeId);
          return match ? [match[1]] : [];
        }),
      ),
    ];
    edit((current) => {
      const admitted = addGraphNodes(promoteInputContext(current, transactionIds), ids);
      return {
        ...admitted,
        view: {
          ...admitted.view,
          showAddresses:
            ids.some((nodeId) => nodeId.startsWith('addr:')) || current.view.showAddresses,
        },
      };
    }, false);
  }
  function resetGraphFilters() {
    updateFilters({});
  }
  /**
   * Adds a transaction Flow fetched from the node: it is recorded as an observation (kept on
   * Undo, like other loaded evidence) and admitted to the workspace entities as one Undo step.
   */
  function addFetchedTransaction(transaction: Transaction) {
    const owner = activeWorkspaceRef.current?.id;
    if (!owner) return false;
    const id = transactionReference(transaction.txid);
    if (!transactions.observe.transactions(owner, [transaction])) return false;
    edit((current) => addGraphNodes(current, [id]), true, undefined, 'Add transaction');
    select(id, { pickTarget: false });
    return true;
  }
  function refreshTransaction(transactionId: string | undefined) {
    if (!activeWorkspace || !transactionId) return;
    void run(async (signal) => {
      await transactions.observe.refreshTransaction(transactionId, signal);
    });
  }
  return {
    setEntityHidden,
    revealGraphNodes,
    showAllHidden,
    editNode,
    showInFlow,
    navigateSelection,
    updateFilters,
    showOnGraph,
    addFetchedTransaction,
    loadGraphTransactions,
    prepareIsolation,
    resetGraphFilters,
    refreshTransaction,
  };
}

/** Workspace entity membership, visibility, filters and Flow navigation. */
export type GraphActions = ReturnType<typeof useGraphActions>;
