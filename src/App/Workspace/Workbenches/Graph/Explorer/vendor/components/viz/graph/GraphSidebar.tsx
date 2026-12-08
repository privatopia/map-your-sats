// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// The quick score, analysis tab, bookmarks, Boltzmann controls, "open in new tab" and "full scan"
// are removed. The sidebar keeps the I/O and technical tabs and the graph actions, and shows the
// host's `actions` above them.
import { useState, type ReactNode } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { formatSats, calcVsize } from '../../../lib/format';
import { truncateId } from '../../../lib/constants';
import { isRbfSignaling } from '../../../lib/analysis/heuristics/tx-utils';
import { CopyButton } from '../../ui/CopyButton';
import { usePrivate } from '../../../../../../../../privacyMode';
import { IOTab } from './IOTab';
import type { MempoolTransaction, MempoolOutspend } from '../../../lib/api/types';

export const SIDEBAR_WIDTH = 320;

type Tab = 'io' | 'technical';

interface GraphSidebarProps {
  tx: MempoolTransaction;
  outspends?: MempoolOutspend[];
  onClose: () => void;
  /** Collapse sidebar (hide it, but keep the node expanded). */
  onCollapse?: () => void;
  /** Change graph root to this transaction. */
  onSetAsRoot?: (txid: string) => void;
  onExpandInput?: (txid: string, inputIndex: number) => void;
  onExpandOutput?: (txid: string, outputIndex: number) => void;
  /** Set of change-marked outputs: "${txid}:${outputIndex}". */
  changeOutputs: Set<string>;
  onToggleChange: (txid: string, outputIndex: number) => void;
  /** Trigger auto-trace from a specific output. */
  onAutoTrace?: (txid: string, outputIndex: number) => void;
  /** Whether auto-trace is in progress. */
  autoTracing?: boolean;
  /** Auto-trace progress info. */
  autoTraceProgress?: { hop: number; txid: string; reason: string } | null;
  /** Stop a running auto-trace. */
  onCancelAutoTrace?: () => void;
  /** Why the last auto-trace stopped (stable code). */
  autoTraceStop?: string | null;
  /** Open the Find connection panel with this tx as From. */
  onFindConnection?: (txid: string) => void;
  /** Host actions for this transaction, shown above the graph actions. */
  actions?: ReactNode;
  /** Host content for this transaction, shown above the tabs. */
  panel?: ReactNode;
}

export function GraphSidebar({
  tx,
  outspends,
  onClose,
  onCollapse,
  onExpandInput,
  onExpandOutput,
  changeOutputs,
  onToggleChange,
  onAutoTrace,
  autoTracing,
  autoTraceProgress,
  onCancelAutoTrace,
  autoTraceStop,
  onSetAsRoot,
  onFindConnection,
  actions,
  panel,
}: GraphSidebarProps) {
  const { t } = useTranslation();
  const mask = usePrivate();
  const [activeTab, setActiveTab] = useState<Tab>('io');

  const vsize = calcVsize(tx.weight);
  const feeRate = vsize > 0 ? (tx.fee / vsize).toFixed(1) : '0';
  const totalValue = tx.vout.reduce((s, o) => s + o.value, 0);

  return (
    <aside
      className="cgx-sidebar"
      aria-label={t('graph.sidebarLabel', { defaultValue: 'Transaction details' })}
    >
      <div className="cgx-panel__header">
        <div className="cgx-row cgx-min0">
          <span className="cgx-mono cgx-truncate">{mask(truncateId(tx.txid, 10))}</span>
          <CopyButton
            text={tx.txid}
            variant="inline"
            label={t('graph.copyTxid', { defaultValue: 'Copy txid' })}
          />
        </div>
        <div className="cgx-row">
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              className="cgx-icon-btn"
              title={t('graph.collapseSidebar', { defaultValue: 'Collapse sidebar' })}
              aria-label={t('graph.collapseSidebar', { defaultValue: 'Collapse sidebar' })}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                aria-hidden
              >
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="cgx-icon-btn"
            aria-label={t('common.close', { defaultValue: 'Close' })}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              aria-hidden
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      <div className="cgx-sidebar__summary cgx-muted">
        {t('graph.sidebarSummary', {
          inputs: tx.vin.length,
          outputs: tx.vout.length,
          defaultValue: '{{inputs}} in / {{outputs}} out',
        })}
        <span>{mask(formatSats(totalValue))}</span>
      </div>

      {panel}

      <div className="cgx-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'io'}
          className="cgx-tab"
          onClick={() => setActiveTab('io')}
        >
          I/O
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'technical'}
          className="cgx-tab"
          onClick={() => setActiveTab('technical')}
        >
          {t('graph.tabTechnical', { defaultValue: 'Technical' })}
        </button>
      </div>

      <div className="cgx-panel__body">
        {activeTab === 'io' && (
          <IOTab
            tx={tx}
            outspends={outspends}
            onExpandInput={onExpandInput}
            onExpandOutput={onExpandOutput}
            changeOutputs={changeOutputs}
            onToggleChange={onToggleChange}
            onAutoTrace={onAutoTrace}
            autoTracing={autoTracing}
            autoTraceProgress={autoTraceProgress}
            onCancelAutoTrace={onCancelAutoTrace}
            autoTraceStop={autoTraceStop}
          />
        )}
        {activeTab === 'technical' && <TechnicalTab tx={tx} feeRate={feeRate} vsize={vsize} />}
      </div>

      {(actions || onFindConnection || onSetAsRoot) && (
        <div className="cgx-sidebar__actions">
          {actions}
          {onFindConnection && (
            <button
              type="button"
              onClick={() => onFindConnection(tx.txid)}
              className="cgx-btn cgx-btn--block"
            >
              {t('graph.connection.fromHere', { defaultValue: 'Find connection from here' })}
            </button>
          )}
          {onSetAsRoot && (
            <button
              type="button"
              onClick={() => onSetAsRoot(tx.txid)}
              className="cgx-btn cgx-btn--block"
            >
              {t('graphPage.setAsRoot', { defaultValue: 'Set as root' })}
            </button>
          )}
        </div>
      )}
    </aside>
  );
}

// ─── Technical Tab ───────────────────────────────────────────────

function TechnicalTab({
  tx,
  feeRate,
  vsize,
}: {
  tx: MempoolTransaction;
  feeRate: string;
  vsize: number;
}) {
  const { t } = useTranslation();
  const mask = usePrivate();
  const hasSegwit = tx.vin.some((v) => v.witness && v.witness.length > 0);
  const hasTaproot =
    tx.vin.some((v) => v.prevout?.scriptpubkey_type === 'v1_p2tr') ||
    tx.vout.some((v) => v.scriptpubkey_type === 'v1_p2tr');
  const isRbf = isRbfSignaling(tx.vin);
  const rows: Array<{ label: string; value: string | number; highlight?: boolean }> = [
    { label: t('graph.technical.version', { defaultValue: 'Version' }), value: tx.version },
    {
      label: t('graph.technical.locktime', { defaultValue: 'Locktime' }),
      value:
        tx.locktime === 0
          ? t('graph.technical.locktimeNone', { defaultValue: '0 (none)' })
          : tx.locktime < 500_000_000
            ? `${mask(String(tx.locktime))} ${t('graph.technical.locktimeBlockHeight', { defaultValue: '(block height)' })}`
            : `${mask(String(tx.locktime))} ${t('graph.technical.locktimeTimestamp', { defaultValue: '(timestamp)' })}`,
    },
    {
      label: t('graph.technical.size', { defaultValue: 'Size' }),
      value: `${tx.size} ${t('graph.technical.bytes', { defaultValue: 'bytes' })}`,
    },
    {
      label: t('graph.technical.weight', { defaultValue: 'Weight' }),
      value: `${tx.weight} ${t('graph.technical.wu', { defaultValue: 'WU' })}`,
    },
    {
      label: t('graph.technical.virtualSize', { defaultValue: 'Virtual size' }),
      value: `${vsize} ${t('graph.technical.vb', { defaultValue: 'vB' })}`,
    },
    {
      label: t('graph.technical.fee', { defaultValue: 'Fee' }),
      value: tx.feeKnown
        ? mask(formatSats(tx.fee))
        : t('graph.technical.unknown', { defaultValue: 'Unknown' }),
    },
    {
      label: t('graph.technical.feeRate', { defaultValue: 'Fee rate' }),
      value: tx.feeKnown
        ? `${mask(feeRate)} ${t('graph.technical.satVb', { defaultValue: 'sat/vB' })}`
        : t('graph.technical.unknown', { defaultValue: 'Unknown' }),
    },
    {
      label: t('graph.technical.segwit', { defaultValue: 'SegWit' }),
      value: hasSegwit ? 'Yes' : 'No',
    },
    {
      label: t('graph.technical.taproot', { defaultValue: 'Taproot' }),
      value: hasTaproot ? 'Yes' : 'No',
    },
    {
      label: t('graph.technical.rbfSignaling', { defaultValue: 'RBF signaling' }),
      value: isRbf ? t('graph.technical.rbfYes', { defaultValue: 'Yes (BIP125)' }) : 'No',
      highlight: isRbf,
    },
    {
      label: t('graph.technical.confirmed', { defaultValue: 'Confirmed' }),
      value: tx.status?.confirmed
        ? t('graph.technical.confirmedBlock', {
            height: mask(String(tx.status.block_height)),
            defaultValue: 'Block {{height}}',
          })
        : t('graph.technical.unconfirmed', { defaultValue: 'Unconfirmed' }),
      highlight: !tx.status?.confirmed,
    },
  ];

  return (
    <div className="cgx-tech">
      <table>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              <td className={`cgx-mono${r.highlight ? ' cgx-warn' : ''}`}>{r.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
