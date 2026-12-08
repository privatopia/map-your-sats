import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { addressReference } from '../../../../../Core/Workspace/entityReferences';
import type { Wallet } from '../../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../../Core/Workspace/workspace';

import { listWalletAddresses } from '../../../../../Core/Workspace/Wallets/walletRecords';
import { ResponsiveIdentifier } from '../../../../Controls/Display/ResponsiveIdentifier';
import { usePrivate } from '../../../../privacyMode';
import { useTranslation } from '../../../../i18n';

const PAGE_SIZE = 40;

export function WalletAddressesPanel({
  workspace,
  wallet,
  selectedId,
  busy,
  onSelect,
}: {
  workspace: Workspace;
  wallet: Wallet;
  selectedId?: string;
  busy: boolean;
  onSelect: (id: string) => void;
}) {
  const t = useTranslation();
  const addresses = useMemo(
    () =>
      listWalletAddresses(
        {
          network: workspace.network,
          chainData: { transactions: workspace.chainData.transactions },
        },
        wallet,
      ),
    [workspace.network, workspace.chainData.transactions, wallet],
  );
  const mask = usePrivate();
  const [query, setQuery] = useState('');
  const [requestedPage, setPage] = useState(0);
  const search = query.trim().toLowerCase();
  const filtered = addresses.filter((record) => {
    const annotation = workspace.annotations.entities[addressReference(record.address)];
    return (
      !search ||
      [
        record.address,
        record.path,
        record.branch ? 'change' : 'receive',
        annotation?.label,
        annotation?.note,
      ].some((value) => value?.toLowerCase().includes(search))
    );
  });
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1));
  return (
    <section className="wallet-records" aria-label={t('Wallet addresses')}>
      <div className="wallet-records-heading">
        <h2 className="panel-title" title={mask(wallet.name)}>
          {mask(wallet.name)}
        </h2>
      </div>
      <p className="small muted">
        {t('{count} discovered addresses · receive then change', { count: addresses.length })}
      </p>
      <p className="small muted">
        {t('Output counts use loaded transactions, including spent outputs.')}
      </p>
      {!wallet.scanComplete && (
        <p className="small muted">{t('Partial wallet scan. More addresses may exist.')}</p>
      )}
      <input
        type="search"
        aria-label={t('Filter wallet addresses')}
        placeholder={t('Filter addresses, labels or paths')}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setPage(0);
        }}
      />
      <div className="wallet-record-list">
        {filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((record) => {
          const id = addressReference(record.address);
          const annotation = workspace.annotations.entities[id];
          return (
            <button
              key={id}
              className={`wallet-record-row ${id === selectedId ? 'selected' : ''}`}
              aria-label={t('Select wallet address {address}', { address: mask(record.address) })}
              aria-pressed={id === selectedId}
              disabled={busy}
              title={`${mask(record.address)}\n${record.path}`}
              onClick={() => onSelect(id)}
            >
              <span className="wallet-record-title">
                <span aria-hidden="true">{annotation?.icon}</span>
                <strong>
                  {(annotation?.label && mask(annotation.label)) || (
                    <ResponsiveIdentifier value={record.address} />
                  )}
                </strong>
              </span>
              {annotation?.label && (
                <span className="mono muted">
                  <ResponsiveIdentifier value={record.address} />
                </span>
              )}
              <span className="wallet-record-meta">
                <span>
                  {record.branch ? 'Change' : 'Receive'} / {record.index}
                </span>
                <span
                  title={t(
                    'Outputs in loaded transactions, spent or unspent. Not a complete history or UTXO count.',
                  )}
                >
                  {t(
                    record.loadedOutputCount === 1
                      ? '{count} loaded output'
                      : '{count} loaded outputs',
                    { count: record.loadedOutputCount },
                  )}
                </span>
              </span>
            </button>
          );
        })}
        {!filtered.length && (
          <p className="small muted">
            {t(search ? 'No matching addresses.' : 'Scan this wallet to discover addresses.')}
          </p>
        )}
      </div>
      {filtered.length > PAGE_SIZE && (
        <nav className="wallet-record-pages" aria-label={t('Wallet address pages')}>
          <button
            className="icon-button"
            aria-label={t('Previous wallet addresses page')}
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            <ArrowLeft size={15} />
          </button>
          <span>
            {t('{from}–{to} of {total}', {
              from: page * PAGE_SIZE + 1,
              to: Math.min((page + 1) * PAGE_SIZE, filtered.length),
              total: filtered.length,
            })}
          </span>
          <button
            className="icon-button"
            aria-label={t('Next wallet addresses page')}
            disabled={(page + 1) * PAGE_SIZE >= filtered.length}
            onClick={() => setPage(page + 1)}
          >
            <ArrowRight size={15} />
          </button>
        </nav>
      )}
    </section>
  );
}
