import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { TransactionFetchScope } from '../../Core/ChainData/transactionScheduler';
import type { ChainDataAcquisition } from '../../Core/Workspace/Session/chainDataAcquisition';
import { isStatementMovement } from '../../Core/Workspace/Trades/statementAddresses';
import {
  searchStatementPaths,
  type StatementPathReport,
} from '../../Core/Workspace/Trades/statementPaths';
import type { Workspace } from '../../Core/Workspace/workspace';

type Status = 'offline' | 'idle' | 'address' | 'path' | 'done' | 'cancelled' | 'failed';
interface SearchState {
  status: Status;
  completed?: number;
  total?: number;
  report?: StatementPathReport;
}
const waiting: SearchState = { status: 'idle' };

/** One search for the current unlocked workspace and relevant statement revision. */
export function useStatementPaths(
  workspace: Workspace | undefined,
  scope: TransactionFetchScope | undefined,
  ready: boolean,
  acquisition: ChainDataAcquisition,
) {
  const entries = workspace?.trades?.entries;
  const revision = useMemo(() => {
    const rows = entries?.filter(isStatementMovement) ?? [];
    if (!rows.some((b) => b.kind === 'withdrawal') || !rows.some((b) => b.kind === 'deposit'))
      return '';
    return JSON.stringify(
      rows.map((b) => [
        b.id,
        b.kind,
        b.txid,
        b.reportedTxid,
        b.address,
        b.occurredAt,
        b.sats,
        b.feeCurrency,
        b.feeAmount,
        b.accountId,
        b.source,
        b.externalRef,
      ]),
    );
  }, [entries]);
  const [attempt, retry] = useState(0);
  const token = useMemo(
    () => ({ revision, scope, ready, attempt }),
    [revision, scope, ready, attempt],
  );
  const [value, set] = useState<{ token: typeof token; state: SearchState }>();
  const [requested, request] = useState<typeof token>();
  const activate = useCallback(() => request(token), [token]);
  if (value && value.token !== token) set(undefined);
  if (requested && requested !== token) request(undefined);
  const current = useRef<AbortController>(undefined);
  const snapshot = useEffectEvent(() => ({ workspace, read: acquisition.read }));
  useEffect(() => {
    const { workspace, read } = snapshot();
    if (
      requested !== token ||
      !workspace ||
      !token.ready ||
      !token.revision ||
      !token.scope ||
      token.scope.closed
    )
      return;
    const abort = new AbortController();
    current.current = abort;
    const update = (state: SearchState) => {
      if (!abort.signal.aborted && !token.scope!.closed) set({ token, state });
    };
    // Coalesce a quick import, Undo or session change before contacting the node.
    const timer = setTimeout(() => {
      if (abort.signal.aborted || token.scope!.closed) return;
      void searchStatementPaths(
        workspace,
        read,
        token.scope!,
        abort.signal,
        (completed, total, status) => update({ completed, total, status }),
      ).then(
        (report) => update({ status: 'done', report }),
        () => update({ status: 'failed' }),
      );
    }, 200);
    return () => {
      clearTimeout(timer);
      abort.abort();
      current.current = undefined;
    };
  }, [token, requested]);
  const state: SearchState = !ready
    ? { status: 'offline' }
    : value?.token === token
      ? value.state
      : waiting;
  return {
    ...state,
    activate,
    hasPair: !!revision,
    cancel: () => {
      current.current?.abort();
      set({ token, state: { status: 'cancelled' } });
    },
    retry: () => retry((i) => i + 1),
  };
}
export type StatementSearch = ReturnType<typeof useStatementPaths>;
