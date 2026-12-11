import { useEffect, useId, useState } from 'react';
import { MAX_WALLET_NAME_LENGTH } from '../../../../Core/Workspace/Wallets/wallets';
import { useTranslation } from '../../../i18n';
import type { LiquidWalletsController } from '../useLiquidWallets';

/**
 * Add a watch-only Liquid wallet from its CT descriptor. The descriptor carries the wallet's
 * master blinding key, the one secret the import accepts; the form says where it stays.
 */
export function LiquidWalletImport({
  liquid,
  bitcoinNetwork,
  onAdded,
}: {
  liquid: LiquidWalletsController;
  bitcoinNetwork: 'mainnet' | 'testnet4';
  onAdded: () => void;
}) {
  const t = useTranslation();
  const { prepare } = liquid;
  useEffect(() => prepare(), [prepare]);
  const [name, setName] = useState(t('Liquid wallet'));
  const [descriptor, setDescriptor] = useState('');
  const [error, setError] = useState('');
  const keyNoteId = useId();
  const errorId = useId();
  if (liquid.support === 'idle' || liquid.support === 'loading')
    return (
      <p role="status" className="muted">
        {t('Loading Liquid support…')}
      </p>
    );
  if (liquid.support === 'not-installed')
    return (
      <p role="status" className="liquid-unavailable">
        {t(
          'Liquid support is not installed in this version yet, so Liquid wallets cannot be added.',
        )}
      </p>
    );
  if (liquid.support === 'failed')
    return (
      <p role="alert" className="error-text">
        {t('Liquid support could not be loaded. Reload the page to try again.')}
      </p>
    );
  const xpub = bitcoinNetwork === 'mainnet' ? 'xpub' : 'tpub';
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) {
          setError(t('Enter a wallet name.'));
          return;
        }
        const failure = liquid.add({ name, descriptor });
        if (failure) {
          setError(t(failure));
          return;
        }
        setDescriptor('');
        onAdded();
      }}
    >
      <label>
        {t('Wallet name')}
        <input
          required
          data-autofocus
          maxLength={MAX_WALLET_NAME_LENGTH}
          value={name}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label>
        {t('CT descriptor')}
        <textarea
          className="mono"
          rows={4}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          required
          placeholder={`ct(slip77(…),elwpkh(${xpub}…/<0;1>/*))`}
          aria-describedby={error ? `${keyNoteId} ${errorId}` : keyNoteId}
          aria-invalid={error ? true : undefined}
          value={descriptor}
          onChange={(event) => {
            setDescriptor(event.target.value);
            setError('');
          }}
        />
      </label>
      <p className="muted small" id={keyNoteId}>
        {t(
          'The descriptor holds the wallet’s blinding key, which reveals amounts but cannot spend. It stays in this browser and in the encrypted workspace, and is never sent to the server or written to an export. Recognised spending keys are refused.',
        )}
      </p>
      {liquid.notConnected ? (
        <p className="muted small" role="status">
          {t(
            'This workspace is not connected to a public server yet. After you add the wallet, the site asks whether it may load its chain data.',
          )}
        </p>
      ) : (
        liquid.backend === 'unavailable' && (
          <p className="muted small" role="status">
            {t(
              'This server has no Liquid network for this workspace. The wallet is scanned once one is set up.',
            )}
          </p>
        )
      )}
      {liquid.backend === 'failed' && (
        <p className="muted small" role="status">
          {t('The server’s Liquid network could not be checked. The wallet is scanned later.')}
        </p>
      )}
      {error && (
        <p role="alert" className="error-text" id={errorId}>
          {error}
        </p>
      )}
      <button type="submit" className="primary">
        {t('Add Liquid wallet')}
      </button>
    </form>
  );
}
