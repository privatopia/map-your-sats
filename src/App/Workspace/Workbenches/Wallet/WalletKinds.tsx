import { useId } from 'react';
import { Pencil, RefreshCw, Square, Trash2 } from 'lucide-react';
import type { AddressSetWallet, MultisigWallet } from '../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { Private } from '../../../Controls/Display/Private';
import { useTranslation } from '../../../i18n';
import { usePrivacyMode } from '../../../privacyMode';
import type { WalletKindScanState, WalletKindsController } from '../../Wallets/useWalletKinds';
import { PUBLIC_CHAIN_NOT_CONNECTED_REASON } from '../../../../buildMode';

/**
 * The workspace's multisig and address-list wallets, with Refresh, Rename and Stop watching.
 * Their coins count as the user's in Provenance and Flow like a single-key wallet's.
 */
export function WalletKinds({
  workspace,
  kinds,
  editable,
  onRename,
}: {
  workspace: Workspace;
  kinds: WalletKindsController;
  editable: boolean;
  onRename?: (walletId: string) => void;
}) {
  const t = useTranslation();
  const headingId = useId();
  const multisig = workspace.wallets.multisig ?? [];
  const lists = workspace.wallets.addressSets ?? [];
  if (!multisig.length && !lists.length) return null;
  const canScan = kinds.canScan || !!kinds.notConnected;
  const rows = [
    ...multisig.map((wallet) => ({
      wallet,
      kind: t('{threshold} of {count} multisig', {
        threshold: wallet.threshold,
        count: wallet.cosigners.length,
      }),
    })),
    ...lists.map((wallet) => ({
      wallet,
      kind: t('Address list, {count} addresses', { count: wallet.addresses.length }),
    })),
  ];
  return (
    <section className="your-wallets wallet-kinds" aria-labelledby={headingId}>
      <h2 id={headingId}>{t('Multisig and address-list wallets')}</h2>
      {kinds.notConnected && (
        <p className="small muted" role="status">
          {t(PUBLIC_CHAIN_NOT_CONNECTED_REASON)}
        </p>
      )}
      <ul className="your-wallets-list liquid-wallet-list">
        {rows.map(({ wallet, kind }, index) => (
          <WalletKindRow
            key={wallet.id}
            wallet={wallet}
            kind={kind}
            number={index + 1}
            scan={kinds.scans[wallet.id]}
            canScan={canScan}
            editable={editable}
            onRefresh={() => kinds.refresh(wallet.id)}
            onCancel={() => kinds.cancel(wallet.id)}
            onRename={onRename && (() => onRename(wallet.id))}
            onRemove={() => kinds.remove(wallet.id)}
          />
        ))}
      </ul>
    </section>
  );
}

function WalletKindRow({
  wallet,
  kind,
  number,
  scan,
  canScan,
  editable,
  onRefresh,
  onCancel,
  onRename,
  onRemove,
}: {
  wallet: MultisigWallet | AddressSetWallet;
  kind: string;
  number: number;
  scan?: WalletKindScanState;
  canScan: boolean;
  editable: boolean;
  onRefresh: () => void;
  onCancel: () => void;
  onRename?: () => void;
  onRemove: () => void;
}) {
  const t = useTranslation();
  const hidden = usePrivacyMode();
  const name = hidden ? t('Wallet {number}', { number }) : wallet.name;
  const busy = scan?.status === 'queued' || scan?.status === 'scanning';
  const state = busy
    ? scan.progress?.transactions !== undefined
      ? t('Scanning: {addresses} addresses checked, {count} transactions', {
          addresses: scan.progress.done,
          count: scan.progress.transactions,
        })
      : t('Scanning…')
    : scan?.status === 'failed'
      ? t('Scan failed: {message}', { message: t(scan.message ?? 'The wallet scan failed.') })
      : !wallet.scannedAt
        ? t('Not scanned')
        : !wallet.scanComplete
          ? t('Scan incomplete')
          : scan?.status === 'partial'
            ? t('Coin check incomplete')
            : wallet.historyLimitAddresses?.length === 1
              ? t('1 address skipped: history exceeds the server limit')
              : wallet.historyLimitAddresses?.length
                ? t('{count} addresses skipped: history exceeds the server limit', {
                    count: wallet.historyLimitAddresses.length,
                  })
                : undefined;
  return (
    <li className="liquid-wallet" data-wallet-kind={'cosigners' in wallet ? 'multisig' : 'list'}>
      <span className="liquid-wallet-name">
        <span className="liquid-wallet-mark" style={{ background: wallet.color }} aria-hidden />
        <strong>
          <Private>{wallet.name}</Private>
        </strong>
        <small className="muted">{kind}</small>
      </span>
      {state && (
        <small className="muted" role={busy || scan?.status === 'failed' ? 'status' : undefined}>
          {state}
        </small>
      )}
      <span className="your-wallets-actions compact-controls">
        {busy ? (
          <button
            type="button"
            aria-label={t('Stop scanning {name}', { name })}
            title={t('Stop scanning')}
            onClick={onCancel}
          >
            <Square size={13} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            disabled={!canScan}
            aria-label={t('Refresh {name}', { name })}
            title={t('Refresh')}
            onClick={onRefresh}
          >
            <RefreshCw size={13} aria-hidden="true" />
          </button>
        )}
        {onRename && (
          <button
            type="button"
            disabled={!editable}
            aria-label={t('Rename {name}', { name })}
            title={t('Rename')}
            onClick={onRename}
          >
            <Pencil size={13} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          disabled={!editable}
          aria-label={t('Stop watching {name}', { name })}
          title={t('Stop watching')}
          onClick={onRemove}
        >
          <Trash2 size={13} aria-hidden="true" />
        </button>
      </span>
    </li>
  );
}
