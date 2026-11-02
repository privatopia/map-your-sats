import type { GraphNavigationOptions } from './graphHandoffNavigation';
import type { GraphData } from '../GraphState/types';
import type { GraphFilters, GraphMobilePanel, GraphRightTab } from '../../../Core/Workspace/view';
import type { Transaction } from '../../../Core/ChainData';

/**
 * Graph capabilities that Wallet and Analysis use to hand a selection over.
 *
 * Graph satisfies this contract; the other workbenches depend on the contract
 * rather than on Graph's hooks, so a handoff stays a declared exchange instead
 * of a reach into another workbench's implementation.
 */
export interface GraphHandoff {
  /** Admits the given entities and opens them in Flow. False when they are not resolvable. */
  showOnGraph: (ids: readonly string[], options?: GraphNavigationOptions) => boolean;
  /** Admits entities to the workspace without moving Flow. */
  revealGraphNodes: (ids: string[]) => void;
  updateFilters: (filters: GraphFilters) => void;
  /** Loads the transactions behind a handoff selection that are not cached yet. */
  loadGraphTransactions: (ids: readonly string[], signal: AbortSignal) => Promise<Transaction[]>;
  /** Loaded graph as currently projected. */
  graph: GraphData;
  /** Loaded graph including hidden nodes, used to resolve handoff targets. */
  recoveryGraph: GraphData;
  /** Opens the graph's inspector on what was just handed over. */
  showRecordTab: (tab: GraphRightTab) => void;
  /** Opens the entity browser, where handed-over activity is listed. */
  revealEntities: () => void;
  /** Chooses which panel a narrow viewport shows after the handoff. */
  showPanel: (panel: GraphMobilePanel) => void;
}
