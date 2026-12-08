import { useState } from 'react';
import { appServices } from '../appServices';
import { useTranslation } from '../i18n';
import type { AppState } from '../useAppState';
import { DEMO_WORKSPACE_ID, DEMO_WORKSPACE_PASSWORD, loadDemoWorkspace } from './demoWorkspace';

const OPENED =
  'Demo workspace opened. Its data is made up and its password is public, so keep your own wallets in a new workspace.';

/**
 * Opens and resets the hosted build's public demo workspace. Opening continues the copy saved in
 * this browser when there is one; resetting replaces that copy with the original demo.
 */
export function useDemoWorkspace(app: AppState) {
  const t = useTranslation();
  const { workspaces } = app;
  const [busy, setBusy] = useState<'open' | 'reset'>();
  const saved = workspaces.saved.some((entry) => entry.id === DEMO_WORKSPACE_ID);
  const fail = (error: unknown) =>
    app.setError(t(error instanceof Error ? error.message : 'Could not open the demo workspace.'));

  const open = () => {
    if (busy) return;
    if (workspaces.getUnlocked(DEMO_WORKSPACE_ID)) {
      app.activateWorkspace(DEMO_WORKSPACE_ID);
      return;
    }
    setBusy('open');
    const entry = workspaces.getSaved(DEMO_WORKSPACE_ID);
    const opening = entry
      ? app
          .saveBeforeLeaving()
          .then(() => workspaces.unlock(entry, DEMO_WORKSPACE_PASSWORD))
          .catch(() => {
            throw new Error(
              'Could not open the saved demo workspace. Reset the demo to start from the original.',
            );
          })
      : loadDemoWorkspace(appServices.persistence).then((data) =>
          app.openWorkspace(data, DEMO_WORKSPACE_PASSWORD),
        );
    void opening
      .then(() => app.setNotice(t(OPENED)))
      .catch(fail)
      .finally(() => setBusy(undefined));
  };

  const reset = () => {
    if (busy) return;
    setBusy('reset');
    // Load the original first so a failed download keeps the visitor's current demo.
    void loadDemoWorkspace(appServices.persistence)
      .then(async (data) => {
        await workspaces.getUnlocked(DEMO_WORKSPACE_ID)?.lock();
        if (workspaces.getSaved(DEMO_WORKSPACE_ID)) await workspaces.removeSaved(DEMO_WORKSPACE_ID);
        app.openWorkspace(data, DEMO_WORKSPACE_PASSWORD);
        app.setNotice(t('Demo workspace reset to its original data.'));
      })
      .catch(fail)
      .finally(() => setBusy(undefined));
  };

  return { saved, busy, open, reset };
}

export type DemoWorkspace = ReturnType<typeof useDemoWorkspace>;
