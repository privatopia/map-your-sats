import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { WorkspaceStore } from '../../Core/Workspace/Session/WorkspaceStore';

export function useWorkspaces(store: WorkspaceStore) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => {
    const ids = state.unlocked.filter((session) => session.revision !== session.savedRevision);
    if (!ids.length) return;
    // Ordinary edits save after a short quiet period; during a scan the store spaces saves
    // by time instead, so a steady stream of edits cannot postpone saving indefinitely.
    const delays = ids.map((session) => store.autosaveDelay(session.data.id));
    const timer = setTimeout(
      () => {
        const now = Date.now();
        for (const session of ids)
          if (store.autosaveDelay(session.data.id, now) <= 0 || !session.autosaveThrottled)
            void store.persist(session.data.id, true).catch(() => {});
      },
      Math.min(...delays),
    );
    return () => clearTimeout(timer);
  }, [state.unlocked, store]);
  useEffect(() => {
    // Leaving the page saves pending edits on a best-effort basis; lock always saves.
    const flush = () => {
      for (const session of store.getSnapshot().unlocked)
        if (session.revision !== session.savedRevision && !session.locking)
          void store.persist(session.data.id, true).catch(() => {});
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [store]);
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (
        store.getSnapshot().unlocked.some((session) => session.revision !== session.savedRevision)
      ) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [store]);
  return useMemo(
    () => ({
      ...state,
      active: state.unlocked.find((session) => session.data.id === state.activeId),
      getUnlocked: store.getUnlocked,
      getSaved: store.getSaved,
      setActiveId: store.setActiveId,
      open: store.open,
      unlock: store.unlock,
      exportEncrypted: store.exportEncrypted,
      removeSaved: store.removeSaved,
    }),
    [state, store],
  );
}
