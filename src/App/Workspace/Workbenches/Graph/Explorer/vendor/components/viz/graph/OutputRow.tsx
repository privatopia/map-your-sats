// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Entity lines, linkability dots, linkability trace and change suggestions are removed. An
// outspend marked `unknown`, missing, or spent without a txid shows "Spender unknown" (or "Spent,
// spender unknown") and stays expandable.
import { useTranslation } from '../../../lib/i18n';
import { SVG_COLORS } from '../shared/svgConstants';
import { formatSats } from '../../../lib/format';
import { truncateId } from '../../../lib/constants';
import { getScriptTypeColor } from './scriptStyles';
import { CopyButton } from '../../ui/CopyButton';
import { usePrivate } from '../../../../../../../../privacyMode';
import type { MempoolVin, MempoolVout, MempoolOutspend } from '../../../lib/api/types';
import { isOpReturnOutput } from '../../../lib/analysis/heuristics/tx-utils';
import { isKnownUnspent, isSpenderUnknown } from '../../../lib/graph/outspends';

// ---------- Shared bits ----------

/** Arrow that expands this input/output into the graph. */
function ExpandInGraphButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  const label = t('graph.expandInGraph', { defaultValue: 'Expand in graph' });
  return (
    <button
      type="button"
      onClick={onClick}
      className="cgx-io__action"
      title={label}
      aria-label={label}
    >
      <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        aria-hidden
      >
        <path d="M5 12h14M12 5l7 7-7 7" />
      </svg>
    </button>
  );
}

// ---------- InputRow ----------

export interface InputRowProps {
  vin: MempoolVin;
  index: number;
  txid: string;
  onExpandInput?: (txid: string, inputIndex: number) => void;
}

export function InputRow({ vin, index, txid, onExpandInput }: InputRowProps) {
  const { t } = useTranslation();
  const mask = usePrivate();
  const address = vin.prevout?.scriptpubkey_address;
  const scriptType = vin.prevout?.scriptpubkey_type ?? 'unknown';

  return (
    <div className="cgx-io">
      <span className="cgx-io__strip" style={{ background: getScriptTypeColor(scriptType) }} />
      <div className="cgx-io__main">
        <span className="cgx-mono cgx-truncate">
          {vin.is_coinbase
            ? t('graph.coinbase', { defaultValue: 'coinbase' })
            : address
              ? mask(truncateId(address, 6))
              : t('graph.unknown', { defaultValue: 'unknown' })}
        </span>
        {!vin.is_coinbase && address && <CopyButton text={address} variant="inline" />}
      </div>
      <span className="cgx-io__value">
        {vin.prevout
          ? mask(formatSats(vin.prevout.value))
          : t('graph.valueUnknown', { defaultValue: 'Value unknown' })}
      </span>
      {onExpandInput && !vin.is_coinbase && (
        <ExpandInGraphButton onClick={() => onExpandInput(txid, index)} />
      )}
    </div>
  );
}

// ---------- OutputRow ----------

export interface OutputRowProps {
  vout: MempoolVout;
  index: number;
  txid: string;
  outspend?: MempoolOutspend;
  /** True once the transaction's spend statuses are loaded, so a missing entry is unknown. */
  loaded?: boolean;
  isChange: boolean;
  onToggleChange: (txid: string, outputIndex: number) => void;
  onExpandOutput?: (txid: string, outputIndex: number) => void;
  onAutoTrace?: (txid: string, outputIndex: number) => void;
  autoTracing?: boolean;
}

export function OutputRow({
  vout,
  index,
  txid,
  outspend,
  loaded = !!outspend,
  isChange,
  onToggleChange,
  onExpandOutput,
  onAutoTrace,
  autoTracing,
}: OutputRowProps) {
  const { t } = useTranslation();
  const mask = usePrivate();
  const addr =
    vout.scriptpubkey_address ??
    (isOpReturnOutput(vout)
      ? t('graph.opReturn', { defaultValue: 'OP_RETURN' })
      : t('graph.unknown', { defaultValue: 'unknown' }));
  // Loaded but without a named spender: missing entry, unknown, or spent without a txid
  const spenderUnknown = loaded && isSpenderUnknown(outspend);
  // Only a known unspent output is terminal; an unknown spender can be retried
  const knownUnspent = isKnownUnspent(outspend);
  const canExpand = !isOpReturnOutput(vout) && vout.value > 0 && !knownUnspent;
  const status = spenderUnknown
    ? outspend?.spent
      ? t('graph.spentSpenderUnknown', { defaultValue: 'Spent, spender unknown' })
      : t('graph.spenderUnknown', { defaultValue: 'Spender unknown' })
    : outspend?.spent
      ? t('graph.ioTab.spent', { defaultValue: 'Spent' })
      : knownUnspent
        ? t('graph.ioTab.unspent', { defaultValue: 'Unspent' })
        : t('graph.ioTab.notLoaded', { defaultValue: 'Spend status not loaded' });

  return (
    <div className={`cgx-io${isChange ? ' cgx-io--change' : ''}`} data-testid="output-row">
      <span
        className="cgx-io__strip"
        style={{ background: getScriptTypeColor(vout.scriptpubkey_type) }}
      />
      <div className="cgx-io__main">
        <span className="cgx-mono cgx-truncate">
          {vout.scriptpubkey_address ? mask(truncateId(addr, 6)) : addr}
        </span>
        {vout.scriptpubkey_address && (
          <CopyButton text={vout.scriptpubkey_address} variant="inline" />
        )}
      </div>
      {/* Spend status */}
      <span className="cgx-io__status" title={status} aria-label={status} role="img">
        {spenderUnknown && <span className="cgx-warn">?</span>}
        {!spenderUnknown && outspend?.spent === true && (
          <svg
            width="8"
            height="8"
            viewBox="0 0 24 24"
            fill="none"
            stroke={SVG_COLORS.muted}
            strokeWidth="3"
            aria-hidden
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
        {knownUnspent && (
          <svg width="8" height="8" viewBox="0 0 16 16" aria-hidden>
            <polygon
              points="8,1 15,8 8,15 1,8"
              fill="none"
              stroke={getScriptTypeColor(vout.scriptpubkey_type)}
              strokeWidth="2"
            />
          </svg>
        )}
      </span>
      <span className="cgx-io__value">{mask(formatSats(vout.value))}</span>
      {isChange && (
        <span className="cgx-chip cgx-chip--change">
          {t('graph.change', { defaultValue: 'change' })}
        </span>
      )}
      <button
        type="button"
        onClick={() => onToggleChange(txid, index)}
        aria-pressed={isChange}
        className="cgx-io__check"
        title={
          isChange
            ? t('graph.ioTab.unmarkAsChange', { defaultValue: 'Unmark as change' })
            : t('graph.ioTab.markAsChange', { defaultValue: 'Mark as change' })
        }
        aria-label={t('graph.ioTab.markAsChangeLabel', { defaultValue: 'Change' })}
      />
      {onExpandOutput && canExpand && (
        <ExpandInGraphButton onClick={() => onExpandOutput(txid, index)} />
      )}
      {onAutoTrace && !autoTracing && canExpand && (
        <button
          type="button"
          onClick={() => onAutoTrace(txid, index)}
          className="cgx-io__action"
          title={t('graph.ioTab.autoTraceFromOutput', {
            defaultValue: 'Auto-trace from this output',
          })}
          aria-label={t('graph.ioTab.autoTraceFromOutput', {
            defaultValue: 'Auto-trace from this output',
          })}
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            aria-hidden
          >
            <path d="M13 5l7 7-7 7" />
            <path d="M5 5l7 7-7 7" />
          </svg>
        </button>
      )}
    </div>
  );
}
