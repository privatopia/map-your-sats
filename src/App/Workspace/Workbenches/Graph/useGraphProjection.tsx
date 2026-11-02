import {
  type GraphProjectionFilters,
  filterGraph,
  buildGraphFilterIndex,
  intersectIds,
  matchingWalletFilterNodeIds,
} from './Filters/graphFilters';
import { indexScanNeighbours } from './ConnectionScan/connectionScanNeighbours';
import { EMPTY_GRAPH_ANNOTATIONS, GraphMetadataProjection } from './graphMetadata';
import { indexLoadedSpenders } from './loadedSpenders';
import {
  projectGraphMembership,
  projectGraphAddresses,
  fullGraphMembershipEvidence,
} from '../../GraphState/graphMembership';
import { EntityBadges } from '../../../Controls/Metadata/EntityBadges';
import { buildWalletMatches } from '../../../../Core/Workspace/Wallets/walletMatches';
import { tagNodeIds, buildTagIndex } from '../../Annotations/tagProjection';
import { useCallback, useDeferredValue, useMemo } from 'react';

import { describeMatchScope } from './Filters/filterPresentation';
import type { GraphFilters } from '../../../../Core/Workspace/view';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { useEntitySelection } from '../../Selection/useEntitySelection';
import type { GraphEvidenceWorkspace } from '../../GraphState/graphEvidence';
import { omitAmountOrphans } from './smallAmounts';
import type { GraphData } from '../../GraphState/types';
import { walletEvidenceChanged } from '../../../../Core/Workspace/Wallets/walletActivity';
import type { Wallet } from '../../../../Core/Workspace/Wallets/wallets';

/**
 * The workspace snapshot the projection reads. While no view shows it, the projection keeps
 * the last shown snapshot of the same workspace instead of rebuilding on every edit; it
 * catches up once when shown again. Pass-through on every call while shown.
 */
class ShownSnapshot<T extends { id: string } | undefined> {
  private last: T | undefined;
  pass(value: T, shown: boolean): T {
    if (shown || !this.last || this.last.id !== value?.id) this.last = value;
    return this.last as T;
  }
}

/** The previous definitions while only refresh dates or queues changed, so wallet matching
 * keys on the addresses and names it reads rather than on every refresh. */
class WalletEvidence {
  private last: Wallet[] | undefined;
  pass(value: Wallet[] | undefined): Wallet[] | undefined {
    if (!value || !this.last || walletEvidenceChanged(this.last, value)) this.last = value;
    return this.last;
  }
}

type GraphEvidenceInput = Omit<GraphEvidenceWorkspace, 'annotations' | 'view'>;
function completeGraphFromEvidence(input: GraphEvidenceInput | undefined): GraphData {
  if (!input) return { nodes: [], links: [] };
  return fullGraphMembershipEvidence({
    ...input,
    annotations: { entities: EMPTY_GRAPH_ANNOTATIONS },
    view: {
      showAddresses: true,
      inputContext: undefined,
    },
  });
}
type WalletMatchInput = Pick<Workspace, 'network'> & {
  chainData: Pick<Workspace['chainData'], 'transactions'>;
  wallets: Pick<Workspace['wallets'], 'definitions'>;
};
function walletMatchesFromEvidence(input: WalletMatchInput | undefined, graph: GraphData) {
  return input ? buildWalletMatches(input, graph.nodes) : new Map();
}
function tagIndexFromTags(tags: Workspace['annotations']['tags'], graph: GraphData) {
  return buildTagIndex({ annotations: { tags: tags } }, graph);
}
function membershipFilters(
  source: GraphData,
  sourceMatches: ReadonlyMap<string, { walletIds: string[] }>,
  sourceTags: ReadonlyMap<string, unknown>,
  filters: GraphFilters,
  tags: Workspace['annotations']['tags'],
): GraphProjectionFilters {
  const includes: (string[] | undefined)[] = [filters.includeIds];
  const excludes: string[] = [];
  includes.push(matchingWalletFilterNodeIds(filters, sourceMatches));
  if (filters.walletMatch === 'matched') includes.push([...sourceMatches.keys()]);
  else if (filters.walletMatch === 'unmatched') excludes.push(...sourceMatches.keys());
  if (filters.tagId) {
    const tag = tags?.find((entry) => entry.id === filters.tagId);
    includes.push(tag ? tagNodeIds(tag, source) : []);
  }
  if (filters.tagState === 'tagged') includes.push([...sourceTags.keys()]);
  else if (filters.tagState === 'untagged') excludes.push(...sourceTags.keys());
  const includeIds = intersectIds(includes);
  return includeIds || excludes.length
    ? { ...filters, includeIds, excludeIds: excludes.length ? excludes : undefined }
    : filters;
}
import type { AppState } from '../../../useAppState';
interface Inputs {
  activeWorkspace: AppState['activeWorkspace'];
  /** False while no shown view reads the projection; it then keeps its last snapshot. */
  shown?: boolean;
  graphFilters: GraphFilters;
  selectedId: string | undefined;
  selection: ReturnType<typeof useEntitySelection>;
}
/**
 * Workspace entities: the explicitly added transactions, outputs and addresses
 * (`view.graphNodeIds`), with the filters and manual hiding applied. They feed the Entities
 * list, Flow's default roots and the connection scan target scopes.
 */
export function useGraphProjection({
  activeWorkspace: currentWorkspace,
  shown = true,
  graphFilters,
  selectedId,
  selection,
}: Inputs) {
  const snapshot = useMemo(() => new ShownSnapshot<AppState['activeWorkspace']>(), []);
  const activeWorkspace = useMemo(
    () => snapshot.pass(currentWorkspace, shown),
    [snapshot, currentWorkspace, shown],
  );
  const live = activeWorkspace === currentWorkspace;
  const walletEvidence = useMemo(() => new WalletEvidence(), []);
  const workspaceNetwork = activeWorkspace?.network;
  const workspaceTransactions = activeWorkspace?.chainData.transactions;
  const workspaceFindings = activeWorkspace?.analysis.findings;
  const workspaceAnnotations = activeWorkspace?.annotations.entities;
  const workspaceTags = activeWorkspace?.annotations.tags;
  const allWallets = activeWorkspace?.wallets.definitions;
  const workspaceWallets = useMemo(
    () => walletEvidence.pass(allWallets),
    [walletEvidence, allWallets],
  );
  const workspaceWatchedAddresses = activeWorkspace?.chainData.watchedAddresses;
  const workspaceAddressBalances = activeWorkspace?.chainData.addressBalances;
  // Controls commit first; expensive list projection can yield to newer input.
  const filterRequest = useMemo(
    () => ({
      workspaceId: activeWorkspace?.id,
      filters: graphFilters,
      showAddresses: activeWorkspace?.view.showAddresses ?? false,
    }),
    [activeWorkspace?.id, graphFilters, activeWorkspace?.view.showAddresses],
  );
  const deferredFilterRequest = useDeferredValue(filterRequest);
  const appliedFilterRequest =
    deferredFilterRequest.workspaceId === activeWorkspace?.id
      ? deferredFilterRequest
      : filterRequest;
  const appliedGraphFilters = appliedFilterRequest.filters;
  const graphFiltering = appliedFilterRequest !== filterRequest;
  // Topology and chain indexes do not depend on human labels, icons or bookmarks.
  const graphEvidenceInput = useMemo<GraphEvidenceInput | undefined>(() => {
    if (
      !workspaceNetwork ||
      !workspaceTransactions ||
      !workspaceFindings ||
      !workspaceWatchedAddresses
    )
      return undefined;
    return {
      network: workspaceNetwork,
      chainData: {
        transactions: workspaceTransactions,
        addressBalances: workspaceAddressBalances,
        watchedAddresses: workspaceWatchedAddresses,
      },
      analysis: { findings: workspaceFindings },
    };
  }, [
    workspaceNetwork,
    workspaceTransactions,
    workspaceFindings,
    workspaceWatchedAddresses,
    workspaceAddressBalances,
  ]);
  const completeGraph = useMemo(
    () => completeGraphFromEvidence(graphEvidenceInput),
    [graphEvidenceInput],
  );
  const graphWithoutAddresses = useMemo(
    () => projectGraphAddresses(completeGraph, false),
    [completeGraph],
  );
  const graph = appliedFilterRequest.showAddresses ? completeGraph : graphWithoutAddresses;
  const loadedSpenders = useMemo(
    () => indexLoadedSpenders(graphWithoutAddresses),
    [graphWithoutAddresses],
  );
  const connectionScanNeighbours = useMemo(
    () => indexScanNeighbours(graphWithoutAddresses),
    [graphWithoutAddresses],
  );
  const walletMatchInput = useMemo<WalletMatchInput | undefined>(() => {
    if (!workspaceNetwork || !workspaceTransactions || !workspaceWallets) return undefined;
    return {
      network: workspaceNetwork,
      chainData: { transactions: workspaceTransactions },
      wallets: { definitions: workspaceWallets },
    };
  }, [workspaceNetwork, workspaceTransactions, workspaceWallets]);
  const walletMatches = useMemo(
    () => walletMatchesFromEvidence(walletMatchInput, completeGraph),
    [walletMatchInput, completeGraph],
  );
  const tagIndex = useMemo(
    () => tagIndexFromTags(workspaceTags, completeGraph),
    [workspaceTags, completeGraph],
  );
  const metadataProjection = useMemo(() => new GraphMetadataProjection(), []);
  const labeledNodes = useMemo(
    () => metadataProjection.project(completeGraph, workspaceAnnotations),
    [metadataProjection, completeGraph, workspaceAnnotations],
  );
  const effectiveFilters = useMemo(
    () =>
      membershipFilters(completeGraph, walletMatches, tagIndex, appliedGraphFilters, workspaceTags),
    [appliedGraphFilters, workspaceTags, completeGraph, walletMatches, tagIndex],
  );
  const completeAdmittedGraph = useMemo(
    () => projectGraphMembership(completeGraph, activeWorkspace?.view.graphNodeIds),
    [completeGraph, activeWorkspace?.view.graphNodeIds],
  );
  const admittedWithoutAddresses = useMemo(
    () => projectGraphAddresses(completeAdmittedGraph, false),
    [completeAdmittedGraph],
  );
  // With no admitted addresses, the address preference changes nothing.
  const showAddresses =
    completeAdmittedGraph !== admittedWithoutAddresses && appliedFilterRequest.showAddresses;
  const admittedGraph = showAddresses ? completeAdmittedGraph : admittedWithoutAddresses;
  const admittedIds = useMemo(
    () => new Set(admittedGraph.nodes.map((node) => node.id)),
    [admittedGraph],
  );
  const admittedFilterIndex = useMemo(() => buildGraphFilterIndex(admittedGraph), [admittedGraph]);
  // Metadata only changes membership when a metadata filter is active.
  const filterAnnotations =
    appliedGraphFilters.query?.trim() ||
    (appliedGraphFilters.label && appliedGraphFilters.label !== 'all') ||
    appliedGraphFilters.bookmarkedOnly
      ? activeWorkspace?.annotations.entities
      : EMPTY_GRAPH_ANNOTATIONS;
  const filterResult = useMemo(
    () =>
      filterGraph(
        admittedGraph,
        { ...effectiveFilters, showAddresses },
        filterAnnotations,
        { hiddenNodeIds: activeWorkspace?.view.hiddenNodeIds, mode: 'visible' },
        { index: admittedFilterIndex, previewContext: true },
      ),
    [
      admittedGraph,
      admittedFilterIndex,
      effectiveFilters,
      showAddresses,
      activeWorkspace?.view.hiddenNodeIds,
      filterAnnotations,
    ],
  );
  const visibleGraph = useMemo(() => {
    return effectiveFilters.minSats !== undefined || effectiveFilters.maxSats !== undefined
      ? omitAmountOrphans(filterResult, selectedId)
      : filterResult;
  }, [filterResult, effectiveFilters, selectedId]);
  const hiddenIds = useMemo(
    () => new Set(activeWorkspace?.view.hiddenNodeIds ?? []),
    [activeWorkspace?.view.hiddenNodeIds],
  );
  const connectionGraph = completeGraph;
  const connectionMembers = useMemo(
    () =>
      new Set(activeWorkspace?.view.graphNodeIds ?? connectionGraph.nodes.map((node) => node.id)),
    [activeWorkspace?.view.graphNodeIds, connectionGraph],
  );
  // The address preference only narrows what is listed. Manually hidden addresses must
  // remain recoverable without listing every address.
  const recoveryGraph = useMemo(() => {
    if (appliedFilterRequest.showAddresses) return completeGraph;
    if (![...hiddenIds].some((id) => id.startsWith('addr:'))) return graphWithoutAddresses;
    return projectGraphAddresses(completeGraph, false, hiddenIds);
  }, [completeGraph, graphWithoutAddresses, hiddenIds, appliedFilterRequest.showAddresses]);
  const hiddenCount = useMemo(
    () =>
      recoveryGraph.nodes.filter((node) => admittedIds.has(node.id) && hiddenIds.has(node.id))
        .length,
    [recoveryGraph, hiddenIds, admittedIds],
  );
  const visibleEntityCount = useMemo(
    () => admittedGraph.nodes.filter((node) => !hiddenIds.has(node.id)).length,
    [admittedGraph, hiddenIds],
  );
  // 'visible' is a legacy name for the default listing.
  const savedVisibility = activeWorkspace?.view.entityVisibility ?? 'graph';
  const entityVisibility = savedVisibility === 'visible' ? 'graph' : savedVisibility;
  const recoveryFilterIndex = useMemo(() => buildGraphFilterIndex(recoveryGraph), [recoveryGraph]);
  const entityGraph = useMemo(() => {
    if (entityVisibility === 'graph') return { ...visibleGraph, matchedNodes: visibleGraph.nodes };
    return filterGraph(
      recoveryGraph,
      { ...effectiveFilters, showAddresses: true },
      filterAnnotations,
      { hiddenNodeIds: activeWorkspace?.view.hiddenNodeIds, mode: entityVisibility },
      { index: recoveryFilterIndex },
    );
  }, [
    recoveryGraph,
    effectiveFilters,
    recoveryFilterIndex,
    filterAnnotations,
    activeWorkspace?.view.hiddenNodeIds,
    entityVisibility,
    visibleGraph,
  ]);
  const recoveryNodesById = useMemo(
    () => new Map(recoveryGraph.nodes.map((node) => [node.id, node])),
    [recoveryGraph],
  );
  const renderEntityMetadata = useCallback(
    (id: string) => {
      const match = walletMatches.get(id);
      return (
        <EntityBadges
          tags={tagIndex.get(id) ?? []}
          wallets={
            workspaceWallets
              ?.filter((wallet) => match?.walletIds.includes(wallet.id))
              .map((wallet) => wallet.name) ?? []
          }
          related={match?.kind === 'transaction'}
        />
      );
    },
    [walletMatches, tagIndex, workspaceWallets],
  );
  const selected = selectedId
    ? (labeledNodes.get(selectedId) ?? recoveryNodesById.get(selectedId))
    : undefined;
  const entityNodes = useMemo(
    () => entityGraph.matchedNodes.map((node) => labeledNodes.get(node.id) ?? node),
    [entityGraph.matchedNodes, labeledNodes],
  );
  // The default listing includes connected context so links stay explainable. Context is
  // excluded from Select matching; explicit selections remain batch targets.
  const entityBatchNodes = useMemo(() => {
    if (entityVisibility !== 'graph') return entityNodes;
    const context = new Set(visibleGraph.contextNodeIds);
    return entityNodes.filter((node) => !context.has(node.id));
  }, [entityNodes, entityVisibility, visibleGraph]);
  const visibleIds = useMemo(
    () => new Set(visibleGraph.nodes.map((node) => node.id)),
    [visibleGraph],
  );
  const visibleSelectionCount = selection.ids.filter((id) => visibleIds.has(id)).length;
  const matchingScope = useMemo(
    () => ({
      label: describeMatchScope(visibleGraph.matchedNodes),
      ids: visibleGraph.matchedNodes.map((node) => node.id),
    }),
    [visibleGraph],
  );
  return {
    /** False while the projection shows an earlier snapshot because no view reads it. */
    live,
    graphFiltering,
    graph,
    loadedSpenders,
    connectionScanNeighbours,
    walletMatches,
    effectiveFilters,
    admittedGraph,
    admittedIds,
    filterResult,
    visibleGraph,
    visibleIds,
    hiddenIds,
    connectionMembers,
    recoveryGraph,
    hiddenCount,
    visibleEntityCount,
    entityVisibility,
    recoveryNodesById,
    renderEntityMetadata,
    selected,
    entityNodes,
    entityBatchNodes,
    visibleSelectionCount,
    matchingScope,
  };
}

/** Workspace entity, filter and selection projections derived from the loaded workspace. */
export type GraphProjection = ReturnType<typeof useGraphProjection>;
