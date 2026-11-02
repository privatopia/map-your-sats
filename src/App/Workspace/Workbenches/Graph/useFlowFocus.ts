import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from 'react';

/** A request to open one entity in Flow and centre the explorer on it. */
export interface FlowFocusRequest {
  id: string;
  token: number;
}

/**
 * Transactions Flow is explicitly rooted on, such as a connection scan path. They apply while
 * the selection is still the one they were requested with.
 */
export interface FlowRootRequest {
  workspaceId: string;
  txids: string[];
  /** The selection when the roots were requested; another selection returns Flow to it. */
  anchorId: string | undefined;
  token: number;
}

/** Where the Flow explorer looks, separate from what the workspace holds. Session-only. */
export interface FlowFocus {
  focusRequest: FlowFocusRequest | undefined;
  setFocusRequest: Dispatch<SetStateAction<FlowFocusRequest | undefined>>;
  roots: FlowRootRequest | undefined;
  /** Roots Flow on these transactions until the selection changes away from `anchorId`. */
  showTransactions: (txids: readonly string[], anchorId: string | undefined) => void;
}

export function useFlowFocus(workspaceId: string | undefined): FlowFocus {
  const [focusRequest, setFocusRequest] = useState<FlowFocusRequest>();
  const [roots, setRoots] = useState<FlowRootRequest>();
  const showTransactions = useCallback(
    (txids: readonly string[], anchorId: string | undefined) => {
      if (!workspaceId) return;
      const unique = [...new Set(txids)];
      setRoots((previous) =>
        unique.length
          ? { workspaceId, txids: unique, anchorId, token: (previous?.token ?? 0) + 1 }
          : undefined,
      );
    },
    [workspaceId],
  );
  return useMemo(
    () => ({
      focusRequest,
      setFocusRequest,
      roots: roots?.workspaceId === workspaceId ? roots : undefined,
      showTransactions,
    }),
    [focusRequest, roots, workspaceId, showTransactions],
  );
}
