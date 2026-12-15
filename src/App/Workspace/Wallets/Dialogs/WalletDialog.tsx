import { useState } from 'react';
import type { Network } from '../../../../Core/Bitcoin';

import type { Wallet } from '../../../../Core/Workspace/Wallets/wallets';

import { Modal } from '../../../Dialogs/Modal';
import { BulkWalletImport } from './BulkWalletImport';
import { LndWalletImport } from './LndWalletImport';
import { LiquidWalletImport } from './LiquidWalletImport';
import type { LiquidWalletsController } from '../useLiquidWallets';
import './wallet-dialog.css';
import { SingleWalletForm } from './SingleWalletForm';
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
        <SingleWalletForm
          network={network}
          onAdd={(wallet) => {
            onAdd(wallet);
            onClose();
          }}
          onAddMany={
            onAddMany
              ? (wallets) => {
                  onAddMany(wallets);
                  onClose();
                }
              : undefined
          }
        />
      )}
    </Modal>
  );
}
