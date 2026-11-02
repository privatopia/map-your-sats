import { useState } from 'react';
import {
  FolderOpen,
  LockKeyhole,
  PencilLine,
  Plus,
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
interface Props {
  saved: SavedWorkspace[];
  sessions: UnlockedWorkspace[];
  onCreate: () => void;
  onOpenFile: () => void;
  onActivate: (id: string) => void;
  onUnlock: (entry: SavedWorkspace) => void;
  onDelete?: (entry: SavedWorkspace) => void;
}
export function WorkspaceHome({
  saved,
  sessions,
  onCreate,
  onOpenFile,
  onActivate,
  onUnlock,
  onDelete,
}: Props) {
  const [filter, setFilter] = useState('');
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
          <img src={`${import.meta.env.BASE_URL}brand/privatopia-mark.png`} alt="" />
          <span>
            <strong>Map Your Sats</strong>
            <small>by Privatopia</small>
          </span>
        </div>
        <span className="eyebrow">LOCAL. PRIVATE. YOURS.</span>
        <h1>
          See where your sats came from.
          <br />
          <span>KYC, noKYC or mixed.</span>
        </h1>
        <p>
          Trace every coin in your wallets back to its source and see which ones are tied to your
          identity. Everything runs on your own node and stays encrypted in your browser.
        </p>
        <div className="welcome-actions">
          <button className="primary" onClick={onCreate}>
            <Plus size={17} />
            New workspace
          </button>
          <button onClick={onOpenFile}>
            <Upload size={16} />
            Open file
          </button>
        </div>
        <ul className="welcome-trust">
          <li>
            <Server size={15} aria-hidden="true" />
            <span>Runs on your own node</span>
          </li>
          <li>
            <LockKeyhole size={15} aria-hidden="true" />
            <span>Encrypted in your browser</span>
          </li>
          <li>
            <Waypoints size={15} aria-hidden="true" />
            <span>Trace coins to their source</span>
          </li>
          <li>
            <Wallet size={15} aria-hidden="true" />
            <span>KYC, noKYC and mixed coins</span>
          </li>
          <li>
            <PencilLine size={15} aria-hidden="true" />
            <span>Label senders and recipients</span>
          </li>
          <li>
            <Tags size={15} aria-hidden="true" />
            <span>BIP329 labels import/export</span>
          </li>
        </ul>
      </div>
      <div className="welcome-side">
        <div className="section-title">
          <h2>Saved in this browser</h2>
          <span>{saved.length}</span>
        </div>
        {saved.length > 1 && (
          <input
            className="saved-search"
            aria-label="Find saved workspace"
            placeholder="Find a workspace…"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        )}
        {saved.length === 0 ? (
          <div className="saved-empty">
            <FolderOpen size={32} />
            <div>
              <h3>Your next investigation starts here.</h3>
              <p>
                Wallets, graph paths, and annotations live together in a password-protected
                workspace.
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
                      {sessions.find((s) => s.data.id === entry.id)?.data.name ??
                        entry.publicName ??
                        `Encrypted workspace ${saved.length - i}`}
                    </strong>
                    <small>{formatLocalTimestamp(entry.savedAt) ?? 'Unknown time'}</small>
                    {sessions.find((session) => session.data.id === entry.id)?.data.description && (
                      <small className="workspace-description">
                        {sessions.find((session) => session.data.id === entry.id)?.data.description}
                      </small>
                    )}
                    {!entry.publicName &&
                      !sessions.some((session) => session.data.id === entry.id) && (
                        <small>Unlock once to reveal and save its public name.</small>
                      )}
                  </span>
                </button>
                {onDelete && (
                  <button
                    className="icon-button saved-delete"
                    aria-label={`Delete saved workspace ${entry.publicName ?? saved.length - i}`}
                    title={
                      sessions.some((session) => session.data.id === entry.id)
                        ? 'Lock the workspace before deleting its saved copy'
                        : 'Delete saved browser copy'
                    }
                    disabled={sessions.some((session) => session.data.id === entry.id)}
                    onClick={() => onDelete(entry)}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            ))}
            {!shown.length && <p className="small muted">No saved workspaces match this name.</p>}
          </div>
        )}
        <div className="welcome-note">
          <ShieldCheck size={20} />
          <p>
            <strong>Make sure to connect to your own back-end and Bitcoin/Electrum node.</strong>{' '}
            Wallet/xpub discovery happens in your browser, but the backend still receives requests
            for script-hash and transaction queries.
          </p>
        </div>
      </div>
    </main>
  );
}
