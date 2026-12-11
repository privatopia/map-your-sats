import { useTranslation } from '../../../i18n';
import { useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  Download,
  Info,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Settings,
  TriangleAlert,
  Upload,
  Wallet as WalletIcon,
} from 'lucide-react';
import { Amount } from '../../../Controls/Display/Amount';
import { usePrivateText } from '../../../Controls/Display/usePrivateText';
import { usePrivacyMode } from '../../../privacyMode';
import { Modal } from '../../../Dialogs/Modal';
import { formatLocalTimestamp } from '../../../Controls/Display/transactionTime';
import type { WalletReviewCoverage } from '../../../../Core/Workspace/Wallets/walletReview';
import type { WalletWorkbenchContext } from './walletWorkbenchContext';
import { WalletDetailsDialog } from './WalletDetailsDialog';
import { walletDiscoveryStatus } from './walletDiscoveryStatus';
import { HOSTED_MODE } from '../../../../buildMode';

export function WalletOverview({
  workspace,
  wallet,
  coverage,
  canLoadChainData,
  busy,
  chainDataDisabledReason,
  chainConsentNeeded,
  chainDataOffline,
  onSelectWallet,
  onEditWallet,
  onExchangeLabels,
  onAddWallet,
  onRefresh,
  active,
  coinIssues,
  discovery,
  refresh,
}: Pick<
  WalletWorkbenchContext,
  | 'workspace'
  | 'canLoadChainData'
  | 'busy'
  | 'chainDataDisabledReason'
  | 'chainConsentNeeded'
  | 'chainDataOffline'
  | 'onSelectWallet'
  | 'onEditWallet'
  | 'onExchangeLabels'
  | 'onAddWallet'
  | 'onRefresh'
  | 'discovery'
  | 'refresh'
> & {
  wallet: NonNullable<WalletWorkbenchContext['wallet']>;
  coverage: WalletReviewCoverage;
  active: boolean;
  coinIssues?: string;
}) {
  const t = useTranslation();
  const [menuFor, setMenuFor] = useState<string>();
  const menu = active && menuFor === wallet.id;
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const actionsId = useId();
  const hidden = usePrivacyMode();
  const revealText = usePrivateText(workspace);
  const loading = refresh?.loading && refresh.walletId === wallet.id;
  const partial = !coverage.scanComplete || coverage.utxoPartial || !!coverage.utxoLoadedSpenders;
  const scanStatus = walletDiscoveryStatus(wallet);
  const refreshIssue =
    refresh?.walletId === wallet.id && !loading
      ? refresh.error ||
        (refresh.message.startsWith('Refresh interrupted') ? 'Refresh interrupted' : '')
      : '';
  const coverageIssue = coverage.utxoLoadedSpenders
    ? 'Balance needs refresh'
    : !coverage.scanComplete
      ? (scanStatus?.text ??
        (coverage.pendingTransactions
          ? `${coverage.pendingTransactions} transactions still need loading`
          : wallet.scannedAt
            ? 'Address search incomplete'
            : ''))
      : coverage.utxoPartial
        ? 'Coin checks incomplete'
        : '';
  const addressLimit = scanStatus && scanStatus.recovery !== 'refresh';
  const issue =
    (addressLimit
      ? scanStatus.text
      : refreshIssue === 'Refresh interrupted'
        ? refreshIssue
        : coverageIssue) ||
    coinIssues ||
    refreshIssue;
  const recovery = addressLimit ? scanStatus.recovery : 'refresh';
  // Skipped addresses are a warning on an otherwise usable scan, not a failed refresh.
  const skipped = wallet.historyLimitAddresses?.length ?? 0;
  const skippedNote = skipped
    ? `${skipped} ${skipped === 1 ? 'address' : 'addresses'} skipped: history exceeds the server limit`
    : '';
  // Offline by design (hosted and not connected, or the demo), missing chain data is the
  // expected state rather than a problem. Once connected, a failure keeps its warning style.
  const browserOnlyNotice =
    HOSTED_MODE &&
    !!chainDataOffline &&
    !canLoadChainData &&
    !coinIssues &&
    !(!loading && issue) &&
    !skippedNote;
  useEffect(() => {
    if (!menu) return;
    const items = () => [
      ...(menuRef.current?.querySelectorAll<HTMLButtonElement>('.dropdown button:not(:disabled)') ??
        []),
    ];
    items()[0]?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuFor(undefined);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuFor(undefined);
        triggerRef.current?.focus({ preventScroll: true });
      }
      const buttons = items();
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (index < 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? buttons.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
    };
  }, [menu]);
  return (
    <>
      <header className="wallet-review-header" data-tour="wallet-overview">
        <div className="wallet-picker-row">
          <label className="wallet-picker">
            <WalletIcon size={19} style={{ color: wallet.color }} aria-hidden="true" />
            <select
              aria-label={t('Selected wallet')}
              value={wallet.id}
              onChange={(event) => onSelectWallet(event.target.value)}
            >
              {workspace.wallets.definitions.map((item, index) => (
                <option key={item.id} value={item.id}>
                  {hidden ? t('Wallet {number}', { number: index + 1 }) : item.name}
                </option>
              ))}
            </select>
          </label>
          <div
            className="wallet-header-balance"
            aria-label={t('Wallet balance at last coin check')}
          >
            {coverage.utxoCount === undefined ? (
              <span className="muted">{t('Balance not checked')}</span>
            ) : (
              <div className="wallet-header-amount">
                <Amount as="strong" value={coverage.utxoBalanceSats} />
                {partial && <span className="warning">{t('Partial balance')}</span>}
              </div>
            )}
            <small className="muted">
              {t('Last refresh:')}{' '}
              {wallet.refreshedAt ? (
                <time dateTime={wallet.refreshedAt}>
                  {formatLocalTimestamp(wallet.refreshedAt)}
                </time>
              ) : (
                'Never'
              )}
            </small>
          </div>
        </div>
        <div className="wallet-review-controls compact-controls">
          <button
            className="primary"
            aria-label={t('Refresh wallet')}
            aria-busy={!!loading}
            disabled={(!canLoadChainData && !chainConsentNeeded) || busy}
            title={chainDataDisabledReason ?? 'Update wallet history, coins and analysis'}
            onClick={onRefresh}
          >
            <RefreshCw size={14} className={loading ? 'spin' : undefined} /> {t('Refresh')}
          </button>
          <div
            className="workspace-menu wallet-actions-menu"
            ref={menuRef}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setMenuFor(undefined);
            }}
          >
            <button
              ref={triggerRef}
              aria-label={t('Wallet actions')}
              aria-haspopup="menu"
              aria-controls={menu ? actionsId : undefined}
              aria-expanded={menu}
              onClick={() => setMenuFor(menu ? undefined : wallet.id)}
            >
              <MoreHorizontal size={16} />
            </button>
            {menu && (
              <div className="dropdown" id={actionsId} role="menu" aria-label={t('Wallet actions')}>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuFor(undefined);
                    setDetailsOpen(true);
                  }}
                >
                  <Info size={13} /> {t('Wallet details…')}
                </button>
                <button
                  role="menuitem"
                  disabled={workspace.demo}
                  onClick={() => {
                    setMenuFor(undefined);
                    onAddWallet();
                  }}
                >
                  <Plus size={13} /> {t('Add wallet…')}
                </button>
                {onExchangeLabels && (
                  <>
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenuFor(undefined);
                        onExchangeLabels('import');
                      }}
                    >
                      <Upload size={13} /> {t('Import wallet metadata')}
                    </button>
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenuFor(undefined);
                        onExchangeLabels('export');
                      }}
                    >
                      <Download size={13} /> {t('Export wallet metadata')}
                    </button>
                  </>
                )}
                {discovery && (
                  <>
                    <hr />
                    <button
                      role="menuitemcheckbox"
                      aria-checked={discovery.monitorActivity}
                      onClick={() => {
                        discovery.setMonitorActivity(!discovery.monitorActivity);
                        setMenuFor(undefined);
                      }}
                    >
                      <Check
                        size={13}
                        style={{ visibility: discovery.monitorActivity ? 'visible' : 'hidden' }}
                      />{' '}
                      {t('Automatic refresh')}
                    </button>
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenuFor(undefined);
                        setSettingsOpen(true);
                      }}
                    >
                      <Settings size={13} /> {t('Refresh settings…')}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
        {(!canLoadChainData || coinIssues || (!loading && issue) || skippedNote) && (
          <div
            className={`wallet-review-callout${browserOnlyNotice ? '' : ' tone-attention'} wallet-refresh-notice compact-controls`}
            role="status"
          >
            {browserOnlyNotice ? (
              <Info size={16} aria-hidden="true" />
            ) : (
              <TriangleAlert size={16} aria-hidden="true" />
            )}
            <div className="wallet-refresh-notice-content">
              {!loading && issue && <p>{revealText(issue)}</p>}
              {!loading && refreshIssue && refreshIssue !== issue && (
                <p>{revealText(refreshIssue)}</p>
              )}
              {coinIssues && (loading || coinIssues !== issue) && <p>{revealText(coinIssues)}</p>}
              {!loading && addressLimit && scanStatus.hint && <p>{scanStatus.hint}</p>}
              {skippedNote && <p>{skippedNote}</p>}
              {!canLoadChainData && <p>{chainDataDisabledReason ?? 'Chain data unavailable'}</p>}
            </div>
            {!loading && recovery === 'settings' && discovery ? (
              <button onClick={() => setSettingsOpen(true)}>{t('Refresh settings')}</button>
            ) : !loading && recovery === 'refresh' && canLoadChainData ? (
              <button disabled={busy} onClick={onRefresh}>
                {t('Retry refresh')}
              </button>
            ) : null}
          </div>
        )}
      </header>
      {settingsOpen && active && discovery && (
        <WalletRefreshSettings discovery={discovery} onClose={() => setSettingsOpen(false)} />
      )}
      {detailsOpen && active && (
        <WalletDetailsDialog
          wallet={wallet}
          network={workspace.network}
          onEditWallet={onEditWallet}
          onClose={() => setDetailsOpen(false)}
        />
      )}
    </>
  );
}

function WalletRefreshSettings({
  discovery,
  onClose,
}: {
  discovery: NonNullable<WalletWorkbenchContext['discovery']>;
  onClose: () => void;
}) {
  const t = useTranslation();
  const [interval, setInterval] = useState(String(discovery.refreshIntervalSeconds));
  const [gap, setGap] = useState(String(discovery.gapLimit));
  const [limit, setLimit] = useState(String(discovery.addressesPerBranch));
  const [error, setError] = useState('');
  return (
    <Modal
      title={t('Refresh settings')}
      onClose={onClose}
      className="wallet-refresh-settings compact-controls"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const seconds = Number(interval),
            gapLimit = Number(gap),
            addresses = Number(limit);
          if (
            !Number.isInteger(seconds) ||
            seconds < 10 ||
            seconds > 86400 ||
            !Number.isInteger(gapLimit) ||
            gapLimit < 1 ||
            gapLimit > 100 ||
            !Number.isInteger(addresses) ||
            addresses < 1 ||
            addresses > 1000
          ) {
            setError('Check the refresh settings.');
            return;
          }
          discovery.setRefreshIntervalSeconds(seconds);
          discovery.setGapLimit(gapLimit);
          discovery.setAddressesPerBranch(addresses);
          onClose();
        }}
      >
        <div className="wallet-settings-fields">
          <label>
            {t('Refresh interval (seconds)')}{' '}
            <input
              type="number"
              required
              min={10}
              max={86400}
              value={interval}
              onChange={(event) => setInterval(event.target.value)}
            />
          </label>
          <label>
            {t('Gap limit')}{' '}
            <input
              type="number"
              required
              min={1}
              max={100}
              value={gap}
              onChange={(event) => setGap(event.target.value)}
            />
          </label>
          <label>
            {t('Addresses per branch')}{' '}
            <input
              type="number"
              required
              min={1}
              max={1000}
              value={limit}
              onChange={(event) => setLimit(event.target.value)}
            />
          </label>
        </div>
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
        <div className="button-row">
          <button type="button" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="primary">
            {t('Save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
