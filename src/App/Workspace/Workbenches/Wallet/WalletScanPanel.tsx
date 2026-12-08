import { useEffect, useState } from 'react';
import { LoaderCircle, Pause, Play, RotateCcw, X } from 'lucide-react';
import type { Wallet } from '../../../../Core/Workspace/Wallets/wallets';
import type { WalletDiscovery } from './useWalletActivity';
import type { WalletScanRun, WalletScanState } from './walletScanQueue';
import './wallet-scan-panel.css';
import { Private } from '../../../Controls/Display/Private';
import { maskIdentifyingText } from '../../../Controls/Display/usePrivateText';
import { usePrivacyMode, usePrivate } from '../../../privacyMode';

/** A multi-wallet scan or any import is worth a persistent panel; a single refresh is not. */
export function showsScanPanel(run: WalletScanRun | undefined): boolean {
  return !!run && run.kind !== 'monitor' && (run.kind === 'import' || run.walletIds.length > 1);
}

function elapsedLabel(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function count(value: number, noun: string) {
  return `${value.toLocaleString()} ${noun}${value === 1 ? '' : 's'}`;
}

function scanningDetail(state: Extract<WalletScanState, { status: 'scanning' }>): string {
  return state.checked
    ? `${count(state.checked, 'address')} checked${
        state.transactions !== undefined ? ` · ${count(state.transactions, 'transaction')}` : ''
      }`
    : state.message;
}

function stateLabel(state: WalletScanState | undefined): string {
  switch (state?.status) {
    case 'scanning':
      return scanningDetail(state);
    case 'done':
      return state.warning ? `Done · ${state.warning}` : 'Done';
    case 'partial':
      return `Partial: ${state.reason}`;
    case 'failed':
      return `Failed: ${state.reason}`;
    case 'not-scanned':
      return 'Not scanned';
    default:
      return 'Queued';
  }
}

/** One line of overall progress, for example
 * "Importing 12 of 30 wallets · Wallet 12: 140 addresses checked · 233 transactions · 2 min". */
export function scanHeadline(run: WalletScanRun, wallets: readonly Wallet[], now: number): string {
  const total = run.walletIds.length;
  const settled = run.walletIds.filter((id) =>
    ['done', 'partial', 'failed', 'not-scanned'].includes(run.wallets[id]?.status ?? ''),
  ).length;
  const verb = run.kind === 'import' ? 'Importing' : 'Refreshing';
  const elapsed = elapsedLabel(now - run.startedAt);
  if (run.finished) {
    const attention = run.walletIds.filter((id) =>
      ['partial', 'failed'].includes(run.wallets[id]?.status ?? ''),
    ).length;
    const done = run.walletIds.filter((id) =>
      ['done', 'partial'].includes(run.wallets[id]?.status ?? ''),
    ).length;
    const ended = run.cancelled
      ? `${run.kind === 'import' ? 'Import' : 'Refresh'} cancelled · ${done} of ${count(total, 'wallet')} scanned`
      : `${run.kind === 'import' ? 'Imported' : 'Refreshed'} ${count(done, 'wallet')}`;
    return `${ended}${attention ? ` · ${attention} need attention` : ''}`;
  }
  if (run.paused) return `Paused · ${settled} of ${count(total, 'wallet')} scanned`;
  if (run.analysis === 'running')
    return `Updating analysis for ${count(settled, 'wallet')} · ${elapsed}`;
  const scanningId = run.walletIds.find((id) => run.wallets[id]?.status === 'scanning');
  const scanning = scanningId ? run.wallets[scanningId] : undefined;
  const name = wallets.find((wallet) => wallet.id === scanningId)?.name;
  const position = Math.min(total, settled + 1);
  return [
    `${verb} ${position} of ${count(total, 'wallet')}`,
    ...(scanning?.status === 'scanning' && name ? [`${name}: ${scanningDetail(scanning)}`] : []),
    elapsed,
  ].join(' · ');
}

/** Persistent progress for an import or multi-wallet scan, visible from every workbench. */
export function WalletScanPanel({
  scan,
  wallets,
}: {
  scan: WalletDiscovery['scan'];
  wallets: readonly Wallet[];
}) {
  const { run } = scan;
  const privacy = usePrivacyMode();
  const reveal = usePrivate();
  const [now, setNow] = useState(() => Date.now());
  const running = !!run && !run.finished;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [running]);
  if (!run || !showsScanPanel(run)) return null;
  const attention = run.walletIds.some((id) =>
    ['partial', 'failed'].includes(run.wallets[id]?.status ?? ''),
  );
  return (
    <section className="wallet-scan-panel" aria-label="Wallet scan progress">
      <div className="wallet-scan-summary">
        {running && !run.paused && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
        <p role="status" aria-live="polite">
          {privacy
            ? maskIdentifyingText(
                scanHeadline(run, wallets, Math.max(now, run.startedAt)),
                wallets.map((wallet) => wallet.name),
              )
            : scanHeadline(run, wallets, Math.max(now, run.startedAt))}
        </p>
        <div className="wallet-scan-actions">
          {running && !run.paused && run.analysis !== 'running' && (
            <button onClick={scan.pause}>
              <Pause size={13} aria-hidden="true" /> Pause
            </button>
          )}
          {running && run.paused && (
            <button className="primary" onClick={scan.resume}>
              <Play size={13} aria-hidden="true" /> Resume
            </button>
          )}
          {running ? (
            <button onClick={scan.cancel}>Cancel</button>
          ) : (
            <button aria-label="Close scan summary" onClick={scan.dismiss}>
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {running && (
        <p className="wallet-scan-note">
          Saved progress is kept.
          {run.analysis === 'deferred' ? ' Analysis runs once after the import.' : ''} Graph and
          Provenance update when opened.
        </p>
      )}
      <details className="wallet-scan-wallets" open={attention || undefined}>
        <summary>Wallets</summary>
        <ul>
          {run.walletIds.map((id) => {
            const state = run.wallets[id];
            const walletName = wallets.find((wallet) => wallet.id === id)?.name;
            const name = walletName ?? 'Removed wallet';
            const retry =
              state?.status === 'failed' ||
              state?.status === 'partial' ||
              (run.finished && state?.status === 'not-scanned');
            return (
              <li key={id} className={`status-${state?.status ?? 'queued'}`}>
                <span className="wallet-scan-name">
                  {walletName ? <Private>{walletName}</Private> : name}
                </span>
                <span className="wallet-scan-state">
                  {privacy
                    ? maskIdentifyingText(
                        stateLabel(state),
                        wallets.map((wallet) => wallet.name),
                      )
                    : stateLabel(state)}
                </span>
                {retry && wallets.some((wallet) => wallet.id === id) && (
                  <button
                    aria-label={`Retry ${walletName ? reveal(walletName) : name}`}
                    onClick={() => scan.retry(id)}
                  >
                    <RotateCcw size={12} aria-hidden="true" /> Retry
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    </section>
  );
}
