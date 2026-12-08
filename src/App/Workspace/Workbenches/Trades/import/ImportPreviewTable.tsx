import { importReason } from './importReasons';
import { t as appText, useTranslation, useLocale, type Locale } from '../../../../i18n';
import { AlertTriangle, CircleCheck, CircleMinus, CircleX } from 'lucide-react';
import { displayDay } from '../tradesView';
import { useTradesFormat, type TradesFormat } from '../useTradesFormat';
import { formatSats } from '../../../../../Core/Formatting';
import type { TradeDraft, TradeDraftKind } from '../../../../../Core/Workspace/Trades/tradeDraft';
import {
  errorsAndIgnored,
  type ImportRowStatus,
  type TradeImportPreview,
} from './tradeImportPreview';

const PREVIEW_ROWS = 500;
export const KIND_LABELS: Record<TradeDraftKind, string> = {
  buy: 'Buy',
  sell: 'Sell',
  withdrawal: 'Withdrawal',
  deposit: 'Deposit',
  fee: 'Fee',
  'affiliate-credit': 'BTC affiliate credit',
  'rebate-credit': 'BTC rebate',
  'fiat-deposit': 'Fiat deposit',
  'fiat-withdrawal': 'Fiat withdrawal',
  'fiat-affiliate': 'Fiat affiliate credit',
  'fiat-rebate': 'Fiat rebate',
};
const STATUS: Record<ImportRowStatus, { label: string; icon: typeof CircleCheck }> = {
  ok: { label: 'Ready', icon: CircleCheck },
  warning: { label: 'Check', icon: AlertTriangle },
  error: { label: 'Error', icon: CircleX },
  ignored: { label: 'Ignored', icon: CircleMinus },
};

const formatTime = (iso: string, locale: Locale) =>
  `${displayDay(iso, locale)} ${iso.slice(11, 16)}`.trim();
const formatFiat = (draft: TradeDraft, locale: Locale, privateText: TradesFormat['privateText']) =>
  draft.fiatAmount === undefined
    ? ''
    : privateText(
        draft.fiatAmount.toLocaleString(locale, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
          useGrouping: false,
        }),
      ) + ` ${draft.fiatCurrency}`;
const formatFee = (draft: TradeDraft, locale: Locale, privateText: TradesFormat['privateText']) =>
  draft.feeAmount === undefined
    ? ''
    : draft.feeCurrency === 'BTC'
      ? privateText(formatSats(draft.feeAmount))
      : privateText(
          draft.feeAmount.toLocaleString(locale, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
            useGrouping: false,
          }),
        ) + ` ${draft.feeCurrency}`;
export function previewSummary(preview: TradeImportPreview, chosen: number, t = appText): string {
  const { counts } = preview;
  const total = preview.rows.length;
  return [
    t(total === 1 ? '{chosen} of {total} row chosen' : '{chosen} of {total} rows chosen', {
      chosen,
      total,
    }),
    counts.warning && t('{count} to check', { count: counts.warning }),
    counts.duplicates &&
      t(counts.duplicates === 1 ? '{count} duplicate' : '{count} duplicates', {
        count: counts.duplicates,
      }),
    counts.error &&
      t(counts.error === 1 ? '{count} error' : '{count} errors', { count: counts.error }),
    counts.ignored && t('{count} ignored', { count: counts.ignored }),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** One calm line for rows outside a bitcoin ledger, or '' when there are none. */
export function leftOutSummary(preview: TradeImportPreview, t = appText): string {
  const rows = (count: number) => t(count === 1 ? '{count} row' : '{count} rows', { count });
  const { assets, accountEntries } = preview.leftOut;
  return [
    assets.length &&
      t('Not Bitcoin, left out: {assets}', {
        assets: assets.map(([asset, count]) => `${asset} (${rows(count)})`).join(', '),
      }),
    accountEntries &&
      t('Account entries without amount, left out: {rows}', { rows: rows(accountEntries) }),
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
  const t = useTranslation();
  const locale = useLocale();
  // Amounts, names, addresses and references below are masked while privacy mode is on.
  const { btc, privateText } = useTradesFormat();
  const drafts = preview.result.drafts;
  const linked = drafts.some(
    (draft) => draft.counterpartyName || draft.accountName || draft.paymentAccountName,
  );
  const skippedRows = errorsAndIgnored(preview.result);
  const skippedByReason = new Map<string, number[]>();
  for (const row of skippedRows) {
    const lines = skippedByReason.get(row.reason);
    if (lines) lines.push(row.line);
    else skippedByReason.set(row.reason, [row.line]);
  }
  const endpoints = drafts.some((draft) => draft.address || draft.reportedBankLast4);
  // A reason can quote one raw cell, such as an unmapped type or an unreadable date. The cell can
  // contain quotes itself, so everything from the first to the last quote is that cell.
  const reasonText = (reason: string) =>
    importReason(reason, locale).replace(
      /"([\s\S]*)"/,
      (_, cell: string) => `"${privateText(cell)}"`,
    );
  return (
    <>
      {skippedByReason.size > 0 && (
        <details>
          <summary>{t('Why rows were skipped ({count})', { count: skippedRows.length })}</summary>
          <ul>
            {[...skippedByReason].map(([reason, lines]) => (
              <li key={reason}>
                {reasonText(reason)} ·{' '}
                {t(lines.length === 1 ? 'CSV line {lines}' : 'CSV lines {lines}', {
                  lines: lines.join(', '),
                })}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="trade-import-table-wrap">
        <table className="trade-import-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">{t('Import')}</span>
              </th>
              <th scope="col" className="numeric">
                {t('Line')}
              </th>
              <th scope="col">Status</th>
              <th scope="col">{t('Time (UTC)')}</th>
              <th scope="col">{t('Type')}</th>
              <th scope="col" className="numeric">
                Bitcoin
              </th>
              <th scope="col" className="numeric">
                Fiat
              </th>
              <th scope="col" className="numeric">
                {t('Fee')}
              </th>
              {linked && <th scope="col">{t('Links')}</th>}
              {endpoints && <th scope="col">{t('Reported address or bank')}</th>}
              <th scope="col">{t('Reference')}</th>
              <th scope="col">{t('Reason')}</th>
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
                        aria-label={t('Import {kind} {date}', {
                          kind: t(KIND_LABELS[draft.kind]),
                          date: formatTime(draft.occurredAt, locale),
                        })}
                        checked={chosen}
                        onChange={(event) => onToggle(index, event.target.checked)}
                      />
                    )}
                  </td>
                  <td className="mono numeric muted">{row.line}</td>
                  <td>
                    <span className={`trade-import-status is-${row.status}`}>
                      <Icon size={12} aria-hidden="true" />
                      {t(status.label)}
                    </span>
                  </td>
                  <td className="mono">{draft && formatTime(draft.occurredAt, locale)}</td>
                  <td>{draft && t(KIND_LABELS[draft.kind])}</td>
                  <td className="mono numeric">
                    {draft && draft.sats > 0 && `${btc(draft.sats, locale)} BTC`}
                  </td>
                  <td className="mono numeric">
                    {draft && formatFiat(draft, locale, privateText)}
                  </td>
                  <td className="mono numeric">{draft && formatFee(draft, locale, privateText)}</td>
                  {linked && (
                    <td className="trade-import-ref">
                      {draft &&
                        [draft.accountName, draft.counterpartyName, draft.paymentAccountName]
                          .filter(Boolean)
                          .map((name) => privateText(name))
                          .join(' · ')}
                    </td>
                  )}
                  {endpoints && (
                    <td className="mono trade-import-ref">
                      {privateText(draft?.address) ??
                        (draft?.reportedBankLast4
                          ? 'Bank ···· ' + privateText(draft.reportedBankLast4)
                          : '')}
                    </td>
                  )}
                  <td className="mono trade-import-ref" title={privateText(draft?.note)}>
                    {privateText(draft?.externalRef)}
                  </td>
                  <td className="trade-import-reason">{row.reasons.map(reasonText).join('; ')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {preview.rows.length > PREVIEW_ROWS && (
        <p className="muted small">
          {t('Showing the first') + ' '}
          {PREVIEW_ROWS}
          {' ' + t('rows. All') + ' '}
          {drafts.length}
          {' ' + t('readable rows are imported unless excluded.')}
        </p>
      )}
    </>
  );
}
