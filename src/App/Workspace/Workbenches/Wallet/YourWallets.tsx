import { useId, useMemo } from 'react';
import { useTranslation } from '../../../i18n';
import { Amount } from '../../../Controls/Display/Amount';
import { Private } from '../../../Controls/Display/Private';
import { usePrivacyMode, usePrivate } from '../../../privacyMode';
import { addressBalanceSats } from '../../../../Core/ChainData/observations';
import { setAddressOwnership } from '../../../../Core/Workspace/Annotations/ownWallets';
import { canonicalAddress } from '../../../../Core/Workspace/entityReferences';
import { holdingsByLocation } from '../../../../Core/Workspace/Trades/holdingsByLocation';
import { verifiedWalletAddresses } from '../../../../Core/Workspace/Wallets/walletRecords';
import type { Workspace } from '../../../../Core/Workspace/workspace';

/** Addresses the user confirmed outside imported wallets, with their latest loaded evidence. */
export function confirmedLooseAddresses(workspace: Workspace) {
  const imported = new Set(
    workspace.wallets.definitions.flatMap((wallet) =>
      verifiedWalletAddresses(wallet, workspace.network).map((item) =>
        canonicalAddress(item.address),
      ),
    ),
  );
  const { addressBalances, addressUtxos, addressHistories } = workspace.chainData;
  return (workspace.annotations.ownWallets ?? [])
    .filter((decision) => decision.status === 'confirmed')
    .flatMap((decision) =>
      decision.addresses
        .filter((address) => !imported.has(address))
        .map((address) => {
          const latest = [addressBalances?.[address], addressUtxos?.[address]]
            .filter((o) => o && o.network === workspace.network)
            .sort((a, b) => Date.parse(b!.checkedAt) - Date.parse(a!.checkedAt))[0];
          return {
            address,
            name: decision.name,
            // Without an observation the balance and history stay unknown, never zero.
            sats: addressBalanceSats(latest),
            checkedAt: latest?.checkedAt,
            transactions: addressHistories?.[address]?.history.length,
          };
        }),
    );
}

/** Every imported wallet and every address the user confirmed as theirs. */
export function YourWallets({
  workspace,
  selectedWallet,
  editable,
  onSelectWallet,
  onChange,
  onShowAddress,
}: {
  workspace: Workspace;
  selectedWallet?: string;
  editable: boolean;
  onSelectWallet: (id: string) => void;
  onChange: (update: (workspace: Workspace) => Workspace) => void;
  onShowAddress?: (address: string) => void;
}) {
  const t = useTranslation();
  const headingId = useId();
  const hidden = usePrivacyMode();
  const reveal = usePrivate();
  const wallets = useMemo(() => {
    const ids = new Set(workspace.wallets.definitions.map((wallet) => wallet.id));
    return holdingsByLocation(workspace, []).filter((row) => ids.has(row.id));
  }, [workspace]);
  const addresses = useMemo(() => confirmedLooseAddresses(workspace), [workspace]);
  const addressesId = useId();
  if (!wallets.length && !addresses.length) return null;
  const id = workspace.id,
    network = workspace.network;
  return (
    <section className="your-wallets" aria-labelledby={headingId}>
      <h2 id={headingId}>{t('Your wallets')}</h2>
      {wallets.length > 0 && (
        <ul className="your-wallets-list">
          {wallets.map((wallet, index) => (
            <li key={wallet.id}>
              <button
                type="button"
                aria-current={wallet.id === selectedWallet || undefined}
                aria-label={hidden ? t('Wallet {number}', { number: index + 1 }) : undefined}
                onClick={() => onSelectWallet(wallet.id)}
              >
                <Private>{wallet.name}</Private>
              </button>
              <Amount value={wallet.sats} unknown={t('Balance not checked')} />
              {wallet.status === 'partial' && (
                <small className="muted">{t('Partial balance')}</small>
              )}
            </li>
          ))}
        </ul>
      )}
      {addresses.length > 0 && (
        <section aria-labelledby={addressesId}>
          <h3 id={addressesId}>{t('Your addresses')}</h3>
          <ul className="your-wallets-list">
            {addresses.map((item) => (
              <li key={item.address}>
                <code>
                  <Private>{item.address}</Private>
                </code>
                {item.name && (
                  <span>
                    <Private>{item.name}</Private>
                  </span>
                )}
                <Amount
                  value={item.sats}
                  unknown={t('Balance not checked')}
                  className={item.sats === undefined ? 'muted' : undefined}
                />
                <small className="muted">
                  {item.transactions === undefined
                    ? t('History not loaded')
                    : t(item.transactions === 1 ? '{count} transaction' : '{count} transactions', {
                        count: item.transactions.toLocaleString(),
                      })}
                </small>
                <span className="your-wallets-actions compact-controls">
                  {onShowAddress && (
                    <button type="button" onClick={() => onShowAddress(item.address)}>
                      {t('Show in Transaction view')}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!editable}
                    aria-label={t('Remove {address} from your addresses', {
                      address: reveal(item.address),
                    })}
                    onClick={() =>
                      onChange((current) =>
                        current.id === id && current.network === network
                          ? setAddressOwnership(current, [item.address], 'unknown')
                          : current,
                      )
                    }
                  >
                    {t('Remove')}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
