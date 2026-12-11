import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation, useLocale, setLocale } from './i18n';
import './component-styles';
import { TransactionFetchProvider } from './Workspace/TransactionFetchProvider';
import { BookOpen, FolderOpen, Info, Plus } from 'lucide-react';
import { ToastNotification } from './Controls/ToastNotification';
import { DeepLinkBanner } from './DeepLinkBanner';
import { HostedBanner } from './HostedBanner';
import { HOSTED_MODE, SELF_HOSTING_URL } from '../buildMode';
import { DEMO_WORKSPACE_ID } from './FrontPage/demoWorkspace';
import { useDemoWorkspace } from './FrontPage/useDemoWorkspace';
import { Modal } from './Dialogs';
import { CreateWorkspaceDialog } from './Workspace/Dialogs/CreateWorkspaceDialog';
import { ImportWorkspaceDialog } from './Workspace/Dialogs/ImportWorkspaceDialog';
import { UnlockWorkspaceDialog } from './Workspace/Dialogs/UnlockWorkspaceDialog';
import { HelpMenu } from './Help/HelpMenu';
import { PrivacyModeButton } from './Controls/PrivacyModeButton';
import { Private } from './Controls/Display/Private';
import { usePrivate } from './privacyMode';
import { AboutDialog } from './Help/AboutDialog';
import { WorkspaceHome } from './FrontPage/WorkspaceHome';

import { MAX_ENCRYPTED_FILE_BYTES } from '../Core/Workspace/Persistence';
import { createWorkspace } from '../Core/Workspace/createWorkspace';

import { Workspace } from './Workspace/Workspace';
import { useAppState } from './useAppState';
import { useWorkspace } from './Workspace/useWorkspace';
import {
  EntityRemovalDialog,
  WalletDialogs,
  WorkspaceLabelExchange,
  WorkspaceSettingsDialog,
} from './Workspace/WorkspaceDialogs';
import { WorkspaceTour } from './Help/WorkspaceTour';
import { BrandMark } from './Brand/BrandMark';
import { ChainConsentDialog } from './ChainConsent/ChainConsentDialog';
import { useChainConsent } from './ChainConsent/useChainConsent';

const narrowQuery = '(max-width: 480px)';
function subscribeNarrow(onChange: () => void) {
  const media = window.matchMedia?.(narrowQuery);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}
const isNarrow = () => window.matchMedia?.(narrowQuery).matches ?? false;
const LANGUAGES = [
  { value: 'en', name: 'English', short: 'EN' },
  { value: 'de', name: 'Deutsch', short: 'DE' },
] as const;

/** Narrow screens show short codes so the workspace tab keeps room; the full name stays accessible. */
function LanguagePicker() {
  const t = useTranslation();
  const locale = useLocale();
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow, () => false);
  return (
    <select
      className="language-picker"
      aria-label={t('Language')}
      value={locale}
      onChange={(event) => setLocale(event.target.value === 'de' ? 'de' : 'en')}
    >
      {LANGUAGES.map(({ value, name, short }) => (
        <option key={value} value={value} lang={value} aria-label={narrow ? name : undefined}>
          {narrow ? short : name}
        </option>
      ))}
    </select>
  );
}

export default function App() {
  const t = useTranslation();
  const locale = useLocale();
  const reveal = usePrivate();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const app = useAppState();
  const workspace = useWorkspace(app);
  const demo = useDemoWorkspace(app);
  const { activeWorkspace, workspaces, fileInput, workspaceTabs } = app;
  const chainConsent = useChainConsent(workspaces.active);
  return (
    <div className="app-shell">
      <a
        className="skip-link"
        href={
          workspace.workbench === 'graph' || !activeWorkspace
            ? '#main-workspace'
            : `#${workspace.workbench}-workspace`
        }
      >
        {t('Skip to workspace')}
      </a>
      <header className="topbar">
        <a
          className="wordmark"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            if (activeWorkspace) app.activateWorkspace(undefined);
          }}
          aria-label={t('Map Your Sats home')}
        >
          <BrandMark className="wordmark-icon" />
          <span className="wordmark-text">
            Map Your Sats
            <small className="wordmark-byline">{t('by Privatopia')}</small>
          </span>
        </a>
        <nav
          ref={workspaceTabs}
          className="workspace-tabs"
          data-tour="workspace-tabs"
          aria-label={t('Open workspaces')}
        >
          <button
            aria-label={t('Workspaces')}
            className={!activeWorkspace ? 'home-tab active' : 'home-tab'}
            onClick={() => app.activateWorkspace(undefined)}
          >
            <FolderOpen size={15} />
            <span>{t('Workspaces')}</span>
          </button>
          {workspaces.unlocked.map((s) => (
            <button
              className={`workspace-tab ${s.data.id === activeWorkspace?.id ? 'active' : ''}`}
              key={s.data.id}
              title={reveal(s.data.name)}
              aria-current={s.data.id === activeWorkspace?.id ? 'page' : undefined}
              onClick={() => app.activateWorkspace(s.data.id)}
            >
              <span className="tab-network">{s.data.network === 'mainnet' ? 'M' : 'T'}</span>
              <span>
                <Private>{s.data.name}</Private>
              </span>
              {s.revision !== s.savedRevision && (
                <span aria-label={t('Unsaved changes')} className="dirty-dot">
                  ●
                </span>
              )}
            </button>
          ))}
          <button
            className="icon-button"
            data-testid="new-workspace-button"
            aria-label={t('New workspace')}
            title={t('New workspace')}
            onClick={app.startWorkspace}
          >
            <Plus size={16} />
          </button>
        </nav>
        {HOSTED_MODE && chainConsent.connected ? (
          <button
            onClick={() => app.setAboutOpen('connection')}
            aria-label={t('Connected to {provider}: details', {
              provider: chainConsent.providerName ?? '',
            })}
            className="connection connection-action public-server"
            title={t(
              'This workspace asks {provider} for chain data. {provider} sees its addresses.',
              {
                provider: chainConsent.providerName ?? '',
              },
            )}
            data-testid="public-chain-indicator"
          >
            <span className="status-dot" />
            <span className="connection-text">
              {t('Public server: {provider}', { provider: chainConsent.providerName ?? '' })}
            </span>
            <span className="connection-network">{app.displayNetwork ?? t('Local')}</span>
          </button>
        ) : HOSTED_MODE ? (
          <button
            onClick={() => app.setAboutOpen('connection')}
            aria-label={t('Browser-only mode details')}
            className="connection connection-action browser-only"
            title={t('Not connected to a public server. No chain data is loaded.')}
          >
            <span className="status-dot" />
            <span className="connection-text">{t('Browser-only')}</span>
            <span className="connection-network">{app.displayNetwork ?? t('Local')}</span>
          </button>
        ) : (
          <button
            onClick={() => app.setAboutOpen('connection')}
            aria-label={t(
              app.connected ? 'Connection details: online' : 'Connection details: offline',
            )}
            className={`connection connection-action ${app.connected ? 'online' : 'offline'}`}
            title={t(app.status?.error || app.statusError || 'Your self-hosted backend')}
          >
            <span className="status-dot" />
            <span className="connection-text">
              {app.connected
                ? `${app.status?.network} · ${app.status?.height === undefined ? t('connected') : reveal(app.status.height.toLocaleString())}`
                : t('Offline')}
            </span>
            <span className="connection-network">{app.displayNetwork ?? t('Offline')}</span>
          </button>
        )}
        <PrivacyModeButton />
        <LanguagePicker />
        <HelpMenu
          actions={[
            {
              label: activeWorkspace ? t('Show guided tour') : t('Getting started'),
              icon: <BookOpen size={15} aria-hidden="true" />,
              onSelect: () =>
                activeWorkspace ? workspace.tour.start() : app.setAboutOpen('guide'),
            },
            {
              label: t('About Map Your Sats'),
              icon: <Info size={15} aria-hidden="true" />,
              onSelect: () => app.setAboutOpen('about'),
            },
          ]}
        />
      </header>
      {HOSTED_MODE && <HostedBanner />}

      {!activeWorkspace ? (
        <WorkspaceHome
          saved={workspaces.saved}
          sessions={workspaces.unlocked}
          onCreate={app.startWorkspace}
          onOpenFile={() => fileInput.current?.click()}
          onActivate={app.activateWorkspace}
          onUnlock={(entry) =>
            HOSTED_MODE && entry.id === DEMO_WORKSPACE_ID ? demo.open() : app.setUnlock(entry)
          }
          onDelete={app.setDeleteEntry}
          demo={HOSTED_MODE ? demo : undefined}
        />
      ) : (
        <TransactionFetchProvider acquisition={app.chainDataAcquisition}>
          <Workspace
            workspace={workspace}
            connectionNotice={
              !activeWorkspace.demo &&
              !workspace.canLoadChainData &&
              // The Wallet header already shows this notice for the open wallet.
              !(
                workspace.shownWorkbench === 'wallet' &&
                activeWorkspace.wallets.definitions.length > 0
              ) && (
                <span
                  className="connection-notice"
                  role={
                    app.unsupportedNetwork || app.discoveryError || (app.status && !app.connected)
                      ? 'alert'
                      : 'status'
                  }
                >
                  {workspace.chainDataDisabledReason && t(workspace.chainDataDisabledReason)}{' '}
                  {HOSTED_MODE ? (
                    <a href={SELF_HOSTING_URL} target="_blank" rel="noreferrer">
                      {t('How to self-host')}
                    </a>
                  ) : (
                    t('Saved data remains available for offline analysis.')
                  )}
                </span>
              )
            }
          />
        </TransactionFetchProvider>
      )}
      <WorkspaceSettingsDialog workspace={workspace} />
      {app.aboutOpen && (
        <AboutDialog
          initialTab={app.aboutOpen}
          onClose={() => app.setAboutOpen(false)}
          onTour={activeWorkspace ? () => workspace.tour.start() : undefined}
          browserOnly={HOSTED_MODE}
          publicChain={HOSTED_MODE ? chainConsent : undefined}
          status={app.status}
          networks={app.networks}
          statuses={app.statuses}
          statusError={app.statusError}
          onReconnect={() => app.setConnectionCheck((value) => value + 1)}
        />
      )}
      {app.deleteEntry && (
        <Modal title={t('Delete saved workspace?')} onClose={() => app.setDeleteEntry(undefined)}>
          <p>
            {t('Delete') + ' '}
            <strong>
              {app.deleteEntry.publicName ? (
                <Private>{app.deleteEntry.publicName}</Private>
              ) : (
                'this encrypted workspace'
              )}
            </strong>
            {' ' +
              t(
                'from this browser? Keep an encrypted export if you may need it again. This deletion cannot be undone.',
              )}
          </p>
          <div className="button-row">
            <button onClick={() => app.setDeleteEntry(undefined)}>{t('Keep workspace')}</button>
            <button
              className="danger"
              onClick={() =>
                void workspaces
                  .removeSaved(app.deleteEntry!.id)
                  .then(() => {
                    app.setDeleteEntry(undefined);
                    app.setNotice('Saved workspace deleted from this browser.');
                  })
                  .catch((error) => app.setError(error.message))
              }
            >
              {t('Delete from this browser')}
            </button>
          </div>
        </Modal>
      )}
      <ToastNotification app={app} workspace={workspace} />
      <DeepLinkBanner app={app} workspace={workspace} />
      <input
        ref={fileInput}
        type="file"
        accept=".chaingraph,.json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            if (file.size > MAX_ENCRYPTED_FILE_BYTES) app.setError('Workspace file is too large.');
            else app.setFileDialog(file);
          }
          e.target.value = '';
        }}
      />
      <WorkspaceLabelExchange workspace={workspace} />
      <EntityRemovalDialog workspace={workspace} />
      {app.createOpen && (
        <CreateWorkspaceDialog
          networks={app.availableNetworks}
          onCreate={async (request, signal) => {
            const data = {
              ...createWorkspace(request.name, request.network),
              description: request.description,
            };
            signal.throwIfAborted();
            if (!app.availableNetworks?.includes(data.network))
              throw new Error(
                `Backend does not support ${data.network}. Check the backend connection.`,
              );
            app.openWorkspace(data, request.password);
          }}
          onClose={() => app.setCreateOpen(false)}
        />
      )}
      {app.unlock && (
        <UnlockWorkspaceDialog
          entry={app.unlock}
          onUnlock={async (entry, password, signal) => {
            await app.saveBeforeLeaving();
            signal.throwIfAborted();
            const current = workspaces.getSaved(entry.id);
            if (!current) throw new Error('Saved workspace changed; reload before unlocking.');
            return workspaces.unlock(current, password, signal);
          }}
          onClose={() => app.setUnlock(undefined)}
        />
      )}
      <WalletDialogs workspace={workspace} />
      {app.fileDialog && (
        <ImportWorkspaceDialog
          file={app.fileDialog}
          onImport={(data, password) => {
            const existing =
              workspaces.unlocked.find((s) => s.data.id === data.id) ||
              workspaces.saved.find((s) => s.id === data.id);
            if (existing)
              data = {
                ...data,
                id: crypto.randomUUID(),
                name: `${data.name.slice(0, 93)} (copy)`,
              };
            app.openWorkspace(data, password);
          }}
          onClose={() => app.setFileDialog(undefined)}
        />
      )}
      <WorkspaceTour workspace={workspace} />
      {HOSTED_MODE && <ChainConsentDialog getSession={workspaces.getUnlocked} />}
    </div>
  );
}
