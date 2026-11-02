import { useState, type Dispatch, type SetStateAction } from 'react';
import { valueFilterError } from './graphFilters';
import type { GraphFilters } from '../../../../../Core/Workspace/view';
import type { Workspace } from '../../../../../Core/Workspace/workspace';

const EMPTY_GRAPH_FILTERS: GraphFilters = {};

/** The filters that scope the Entities list, Flow's default roots and scan targets. */
export interface WorkspaceFilters {
  graph: GraphFilters;
  setGraph: Dispatch<SetStateAction<GraphFilters>>;
  /**
   * Filters safe to persist. An in-progress value error keeps the saved filters
   * rather than writing a state the workspace cannot reload.
   */
  persistable: (saved: GraphFilters | undefined) => GraphFilters;
  /** Restores the filters from a workspace view. */
  hydrate: (saved: Workspace['view']['filters']) => void;
}

export function useWorkspaceFilters(): WorkspaceFilters {
  const [graph, setGraph] = useState<GraphFilters>({});
  return {
    graph,
    setGraph,
    persistable: (saved) => (valueFilterError(graph) ? (saved ?? EMPTY_GRAPH_FILTERS) : graph),
    hydrate: (saved) => setGraph(saved ?? {}),
  };
}
