// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Boltzmann summaries, linkability breakdowns, linkability trace and change suggestions are removed.
import { useTranslation } from '../../../lib/i18n';
import { InputRow, OutputRow } from './OutputRow';
import type { MempoolTransaction, MempoolOutspend } from '../../../lib/api/types';
import { isOpReturnOutput } from '../../../lib/analysis/heuristics/tx-utils';
import { isKnownUnspent } from '../../../lib/graph/outspends';

export interface IOTabProps {
  tx: MempoolTransaction;
  outspends?: MempoolOutspend[];
  onExpandInput?: (txid: string, inputIndex: number) => void;
  onExpandOutput?: (txid: string, outputIndex: number) => void;
  changeOutputs: Set<string>;
  onToggleChange: (txid: string, outputIndex: number) => void;
  onAutoTrace?: (txid: string, outputIndex: number) => void;
  autoTracing?: boolean;
  autoTraceProgress?: { hop: number; txid: string; reason: string; percent?: number } | null;
  /** Why the last finished auto-trace stopped, shown once tracing has ended. */
  autoTraceStop?: string | null;
  onCancelAutoTrace?: () => void;
}

/** English copy for the stable auto-trace reason codes. */
const TRACE_REASONS: Record<string, string> = {
  unspent: 'the output is unspent',
  'spender-unknown': 'the spender is unknown',
  ambiguous: 'more than one output could be followed',
  'no-spendable': 'no spendable output',
  coinjoin: 'the transaction looks like a CoinJoin',
  'single-spendable': 'single spendable output',
  'max-hops': 'hop limit reached',
  'max-nodes': 'node limit reached',
  'fetch-failed': 'a lookup failed',
};

export function IOTab({
  tx,
  outspends,
  onExpandInput,
  onExpandOutput,
  changeOutputs,
  onToggleChange,
  onAutoTrace,
  autoTracing,
  autoTraceProgress,
  autoTraceStop,
  onCancelAutoTrace,
}: IOTabProps) {
  const { t } = useTranslation();
  // Auto-trace reasons are stable codes; unknown codes fall back to the code itself
  const traceReason = (reason: string) =>
    t(`graph.autoTrace.${reason}`, { defaultValue: TRACE_REASONS[reason] ?? reason });

  const expandableInputs = tx.vin.flatMap((v, i) => (v.is_coinbase ? [] : [i]));
  const expandableOutputs = tx.vout.flatMap((v, i) => {
    if (isOpReturnOutput(v) || v.value === 0) return [];
    const os = outspends?.[i];
    // Known unspent is skipped; an unknown spender stays expandable
    if (isKnownUnspent(os)) return [];
    return [i];
  });

  return (
    <div className="cgx-iotab">
      {autoTracing && autoTraceProgress && (
        <div className="cgx-row cgx-trace" role="status">
          <span className="cgx-spinner" aria-hidden />
          <span>
            {t('graph.ioTab.tracingHop', {
              hop: autoTraceProgress.hop,
              defaultValue: 'Tracing hop {{hop}}...',
            })}
            {autoTraceProgress.reason !== 'expanding' &&
              autoTraceProgress.reason !== 'starting' && (
                <span className="cgx-muted"> ({traceReason(autoTraceProgress.reason)})</span>
              )}
          </span>
          {onCancelAutoTrace && (
            <button type="button" onClick={onCancelAutoTrace} className="cgx-link">
              {t('graph.ioTab.stopTrace', { defaultValue: 'Stop' })}
            </button>
          )}
        </div>
      )}
      {!autoTracing && autoTraceStop && (
        <div className="cgx-muted cgx-text-xs" role="status">
          {t('graph.ioTab.traceStopped', {
            reason: traceReason(autoTraceStop),
            defaultValue: 'Trace stopped: {{reason}}',
          })}
        </div>
      )}

      <section>
        <div className="cgx-row cgx-row--between">
          <h3 className="cgx-section-title">
            {t('graph.ioTab.inputsCount', {
              count: tx.vin.length,
              defaultValue: 'Inputs ({{count}})',
            })}
          </h3>
          {onExpandInput && expandableInputs.length > 0 && (
            <button
              type="button"
              onClick={() => expandableInputs.slice(0, 5).forEach((i) => onExpandInput(tx.txid, i))}
              className="cgx-link"
              title={t('graph.ioTab.expandFirst5Inputs', {
                defaultValue: 'Expand first 5 unresolved inputs',
              })}
            >
              {t('graph.ioTab.expandAll', { defaultValue: 'Expand all' })}
            </button>
          )}
        </div>
        <div className="cgx-io-list">
          {tx.vin.map((vin, i) => (
            <InputRow key={i} vin={vin} index={i} txid={tx.txid} onExpandInput={onExpandInput} />
          ))}
        </div>
      </section>

      <section>
        <div className="cgx-row cgx-row--between">
          <h3 className="cgx-section-title">
            {t('graph.ioTab.outputsCount', {
              count: tx.vout.length,
              defaultValue: 'Outputs ({{count}})',
            })}
          </h3>
          <div className="cgx-row">
            {onAutoTrace && !autoTracing && (
              <button
                type="button"
                onClick={() => {
                  const changeIdx = tx.vout.findIndex((_, i) =>
                    changeOutputs.has(`${tx.txid}:${i}`),
                  );
                  const targetIdx = changeIdx >= 0 ? changeIdx : expandableOutputs[0];
                  if (targetIdx !== undefined) onAutoTrace(tx.txid, targetIdx);
                }}
                className="cgx-link"
                title={t('graph.ioTab.traceTooltip', {
                  defaultValue:
                    'Auto-trace: follow the marked change output, or a single spendable output, forward',
                })}
              >
                {t('graph.ioTab.trace', { defaultValue: 'Trace' })}
              </button>
            )}
            {onExpandOutput && expandableOutputs.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  expandableOutputs.slice(0, 5).forEach((i) => onExpandOutput(tx.txid, i))
                }
                className="cgx-link"
                title={t('graph.ioTab.expandFirst5Outputs', {
                  defaultValue: 'Expand first 5 unresolved outputs',
                })}
              >
                {t('graph.ioTab.expandAll', { defaultValue: 'Expand all' })}
              </button>
            )}
          </div>
        </div>
        <div className="cgx-io-list">
          {tx.vout.map((vout, i) => (
            <OutputRow
              key={i}
              vout={vout}
              index={i}
              txid={tx.txid}
              outspend={outspends?.[i]}
              loaded={!!outspends}
              isChange={changeOutputs.has(`${tx.txid}:${i}`)}
              onToggleChange={onToggleChange}
              onExpandOutput={onExpandOutput}
              onAutoTrace={onAutoTrace}
              autoTracing={autoTracing}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
