import { useTranslation } from '../i18n';
import { GraphLookupForm } from './Workbenches/Graph/Navigation/GraphLookupForm';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  GitBranch,
  Download,
  Ellipsis,
  LockKeyhole,
  Pencil,
  Upload,
  Wallet as WalletIcon,
  Undo2,
  Redo2,
  ArrowLeftRight,
  Globe,
  Unplug,
  Tags,
} from 'lucide-react';
import { WORKBENCH_LABELS } from './workbenchTypes';
import type { WorkspaceController } from './useWorkspace';
import { usePrivateText } from '../Controls/Display/usePrivateText';
import { useChainConsent } from '../ChainConsent/useChainConsent';

export function WorkspaceToolbar({ workspace }: { workspace: WorkspaceController }) {
  const t = useTranslation();
  const {
    shownWorkbench,
    switchWorkbench,
    tour,
    returnWorkbench,
    workbench,
    activeWorkspace,
    canLoadChainData,
    operation: workspaceOperation,
    prefetchDepth,
    setPrefetchDepth,
    history,
    workspaces,
    exportWorkspace,
    dialogs,
    annotations,
    setLockingWorkspace,
    setError,
  } = workspace;
  const operation = workspaceOperation.status;
  const chainConsent = useChainConsent(workspaces.active);
  // The undo and redo descriptions can name values that only their own states still hold.
  const reveal = usePrivateText(activeWorkspace, workspaces.active);
  const undoLabel = reveal(history.undoLabel);
  const redoLabel = reveal(history.redoLabel);
  const lookup = workspace.graph.lookup;
  const workspaceMenu = useRef<HTMLDivElement>(null);
  const workspaceMenuTrigger = useRef<HTMLButtonElement>(null);
  // Scoped to its workspace, so switching or locking one closes the menu.
  const [menuFor, setMenuFor] = useState<string>();
  const menu = !!activeWorkspace && menuFor === activeWorkspace.id;
  const workspaceIdForMenu = activeWorkspace?.id;
  const setMenu = useCallback(
    (next: boolean) => setMenuFor(next ? workspaceIdForMenu : undefined),
    [workspaceIdForMenu],
  );
  useEffect(() => {
    if (!menu) return;
    const items = () =>
      [
        ...(workspaceMenu.current?.querySelectorAll<HTMLButtonElement>(
          '.dropdown button:not(:disabled)',
        ) ?? []),
      ].filter((item) => item.offsetParent !== null);
    items()[0]?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!workspaceMenu.current?.contains(event.target as Node)) setMenu(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenu(false);
        workspaceMenuTrigger.current?.focus({ preventScroll: true });
      }
      const buttons = items();
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (index < 0) return;
      const next =
        event.key === 'ArrowDown'
          ? (index + 1) % buttons.length
          : event.key === 'ArrowUp'
            ? (index - 1 + buttons.length) % buttons.length
            : undefined;
      if (next !== undefined) {
        event.preventDefault();
        buttons[next]?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
    };
  }, [menu, setMenu, workspaceMenu, workspaceMenuTrigger]);
  if (!activeWorkspace) return null;
  return (
    <div className={`workbench-toolbar mode-${shownWorkbench}`}>
      <nav className="workbench-nav" aria-label={t('Workbench')}>
        {(['graph', 'trades', 'wallet'] as const).map((mode) => (
          <button
            key={mode}
            aria-pressed={shownWorkbench === mode}
            className={shownWorkbench === mode ? 'active' : ''}
            onClick={() => switchWorkbench(mode)}
          >
            {mode === 'wallet' ? (
              <WalletIcon size={15} />
            ) : mode === 'trades' ? (
              <ArrowLeftRight size={15} />
            ) : (
              <GitBranch size={15} />
            )}
            {t(mode === 'graph' ? 'Transaction view' : WORKBENCH_LABELS[mode])}
          </button>
        ))}
        {!tour.step && returnWorkbench && returnWorkbench !== workbench && (
          <button
            className="workbench-return"
            onClick={() => switchWorkbench(returnWorkbench, { interaction: 'return' })}
          >
            <ArrowLeft size={14} />
            {t('Back to') + ' '}
            {t(
              returnWorkbench === 'graph' ? 'Transaction view' : WORKBENCH_LABELS[returnWorkbench],
            )}
          </button>
        )}
      </nav>
      <div className="lookup-controls" data-tour="chain-lookup">
        <GraphLookupForm
          inputRef={lookup.inputRef}
          network={activeWorkspace.network}
          canLoadChainData={canLoadChainData || workspace.chainConsentNeeded}
          busy={!!operation}
          resetToken={lookup.resetToken}
          queryError={lookup.error}
          onQueryError={lookup.setError}
          resolveLoaded={lookup.resolveLoaded}
          onSubmit={lookup.submit}
        />
        {!activeWorkspace.demo && (
          <label
            className="lookup-prefetch"
            title={t(
              'Previous transaction levels for transaction/output lookups. Up to 500 downloads per action.',
            )}
          >
            <span>{t('Previous levels')}</span>
            <select
              aria-label={t('Prefetch previous levels')}
              value={prefetchDepth}
              onChange={(e) => setPrefetchDepth(Number(e.target.value) as 0 | 1 | 2)}
            >
              <option value={0}>{t('Previous: off')}</option>
              <option value={1}>{t('Previous: 1')}</option>
              <option value={2}>{t('Previous: 2')}</option>
            </select>
          </label>
        )}
      </div>
      <div className="workspace-actions" data-tour="workspace-actions">
        <button
          className="icon-button workspace-undo"
          aria-label={undoLabel}
          title={undoLabel}
          disabled={!history.canUndo || !!operation}
          onClick={history.undo}
        >
          <Undo2 size={17} />
        </button>
        <button
          className="icon-button workspace-redo"
          aria-label={redoLabel}
          title={redoLabel}
          disabled={!history.canRedo || !!operation}
          onClick={history.redo}
        >
          <Redo2 size={17} />
        </button>
        <button
          className="export-button"
          title={t('Export encrypted workspace backup')}
          aria-label={t('Export encrypted workspace backup')}
          onClick={() => void exportWorkspace()}
          disabled={!!operation}
        >
          <Download size={16} />
          <span>{t('Export workspace')}</span>
        </button>
        <div
          className="workspace-menu"
          ref={workspaceMenu}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false);
          }}
        >
          <button
            ref={workspaceMenuTrigger}
            className="icon-button"
            aria-label={t('Workspace menu')}
            aria-expanded={menu}
            aria-controls={menu ? 'workspace-menu-actions' : undefined}
            onClick={() => setMenu(!menu)}
          >
            <Ellipsis size={20} />
          </button>
          {menu && (
            <div
              className="dropdown"
              id="workspace-menu-actions"
              role="group"
              aria-label={t('Workspace actions')}
            >
              <select
                aria-label={t('Investigation tools')}
                value={
                  ['graph', 'analysis', 'provenance'].includes(shownWorkbench) ? shownWorkbench : ''
                }
                onChange={(event) => {
                  const mode = event.target.value;
                  if (mode === 'graph' || mode === 'analysis' || mode === 'provenance') {
                    switchWorkbench(mode);
                    setMenu(false);
                  }
                }}
              >
                <option disabled value="">
                  {t('Investigation tools')}
                </option>
                {(['graph', 'analysis', 'provenance'] as const).map((mode) => (
                  <option key={mode} value={mode}>
                    {t(WORKBENCH_LABELS[mode])}
                  </option>
                ))}
              </select>
              <button
                className="mobile-workspace-undo"
                aria-label={undoLabel}
                title={undoLabel}
                disabled={!history.canUndo || !!operation}
                onClick={() => {
                  setMenu(false);
                  history.undo();
                }}
              >
                <Undo2 size={15} />
                {' ' + t('Undo')}
              </button>
              <button
                className="mobile-workspace-redo"
                aria-label={redoLabel}
                title={redoLabel}
                disabled={!history.canRedo || !!operation}
                onClick={() => {
                  setMenu(false);
                  history.redo();
                }}
              >
                <Redo2 size={15} />
                {' ' + t('Redo')}
              </button>
              <button
                onClick={() => {
                  setMenu(false);
                  dialogs.openSettings();
                }}
              >
                <Pencil size={15} />
                {t('Workspace details')}
              </button>
              <button
                onClick={() => {
                  setMenu(false);
                  void exportWorkspace();
                }}
              >
                <Download size={15} />
                {t('Export encrypted workspace')}
              </button>
              <button
                onClick={() => {
                  setMenu(false);
                  annotations.openLabelImport({ kind: 'workspace' });
                }}
              >
                <Upload size={15} />
                {t('Import BIP329 labels')}
              </button>
              <button
                onClick={() => {
                  setMenu(false);
                  annotations.openLabelExport({ kind: 'workspace' });
                }}
              >
                <Download size={15} />
                {t('Export BIP329 labels')}
              </button>
              <button
                onClick={() => {
                  setMenu(false);
                  annotations.importedNotes.openReview();
                }}
              >
                <Tags size={15} />
                {t('Imported descriptions…')}
              </button>
              {chainConsent.offered &&
                (chainConsent.connected ? (
                  <button
                    onClick={() => {
                      setMenu(false);
                      chainConsent.disconnect();
                    }}
                  >
                    <Unplug size={15} />
                    {t('Disconnect from {provider}', {
                      provider: chainConsent.providerName ?? '',
                    })}
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setMenu(false);
                      void chainConsent.request();
                    }}
                  >
                    <Globe size={15} />
                    {t('Connect to a public server…')}
                  </button>
                ))}
              <button
                onClick={() => {
                  setMenu(false);
                  workspaceOperation.cancel();
                  setLockingWorkspace(true);
                  void workspaces.active
                    ?.lock()
                    .catch((e) => setError(e.message))
                    .finally(() => setLockingWorkspace(false));
                }}
              >
                <LockKeyhole size={15} />
                {t('Lock workspace')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
