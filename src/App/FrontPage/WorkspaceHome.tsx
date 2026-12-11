import { useTranslation } from '../i18n';
import { useState } from 'react';
import {
  FlaskConical,
  FolderOpen,
  LockKeyhole,
  PencilLine,
  Plus,
  RotateCcw,
  Server,
  ShieldCheck,
  Tags,
  Upload,
  Trash2,
  Wallet,
  Waypoints,
} from 'lucide-react';
import type { SavedWorkspace } from '../../Core/Workspace/Persistence';
import type { UnlockedWorkspace } from '../../Core/Workspace/Session/WorkspaceStore';
import { formatLocalTimestamp } from '../Controls/Display/transactionTime';
import { BrandMark } from '../Brand/BrandMark';
import { HOSTED_MODE, SELF_HOSTING_URL } from '../../buildMode';
import type { DemoWorkspace } from './useDemoWorkspace';
import { Private } from '../Controls/Display/Private';
import { usePrivacyMode } from '../privacyMode';
interface Props {
  saved: SavedWorkspace[];
  sessions: UnlockedWorkspace[];
  onCreate: () => void;
  onOpenFile: () => void;
  onActivate: (id: string) => void;
  onUnlock: (entry: SavedWorkspace) => void;
  onDelete?: (entry: SavedWorkspace) => void;
  /** The public demo workspace, offered by the hosted build. */
  demo?: DemoWorkspace;
}
export function WorkspaceHome({
  saved,
  sessions,
  onCreate,
  onOpenFile,
  onActivate,
  onUnlock,
  onDelete,
  demo,
}: Props) {
  const t = useTranslation();
  const [filter, setFilter] = useState('');
  const privacyMode = usePrivacyMode();
  const shown = saved.filter((entry) =>
    (
      sessions.find((session) => session.data.id === entry.id)?.data.name ??
      entry.publicName ??
      'Encrypted workspace'
    )
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );
  return (
    <main id="main-workspace" tabIndex={-1} className="welcome">
      <div className="welcome-copy">
        <div className="welcome-brand">
          <BrandMark />
          <span>
            <strong>Map Your Sats</strong>
            <small>{t('by Privatopia')}</small>
          </span>
        </div>
        <span className="eyebrow">{t('LOCAL. PRIVATE. YOURS.')}</span>
        <h1>
          {t('See where your sats came from.')}
          <br />
          <span>{t('KYC, noKYC or mixed.')}</span>
        </h1>
        <p>
          {t(
            'Trace every coin in your wallets back to its source and see which ones are tied to your identity.',
          )}{' '}
          {HOSTED_MODE
            ? t(
                'Try it with made-up demo data or your own wallets. Everything stays encrypted in this browser.',
              )
            : t('Everything runs on your own node and stays encrypted in your browser.')}
        </p>
        {demo && (
          <div className="welcome-demo">
            <button
              className="primary"
              data-testid="open-demo-workspace"
              disabled={!!demo.busy}
              onClick={demo.open}
            >
              <FlaskConical size={17} aria-hidden="true" />
              {demo.busy === 'open' ? t('Opening the demo…') : t('Open the demo workspace')}
            </button>
            <span className="small muted">
              {t('Made-up testnet4 wallets, labels and trades. Public data, no real funds.')}
            </span>
            {demo.saved && (
              <button
                type="button"
                className="text-button welcome-demo-reset"
                disabled={!!demo.busy}
                onClick={demo.reset}
              >
                <RotateCcw size={13} aria-hidden="true" />
                {demo.busy === 'reset' ? t('Resetting…') : t('Reset demo')}
              </button>
            )}
          </div>
        )}
        <div className="welcome-actions">
          <button className={demo ? undefined : 'primary'} onClick={onCreate}>
            <Plus size={17} />
            {t('New workspace')}
          </button>
          <button onClick={onOpenFile}>
            <Upload size={16} />
            {t('Open file')}
          </button>
        </div>
        <ul className="welcome-trust">
          <li>
            <Server size={15} aria-hidden="true" />
            <span>
              {HOSTED_MODE
                ? t('No account, nothing sent to Privatopia')
                : t('Runs on your own node')}
            </span>
          </li>
          <li>
            <LockKeyhole size={15} aria-hidden="true" />
            <span>{t('Encrypted in your browser')}</span>
          </li>
          <li>
            <Waypoints size={15} aria-hidden="true" />
            <span>{t('Trace coins to their source')}</span>
          </li>
          <li>
            <Wallet size={15} aria-hidden="true" />
            <span>{t('KYC, noKYC and mixed coins')}</span>
          </li>
          <li>
            <PencilLine size={15} aria-hidden="true" />
            <span>{t('Label senders and recipients')}</span>
          </li>
          <li>
            <Tags size={15} aria-hidden="true" />
            <span>{t('BIP329 labels import/export')}</span>
          </li>
        </ul>
      </div>
      <div className="welcome-side">
        <div className="section-title">
          <h2>{t('Saved in this browser')}</h2>
          <span>{saved.length}</span>
        </div>
        {saved.length > 1 && (
          <input
            className="saved-search"
            aria-label={t('Find saved workspace')}
            placeholder={t('Find a workspace…')}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        )}
        {saved.length === 0 ? (
          <div className="saved-empty">
            <FolderOpen size={32} />
            <div>
              <h3>{t('Your next investigation starts here.')}</h3>
              <p>
                {t(
                  'Wallets, graph paths, and annotations live together in a password-protected workspace.',
                )}
              </p>
            </div>
          </div>
        ) : (
          <div className="saved-list">
            {shown.map((entry, i) => (
              <div className="saved-entry" key={entry.id}>
                <button
                  className="saved-row"
                  onClick={() => {
                    const open = sessions.find((s) => s.data.id === entry.id);
                    if (open) onActivate(entry.id);
                    else onUnlock(entry);
                  }}
                >
                  <LockKeyhole size={19} />
                  <span>
                    <strong>
                      {(sessions.find((s) => s.data.id === entry.id)?.data.name ??
                      entry.publicName) ? (
                        <Private>
                          {sessions.find((s) => s.data.id === entry.id)?.data.name ??
                            entry.publicName}
                        </Private>
                      ) : (
                        `Encrypted workspace ${saved.length - i}`
                      )}
                    </strong>
                    <small>{formatLocalTimestamp(entry.savedAt) ?? 'Unknown time'}</small>
                    {sessions.find((session) => session.data.id === entry.id)?.data.description && (
                      <small className="workspace-description">
                        <Private>
                          {
                            sessions.find((session) => session.data.id === entry.id)?.data
                              .description
                          }
                        </Private>
                      </small>
                    )}
                    {!entry.publicName &&
                      !sessions.some((session) => session.data.id === entry.id) && (
                        <small>{t('Unlock once to reveal and save its public name.')}</small>
                      )}
                  </span>
                </button>
                {onDelete && (
                  <button
                    className="icon-button saved-delete"
                    aria-label={`Delete saved workspace ${(!privacyMode && entry.publicName) || saved.length - i}`}
                    title={
                      sessions.some((session) => session.data.id === entry.id)
                        ? t('Lock the workspace before deleting its saved copy')
                        : t('Delete saved browser copy')
                    }
                    disabled={sessions.some((session) => session.data.id === entry.id)}
                    onClick={() => onDelete(entry)}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            ))}
            {!shown.length && (
              <p className="small muted">{t('No saved workspaces match this name.')}</p>
            )}
          </div>
        )}
        <div className="welcome-note">
          <ShieldCheck size={20} />
          {HOSTED_MODE ? (
            <p>
              <strong>{t('Nothing you enter is sent to Privatopia.')}</strong>
              {' ' +
                t(
                  'Addresses are derived in this browser. To load transactions, a workspace asks a public server only after you agree, and that server sees your addresses. For full privacy with your own node,',
                )}{' '}
              <a href={SELF_HOSTING_URL} target="_blank" rel="noreferrer">
                {t('host Map Your Sats yourself')}
              </a>
              .
            </p>
          ) : (
            <p>
              <strong>
                {t('Make sure to connect to your own back-end and Bitcoin/Electrum node.')}
              </strong>{' '}
              {t(
                'Wallet/xpub discovery happens in your browser, but the backend still receives requests for script-hash and transaction queries.',
              )}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
