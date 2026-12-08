import { useTranslation } from '../../i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { formatLocalTimestamp } from '../../Controls/Display/transactionTime';
import {
  WorkspacePersistenceError,
  type SavedWorkspace,
} from '../../../Core/Workspace/Persistence';

import { Modal } from '../../Dialogs/Modal';
import { focusDialogField, PasswordControls, PasswordField } from './PasswordControls';
import { useWorkspaceRead } from './useWorkspaceRead';

export function UnlockWorkspaceDialog({
  entry,
  onUnlock,
  onClose,
}: {
  entry: SavedWorkspace;
  onUnlock: (e: SavedWorkspace, p: string, signal: AbortSignal) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslation();
  const [password, setPassword] = useState('');
  const passwordInput = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const read = useWorkspaceRead(onClose);
  // Large workspaces take seconds to decrypt and verify; show that the unlock is progressing.
  const [startedAt, setStartedAt] = useState(0);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  const elapsed = busy && now > startedAt ? Math.floor((now - startedAt) / 1000) : 0;
  return (
    <Modal title={t('Unlock workspace')} onClose={read.close}>
      <p className="muted">
        {t('Last saved:') + ' '}
        {formatLocalTimestamp(entry.savedAt) ?? 'Unknown'}
      </p>
      <PasswordControls
        label={t('Unlock workspace encryption')}
        disabled={busy}
        action={busy ? t('Decrypting…') : t('Unlock workspace')}
        onConfirm={async () => {
          if (busy) return;
          if (!password) {
            setError('Enter your workspace password.');
            focusDialogField(passwordInput.current);
            return;
          }
          setError('');
          setStartedAt(Date.now());
          setNow(Date.now());
          setBusy(true);
          const signal = read.start();
          try {
            await onUnlock(entry, password, signal);
            signal.throwIfAborted();
            onClose();
          } catch (error) {
            if (signal.aborted) return;
            setError(
              error instanceof WorkspacePersistenceError
                ? error.message
                : t(
                    'Could not unlock. Check your password. If browser data was cleared or is unavailable, restore an exported workspace backup.',
                  ),
            );
          }
          if (!signal.aborted) setBusy(false);
        }}
      >
        <PasswordField
          value={password}
          onChange={(value) => {
            setPassword(value);
            setError('');
          }}
          disabled={busy}
          autofocus
          inputRef={passwordInput}
          invalid={Boolean(error)}
          describedBy={error ? errorId : undefined}
        />
        <p className="small muted">
          {t('Workspaces lock on reload. Map Your Sats never stores your password.')}
        </p>
        {busy && (
          <p className="small muted unlock-progress" role="status">
            <LoaderCircle className="spin" size={13} aria-hidden="true" />
            {t('Decrypting and verifying wallets')}
            {elapsed ? ` · ${elapsed} s` : '…'}
          </p>
        )}
        {error && (
          <p id={errorId} className="error-text" role="alert">
            {error}
          </p>
        )}
      </PasswordControls>
    </Modal>
  );
}
