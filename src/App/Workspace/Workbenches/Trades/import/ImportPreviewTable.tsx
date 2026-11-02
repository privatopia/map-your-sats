import { AlertTriangle, CircleCheck, CircleMinus, CircleX } from 'lucide-react';
import { formatBitcoinAmount, formatSats } from '../../../../../Core/Formatting';
import type { TradeDraft, TradeDraftKind } from '../../../../../Core/Workspace/Trades/tradeDraft';
import type { ImportRowStatus, TradeImportPreview } from './tradeImportPreview';

const PREVIEW_ROWS = 500;
export const KIND_LABELS: Record<TradeDraftKind, string> = {
  buy: 'Buy',
  sell: 'Sell',
  withdrawal: 'Withdrawal',
  deposit: 'Deposit',
  fee: 'Fee',
};
const STATUS: Record<ImportRowStatus, { label: string; icon: typeof CircleCheck }> = {
  ok: { label: 'Ready', icon: CircleCheck },
  warning: { label: 'Check', icon: AlertTriangle },
  error: { label: 'Error', icon: CircleX },
  ignored: { label: 'Ignored', icon: CircleMinus },
};

const formatTime = (iso: string) => iso.slice(0, 16).replace('T', ' ');
const formatFiat = (draft: TradeDraft) =>
  draft.fiatAmount === undefined ? '' : `${draft.fiatAmount.toFixed(2)} ${draft.fiatCurrency}`;
const formatFee = (draft: TradeDraft) =>
  draft.feeAmount === undefined
    ? ''
    : draft.feeCurrency === 'BTC'
      ? formatSats(draft.feeAmount)
      : `${draft.feeAmount.toFixed(2)} ${draft.feeCurrency}`;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The counts line above the preview: rows ready, to check, left out. */
export function previewSummary(preview: TradeImportPreview, chosen: number): string {
  const { counts } = preview;
  return [
    `${chosen} of ${plural(preview.rows.length, 'row')} chosen`,
    counts.warning ? `${counts.warning} to check` : '',
    counts.duplicates ? `${plural(counts.duplicates, 'duplicate')}` : '',
    counts.error ? `${plural(counts.error, 'error')}` : '',
    counts.ignored ? `${counts.ignored} ignored` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Every file row with its status and reason; ready rows and rows to check can be left out. */
export function ImportPreviewTable({
  preview,
  included,
  onToggle,
}: {
  preview: TradeImportPreview;
  included: (draftIndex: number) => boolean;
  onToggle: (draftIndex: number, value: boolean) => void;
}) {
  const drafts = preview.result.drafts;
  const linked = drafts.some(
    (draft) => draft.counterpartyName || draft.accountName || draft.paymentAccountName,
  );
  return (
    <>
      <div className="trade-import-table-wrap">
        <table className="trade-import-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">Import</span>
              </th>
              <th scope="col" className="numeric">
                Line
              </th>
              <th scope="col">Status</th>
              <th scope="col">Time (UTC)</th>
              <th scope="col">Type</th>
              <th scope="col" className="numeric">
                Bitcoin
              </th>
              <th scope="col" className="numeric">
                Fiat
              </th>
              <th scope="col" className="numeric">
                Fee
              </th>
              {linked && <th scope="col">Links</th>}
              <th scope="col">Reference</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.slice(0, PREVIEW_ROWS).map((row) => {
              const draft = row.draftIndex === undefined ? undefined : drafts[row.draftIndex];
              const index = row.draftIndex ?? -1;
              const chosen = draft ? included(index) : false;
              const status = STATUS[row.status];
              const Icon = status.icon;
              return (
                <tr
                  key={`${row.line}-${index}`}
                  className={`is-${row.status}${chosen ? '' : ' is-excluded'}`}
                >
                  <td>
                    {draft && (
                      <input
                        type="checkbox"
                        aria-label={`Import ${KIND_LABELS[draft.kind]} ${formatTime(draft.occurredAt)}`}
                        checked={chosen}
                        onChange={(event) => onToggle(index, event.target.checked)}
                      />
                    )}
                  </td>
                  <td className="mono numeric muted">{row.line}</td>
                  <td>
                    <span className={`trade-import-status is-${row.status}`}>
                      <Icon size={12} aria-hidden="true" />
                      {status.label}
                    </span>
                  </td>
                  <td className="mono">{draft && formatTime(draft.occurredAt)}</td>
                  <td>{draft && KIND_LABELS[draft.kind]}</td>
                  <td className="mono numeric">{draft && formatBitcoinAmount(draft.sats)}</td>
                  <td className="mono numeric">{draft && formatFiat(draft)}</td>
                  <td className="mono numeric">{draft && formatFee(draft)}</td>
                  {linked && (
                    <td className="trade-import-ref">
                      {draft &&
                        [draft.accountName, draft.counterpartyName, draft.paymentAccountName]
                          .filter(Boolean)
                          .join(' · ')}
                    </td>
                  )}
                  <td className="mono trade-import-ref" title={draft?.note}>
                    {draft?.externalRef}
                  </td>
                  <td className="trade-import-reason">{row.reasons.join('; ')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {preview.rows.length > PREVIEW_ROWS && (
        <p className="muted small">
          Showing the first {PREVIEW_ROWS} rows. All {drafts.length} readable rows are imported
          unless excluded.
        </p>
      )}
    </>
  );
}
