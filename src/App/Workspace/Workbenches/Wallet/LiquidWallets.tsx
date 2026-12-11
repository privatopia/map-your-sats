import { useId, useMemo } from 'react';
import { RefreshCw, Square, Trash2 } from 'lucide-react';
import {
  liquidWalletBalances,
  type LiquidWalletBalance,
} from '../../../../Core/Workspace/Wallets/liquidBalances';
import type { LiquidWallet } from '../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { Private } from '../../../Controls/Display/Private';
import { useTranslation } from '../../../i18n';
import { usePrivacyMode } from '../../../privacyMode';
import { LiquidBalanceTable } from '../../Wallets/LiquidBalanceTable';
import type { LiquidScanState, LiquidWalletsController } from '../../Wallets/useLiquidWallets';
import { PUBLIC_CHAIN_NOT_CONNECTED_REASON } from '../../../../buildMode';

/** What keeps the Liquid wallets from being scanned, if anything. */
function blocker(liquid: LiquidWalletsController): string | undefined {
  if (liquid.support === 'not-installed')
    return 'Liquid support is not installed in this version yet, so Liquid wallets are not scanned and their balances are unknown.';
  if (liquid.support === 'failed')
    return 'Liquid support could not be loaded, so Liquid wallets are not scanned. Reload the page to try again.';
  if (liquid.notConnected) return PUBLIC_CHAIN_NOT_CONNECTED_REASON;
  if (liquid.backend === 'unavailable')
    return 'This server has no Liquid network for this workspace, so Liquid wallets are not scanned.';
  if (liquid.backend === 'failed')
    return 'The server’s Liquid network could not be checked, so Liquid wallets are not scanned.';
  return undefined;
}

/**
 * The workspace's Liquid wallets with their balance per asset: L-BTC, EURx and USDt first, then
 * any other asset by its ID. A wallet that was never scanned, or whose outputs are not all
 * known, never shows a zero in place of the unknown.
 */
export function LiquidWallets({
  workspace,
  liquid,
  editable,
}: {
  workspace: Workspace;
  liquid: LiquidWalletsController;
  editable: boolean;
}) {
  const t = useTranslation();
  const headingId = useId();
  const wallets = workspace.wallets.liquid;
  const chain = workspace.chainData.liquid;
  const balances = useMemo(() => liquidWalletBalances(wallets, chain), [wallets, chain]);
  if (!wallets?.length) return null;
  const notice = blocker(liquid);
  return (
    <section className="your-wallets liquid-wallets" aria-labelledby={headingId}>
      <h2 id={headingId}>{t('Liquid wallets')}</h2>
      {notice && (
        <p className="small muted" role="status">
          {t(notice)}
        </p>
      )}
      <ul className="your-wallets-list liquid-wallet-list">
        {wallets.map((wallet, index) => (
          <LiquidWalletRow
            key={wallet.id}
            wallet={wallet}
            number={index + 1}
            balance={balances[index]}
            scan={liquid.scans[wallet.id]}
            canScan={liquid.canScan || (!!liquid.notConnected && liquid.support === 'ready')}
            editable={editable}
            onRefresh={() => liquid.refresh(wallet.id)}
            onCancel={() => liquid.cancel(wallet.id)}
            onRemove={() => liquid.remove(wallet.id)}
          />
        ))}
      </ul>
    </section>
  );
}

function LiquidWalletRow({
  wallet,
  number,
  balance,
  scan,
  canScan,
  editable,
  onRefresh,
  onCancel,
  onRemove,
}: {
  wallet: LiquidWallet;
  number: number;
  balance: LiquidWalletBalance;
  scan?: LiquidScanState;
  canScan: boolean;
  editable: boolean;
  onRefresh: () => void;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const t = useTranslation();
  const hidden = usePrivacyMode();
  const name = hidden ? t('Liquid wallet {number}', { number }) : wallet.name;
  const busy = scan?.status === 'queued' || scan?.status === 'scanning';
  const state = busy
    ? scan.progress?.transactions !== undefined
      ? t('Scanning: {addresses} addresses checked, {count} transactions', {
          addresses: scan.progress.done,
          count: scan.progress.transactions,
        })
      : t('Scanning…')
    : scan?.status === 'failed'
      ? t('Scan failed: {message}', {
          message: t(scan.message ?? 'The Liquid wallet scan failed.'),
        })
      : !wallet.scannedAt
        ? t('Not scanned')
        : !balance.complete
          ? t('Balance incomplete')
          : undefined;
  return (
    <li className="liquid-wallet">
      <span className="liquid-wallet-name">
        <span className="liquid-wallet-mark" style={{ background: wallet.color }} aria-hidden />
        <strong>
          <Private>{wallet.name}</Private>
        </strong>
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
      {wallet.scannedAt && <LiquidBalanceTable balance={balance} name={name} />}
    </li>
  );
}
