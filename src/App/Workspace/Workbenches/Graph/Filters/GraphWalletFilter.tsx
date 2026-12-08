import { useState } from 'react';
import { selectedWalletFilterIds } from './graphFilters';
import { useTranslation } from '../../../../i18n';
import type { GraphFilters } from '../../../../../Core/Workspace/view';
import { usePrivacyMode } from '../../../../privacyMode';
import './graph-filters.css';

interface WalletFilterProps {
  filters: GraphFilters;
  wallets: readonly { id: string; name: string; color?: string }[];
  onChange: (filters: GraphFilters) => void;
}

/** Wallet choices in the filter panel. */
export function WalletFilterOptions({
  filters,
  wallets,
  onChange,
  autofocus = false,
}: WalletFilterProps & { autofocus?: boolean }) {
  const t = useTranslation();
  const hidden = usePrivacyMode();
  const selected = selectedWalletFilterIds(filters);
  const [query, setQuery] = useState('');
  const options = [
    ...wallets,
    ...selected
      .filter((id) => !wallets.some((wallet) => wallet.id === id))
      .map((id) => ({ id, name: t('Removed wallet'), color: undefined, removed: true })),
  ];
  // Privacy mode numbers the wallets in their listed order, like the wallet picker.
  const shownName = (wallet: (typeof options)[number], index: number) =>
    hidden && !('removed' in wallet) ? t('Wallet {number}', { number: index + 1 }) : wallet.name;
  const matching = options.filter((wallet) =>
    wallet.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const update = (ids: string[]) =>
    onChange({ ...filters, walletId: undefined, walletIds: ids.length ? ids : undefined });
  return (
    <div className="wallet-filter-options">
      {selected.length > 0 && (
        <div className="wallet-filter-tools">
          <span className="small muted">{t('Matches any selected wallet')}</span>
          <button type="button" className="text-button" onClick={() => update([])}>
            {t('Clear')}
          </button>
        </div>
      )}
      {(options.length > 8 || query) && (
        <input
          type="search"
          data-autofocus={autofocus || undefined}
          aria-label={t('Find wallets')}
          placeholder={t('Find wallets')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <div className="wallet-filter-list" role="group" aria-label={t('Wallet choices')}>
        {matching.map((wallet, index) => (
          <label key={wallet.id} className="wallet-filter-option">
            <input
              type="checkbox"
              data-autofocus={autofocus && options.length <= 8 && index === 0 ? true : undefined}
              checked={selected.includes(wallet.id)}
              disabled={!selected.includes(wallet.id) && selected.length >= 100}
              title={
                !selected.includes(wallet.id) && selected.length >= 100
                  ? t('Clear a selection before adding another wallet (100 maximum).')
                  : undefined
              }
              onChange={(event) =>
                update(
                  event.target.checked
                    ? [...selected, wallet.id]
                    : selected.filter((id) => id !== wallet.id),
                )
              }
            />
            <span className="wallet-filter-dot" style={{ backgroundColor: wallet.color }} />
            <span>{shownName(wallet, options.indexOf(wallet))}</span>
          </label>
        ))}
        {!matching.length && (
          <p className="small muted">
            {options.length ? t('No matching wallets.') : t('No imported wallets.')}
          </p>
        )}
      </div>
    </div>
  );
}
