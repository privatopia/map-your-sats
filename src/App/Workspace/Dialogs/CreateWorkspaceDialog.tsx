import { useTranslation } from '../../i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import type { Network } from '../../../Core/Bitcoin';
import { Modal } from '../../Dialogs/Modal';
import { focusDialogField, PasswordControls, PasswordField } from './PasswordControls';

export interface CreateWorkspaceRequest {
  name: string;
  description: string;
  network: Network;
  password: string;
}

export function CreateWorkspaceDialog({
  networks,
  onCreate,
  onClose,
}: {
  networks?: Network[];
  onCreate: (request: CreateWorkspaceRequest, signal: AbortSignal) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslation();
  const [name, setName] = useState('My investigation');
  const suggestedName = useRef(true);
  const [description, setDescription] = useState('');
  const [net, setNet] = useState<Network | undefined>(networks?.[0]);
  const selectedNet = net && networks?.includes(net) ? net : networks?.[0];
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmInput = useRef<HTMLInputElement>(null);
  const [invalidField, setInvalidField] = useState<'name' | 'password' | 'confirm'>();
  const errorId = useId();
  const passwordHintId = useId();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  function clearFieldError(field: 'name' | 'password' | 'confirm') {
    if (invalidField === field || (field === 'password' && invalidField === 'confirm')) {
      setInvalidField(undefined);
      setError('');
    }
  }
  const pending = useRef<AbortController | undefined>(undefined);
  const close = () => {
    pending.current?.abort();
    onClose();
  };
  useEffect(() => () => pending.current?.abort(), []);
  async function submit() {
    if (pending.current) return;
    if (!name.trim()) {
      setInvalidField('name');
      focusDialogField(nameInput.current);
      setError('Enter a workspace name.');
      return;
    }
    if (password.length < 8) {
      setInvalidField('password');
      focusDialogField(passwordInput.current);
      setError('Use at least 8 characters. A long, unique passphrase is better.');
      return;
    }
    if (password !== confirm) {
      setInvalidField('confirm');
      focusDialogField(confirmInput.current);
      setError('Passwords do not match.');
      return;
    }
    setInvalidField(undefined);
    if (!crypto.subtle) {
      setError('Encryption needs a secure browser context. Use localhost or HTTPS.');
      return;
    }
    if (!selectedNet || !networks?.includes(selectedNet)) {
      setError('Cannot discover supported networks. Check the backend connection.');
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      await onCreate(
        {
          name: name.trim(),
          description: description.trim(),
          network: selectedNet,
          password,
        },
        controller.signal,
      );
      controller.signal.throwIfAborted();
      onClose();
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          error instanceof Error
            ? error.message
            : t('Could not create the workspace. Please try again.'),
        );
    }
    if (!controller.signal.aborted) {
      pending.current = undefined;
      setBusy(false);
    }
  }
  return (
    <Modal
      title={t('Create a workspace')}
      onClose={close}
      fallbackFocusSelector=".help-menu > button"
    >
      <p className="muted">
        {t('A private space for your wallets, transactions, labels, and investigations.')}
      </p>
      <PasswordControls
        label={t('Create workspace encryption')}
        onConfirm={submit}
        disabled={busy || !selectedNet || !networks?.includes(selectedNet)}
        action={
          <>
            {busy ? t('Preparing workspace…') : t('Create workspace')} <ArrowRight size={16} />
          </>
        }
      >
        <label>
          {t('Name (public)')}
          <span className="small muted">
            {t('Stays visible when locked. Keep private details in the description.')}
          </span>
          <input
            disabled={busy}
            ref={nameInput}
            aria-invalid={invalidField === 'name' || undefined}
            aria-describedby={invalidField === 'name' ? errorId : undefined}
            data-autofocus
            required
            maxLength={100}
            value={name}
            onFocus={(e) => {
              if (suggestedName.current) e.currentTarget.select();
            }}
            onMouseDown={(e) => {
              if (!suggestedName.current) return;
              // Preserve replacement when the suggested field is already focused.
              // Native pointer placement would otherwise collapse its selection.
              e.preventDefault();
              e.currentTarget.focus();
              e.currentTarget.select();
            }}
            onChange={(e) => {
              suggestedName.current = false;
              setName(e.target.value);
              clearFieldError('name');
            }}
          />
        </label>
        <label>
          {t('Description (encrypted, optional)')}
          <textarea
            disabled={busy}
            aria-label={t('Workspace description')}
            maxLength={10000}
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <label>
          {t('Bitcoin network')}
          {networks?.length === 1 ? (
            <input disabled={busy} readOnly value={selectedNet} />
          ) : networks?.length ? (
            <select
              disabled={busy}
              value={selectedNet ?? ''}
              onChange={(e) => setNet(e.target.value as Network)}
            >
              {networks.map((network) => (
                <option key={network} value={network}>
                  {network === 'mainnet' ? 'Mainnet' : 'Testnet4'}
                </option>
              ))}
            </select>
          ) : (
            <input disabled={busy} readOnly value="Unavailable" />
          )}
        </label>
        <PasswordField
          value={password}
          onChange={(value) => {
            setPassword(value);
            clearFieldError('password');
          }}
          disabled={busy}
          inputRef={passwordInput}
          invalid={invalidField === 'password'}
          describedBy={`${passwordHintId}${invalidField === 'password' ? ` ${errorId}` : ''}`}
        />
        <p id={passwordHintId} className="small muted">
          {t('At least 8 characters. Use a long, unique passphrase.')}
        </p>
        <PasswordField
          label="Confirm password"
          value={confirm}
          onChange={(value) => {
            setConfirm(value);
            clearFieldError('confirm');
          }}
          disabled={busy}
          inputRef={confirmInput}
          invalid={invalidField === 'confirm'}
          describedBy={invalidField === 'confirm' ? errorId : undefined}
        />
        <p className="security-note">
          <LockKeyhole size={16} />{' '}
          <strong>
            {t(
              'Contents are encrypted. Map Your Sats never stores your password, your password cannot be recovered.',
            )}
          </strong>
        </p>
        {error && (
          <p id={errorId} role="alert" className="error-text">
            {t(error)}
          </p>
        )}
        {!networks?.length && (
          <p role="alert" className="error-text">
            {t('Cannot discover supported networks. Check the backend connection.')}
          </p>
        )}
      </PasswordControls>
    </Modal>
  );
}
