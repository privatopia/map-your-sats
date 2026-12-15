import { useId, useState } from 'react';
import type { Network } from '../../../../Core/Bitcoin';
import {
  MAX_WALLET_NAME_LENGTH,
  type MultisigScriptType,
} from '../../../../Core/Workspace/Wallets/wallets';
import type { MultisigPolicy } from '../../../../Core/Workspace/Wallets/multisig';
import {
  MULTISIG_IMPORT_NOTE_MESSAGES,
  MultisigImportError,
  multisigPreview,
  parseMultisigImport,
  type MultisigImport,
} from '../../../../Core/Workspace/Wallets/multisigImport';
import { useTranslation } from '../../../i18n';

const SCRIPT_TYPE_LABELS: Record<MultisigScriptType, string> = {
  p2wsh: 'Native SegWit multisig (P2WSH)',
  'p2sh-p2wsh': 'Nested SegWit multisig (P2SH-P2WSH)',
  p2sh: 'Legacy multisig (P2SH)',
};

type Parsed =
  | { kind: 'empty' }
  | { kind: 'error'; error: MultisigImportError }
  | { kind: 'ok'; result: MultisigImport; preview: { receive: string[]; change: string[] } };

function parse(
  text: string,
  network: Network,
  threshold: string,
  scriptType: MultisigScriptType | '',
): Parsed {
  if (!text.trim()) return { kind: 'empty' };
  try {
    const result = parseMultisigImport(text, network, {
      ...(threshold ? { threshold: Number(threshold) } : {}),
      ...(scriptType ? { scriptType } : {}),
    });
    return { kind: 'ok', result, preview: multisigPreview(result.policy, network) };
  } catch (error) {
    if (error instanceof MultisigImportError) return { kind: 'error', error };
    throw error;
  }
}

/**
 * Add a watch-only multisig wallet from a descriptor or wallet file. The form shows the policy
 * and the first receive and change addresses to compare with the wallet before anything is
 * added. Text with private keys or a recovery phrase is refused and not kept.
 */
export function MultisigWalletImport({
  network,
  onAdd,
}: {
  network: Network;
  /** Add the wallet; returns an error message to show, or nothing on success. */
  onAdd: (wallet: {
    name: string;
    policy: MultisigPolicy;
    startingIndex?: number;
  }) => string | undefined;
}) {
  const t = useTranslation();
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [threshold, setThreshold] = useState('');
  const [scriptType, setScriptType] = useState<MultisigScriptType | ''>('');
  const [failure, setFailure] = useState('');
  const errorId = useId();
  const parsed = parse(text, network, threshold, scriptType);
  const code = parsed.kind === 'error' ? parsed.error.code : undefined;
  const privateMaterial =
    code === 'extended-private-key' || code === 'wif' || code === 'seed' || code === 'raw-hex-key';
  const askThreshold = code === 'threshold-needed' || threshold !== '';
  const askScriptType = code === 'format-missing' || scriptType !== '';
  const error = failure || (parsed.kind === 'error' ? t(parsed.error.message) : '');
  const xpub = network === 'mainnet' ? 'xpub' : 'tpub';
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed.kind !== 'ok') return;
        const walletName = name.trim() || parsed.result.name || t('Multisig wallet');
        const result = onAdd({
          name: walletName.slice(0, MAX_WALLET_NAME_LENGTH),
          policy: parsed.result.policy,
          ...(parsed.result.startingIndex ? { startingIndex: parsed.result.startingIndex } : {}),
        });
        if (result) {
          setFailure(t(result));
          return;
        }
        setText('');
        setName('');
        setThreshold('');
        setScriptType('');
      }}
    >
      <label>
        {t('Wallet name')}
        <input
          data-autofocus
          maxLength={MAX_WALLET_NAME_LENGTH}
          placeholder={parsed.kind === 'ok' ? parsed.result.name : undefined}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label>
        {t('Multisig descriptor or wallet file')}
        <textarea
          className="mono"
          rows={6}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          required
          placeholder={`wsh(sortedmulti(2,[…]${xpub}…/<0;1>/*,…))`}
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          value={text}
          onChange={(event) => {
            setFailure('');
            setText(event.target.value);
          }}
        />
      </label>
      <p className="muted small">
        {t(
          'Paste a descriptor, a BSMS file, a Coldcard or BlueWallet vault export, a Caravan or Specter file, or Electrum cosigner keys. Only public keys are read; files with private keys or a recovery phrase are refused.',
        )}
      </p>
      {askThreshold && (
        <label>
          {t('Signatures required')}
          <input
            type="number"
            min={1}
            max={20}
            inputMode="numeric"
            value={threshold}
            onChange={(event) => setThreshold(event.target.value)}
          />
        </label>
      )}
      {askScriptType && (
        <label>
          {t('Script type')}
          <select
            value={scriptType}
            onChange={(event) => setScriptType(event.target.value as MultisigScriptType | '')}
          >
            <option value="">{t('Choose…')}</option>
            {(Object.keys(SCRIPT_TYPE_LABELS) as MultisigScriptType[]).map((type) => (
              <option key={type} value={type}>
                {t(SCRIPT_TYPE_LABELS[type])}
              </option>
            ))}
          </select>
        </label>
      )}
      {parsed.kind === 'ok' && (
        <section aria-label={t('Wallet preview')} className="stack">
          <p>
            {t('{threshold} of {count} · {type}', {
              threshold: parsed.result.policy.threshold,
              count: parsed.result.policy.cosigners.length,
              type: t(SCRIPT_TYPE_LABELS[parsed.result.policy.scriptType]),
            })}
            {parsed.result.policy.sorted ? '' : ` · ${t('keys in file order (multi)')}`}
          </p>
          <ul className="mono small">
            {parsed.result.policy.cosigners.map((cosigner) => (
              <li key={cosigner.key}>
                {cosigner.origin
                  ? `[${cosigner.origin.fingerprint}/${cosigner.origin.path}] `
                  : `[${t('no fingerprint')}] `}
                {`${cosigner.key.slice(0, 12)}…${cosigner.key.slice(-6)}`}
              </li>
            ))}
          </ul>
          <p className="small">{t('Compare these addresses with your wallet:')}</p>
          <dl className="mono small">
            <dt>{t('Receive')}</dt>
            {parsed.preview.receive.map((address) => (
              <dd key={address}>{address}</dd>
            ))}
            <dt>{t('Change')}</dt>
            {parsed.preview.change.map((address) => (
              <dd key={address}>{address}</dd>
            ))}
          </dl>
          {parsed.result.firstAddress && (
            <p className="muted small" role="status">
              {t('The first address in the file matches.')}
            </p>
          )}
          {parsed.result.notes.map((note) => (
            <p key={note} className="muted small" role="status">
              {t(MULTISIG_IMPORT_NOTE_MESSAGES[note])}
            </p>
          ))}
        </section>
      )}
      {error && (
        <p role="alert" className="error-text" id={errorId}>
          {error}
        </p>
      )}
      {privateMaterial && (
        <button type="button" onClick={() => setText('')}>
          {t('Clear the text')}
        </button>
      )}
      <button type="submit" className="primary" disabled={parsed.kind !== 'ok'}>
        {t('Add multisig wallet')}
      </button>
    </form>
  );
}
