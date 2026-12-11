import { useState } from 'react';
import type { Network, ScriptType } from '../../../../Core/Bitcoin';

import { MAX_WALLET_NAME_LENGTH, type Wallet } from '../../../../Core/Workspace/Wallets/wallets';
import {
  deriveAddresses,
  inspectExtendedPublicKey,
} from '../../../../Core/Workspace/Wallets/walletDerivation';

import { Modal } from '../../../Dialogs/Modal';
import { BulkWalletImport } from './BulkWalletImport';
import { LndWalletImport } from './LndWalletImport';
import { LiquidWalletImport } from './LiquidWalletImport';
import type { LiquidWalletsController } from '../useLiquidWallets';
import './wallet-dialog.css';
import { Private } from '../../../Controls/Display/Private';
import { useTranslation } from '../../../i18n';

export function WalletDialog({
  network,
  existingWallets = [],
  addressesPerBranch,
  canDetect = false,
  onAdd,
  onAddMany,
  liquid,
  onLiquidAdded,
  onClose,
}: {
  network: Network;
  existingWallets?: readonly Wallet[];
  /** Addresses checked per branch on refresh, for the LND import's address budget. */
  addressesPerBranch: number;
  canDetect?: boolean;
  onAdd: (w: Wallet) => void;
  onAddMany?: (wallets: Wallet[]) => void;
  /** Offers adding a Liquid wallet from its CT descriptor. */
  liquid?: LiquidWalletsController;
  onLiquidAdded?: () => void;
  onClose: () => void;
}) {
  const t = useTranslation();
  const [mode, setMode] = useState<'one' | 'several' | 'lnd' | 'liquid'>('one');
  const modes = [
    'one',
    ...(onAddMany ? (['several', 'lnd'] as const) : []),
    ...(liquid ? (['liquid'] as const) : []),
  ] as const;
  const [name, setName] = useState('Personal wallet');
  const [key, setKey] = useState('');
  const [script, setScript] = useState<ScriptType>('p2wpkh');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  function inspect() {
    try {
      const info = inspectExtendedPublicKey(key.trim(), network);
      const type = info.suggestedScriptType ?? script;
      setScript(type);
      setPreview(deriveAddresses(key.trim(), network, type, 0, 0, 1)[0].address);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid extended public key.');
      setPreview('');
    }
  }
  return (
    <Modal
      title={t(mode === 'one' || mode === 'liquid' ? 'Add a wallet' : 'Add wallets')}
      onClose={onClose}
      className={mode === 'one' || mode === 'liquid' ? undefined : 'wallet-dialog-bulk'}
    >
      {modes.length > 1 && (
        <div className="wallet-dialog-modes" role="tablist" aria-label={t('Wallets to add')}>
          {modes.map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={mode === value ? 'active' : undefined}
              onClick={() => setMode(value)}
            >
              {value === 'one'
                ? t('One wallet')
                : value === 'several'
                  ? t('Several wallets')
                  : value === 'lnd'
                    ? 'LND / Umbrel'
                    : 'Liquid'}
            </button>
          ))}
        </div>
      )}
      {mode === 'liquid' && liquid ? (
        <LiquidWalletImport
          liquid={liquid}
          bitcoinNetwork={network}
          onAdded={() => {
            onLiquidAdded?.();
            onClose();
          }}
        />
      ) : mode === 'lnd' && onAddMany ? (
        <LndWalletImport
          network={network}
          existingWallets={existingWallets}
          addressesPerBranch={addressesPerBranch}
          onAdd={(wallets) => {
            onAddMany(wallets);
            onClose();
          }}
        />
      ) : mode === 'several' && onAddMany ? (
        <BulkWalletImport
          network={network}
          existingWallets={existingWallets}
          canDetect={canDetect}
          onAdd={(wallets) => {
            onAddMany(wallets);
            onClose();
          }}
        />
      ) : (
        <>
          <p className="muted">
            Import an account-level extended public key. Receive and change addresses are derived in
            your browser.
          </p>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) {
                setError('Enter a wallet name.');
                return;
              }
              try {
                deriveAddresses(key.trim(), network, script, 0, 0, 1);
                onAdd({
                  id: crypto.randomUUID(),
                  name: name.trim(),
                  key: key.trim(),
                  scriptType: script,
                  color: '#f7931a',
                  addresses: [],
                });
                onClose();
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Could not import wallet.');
              }
            }}
          >
            <label>
              Wallet name
              <input
                required
                data-autofocus
                maxLength={MAX_WALLET_NAME_LENGTH}
                value={name}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Extended public key
              <textarea
                className="mono"
                rows={3}
                spellCheck={false}
                required
                placeholder={network === 'mainnet' ? 'xpub / ypub / zpub' : 'tpub / upub / vpub'}
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  setPreview('');
                  try {
                    const info = inspectExtendedPublicKey(e.target.value.trim(), network);
                    if (info.suggestedScriptType) setScript(info.suggestedScriptType);
                  } catch {
                    /* Partial input is validated on preview or submission. */
                  }
                }}
              />
            </label>
            <label>
              Address type
              <select
                value={script}
                onChange={(e) => {
                  setScript(e.target.value as ScriptType);
                  setPreview('');
                }}
              >
                <option value="p2wpkh">Native SegWit · P2WPKH</option>
                <option value="p2sh-p2wpkh">Nested SegWit · P2SH-P2WPKH</option>
                <option value="p2pkh">Legacy · P2PKH</option>
                <option value="p2tr">Taproot · BIP86</option>
              </select>
            </label>
            <button type="button" onClick={inspect}>
              Preview first receive address
            </button>
            {preview && (
              <p className="mono wrap preview-address">
                <Private>{preview}</Private>
              </p>
            )}
            <p className="muted small">
              Single-key account public keys only. Confirm the preview against your wallet.
              Descriptors and multisig are not supported yet.
            </p>
            {error && (
              <p role="alert" className="error-text">
                {error}
              </p>
            )}
            <button type="submit" className="primary">
              Add wallet
            </button>
          </form>
        </>
      )}
    </Modal>
  );
}
