import { useRef, useState } from 'react';
import { formatBitcoinAmount, formatSats } from '../../../../../Core/Formatting';
import type {
  FiatCurrency,
  TradeDraft,
  TradeDraftKind,
} from '../../../../../Core/Workspace/Trades/tradeDraft';
import { MAX_TRADE_IMPORT_BYTES } from '../../../../../Core/Workspace/Trades/import/csv';
import {
  csvHeaders,
  suggestMapping,
  type ColumnMapping,
} from '../../../../../Core/Workspace/Trades/import/mapped';
import {
  detectImporter,
  TRADE_IMPORTERS,
  type TradeDraftIdentity,
} from '../../../../../Core/Workspace/Trades/import/registry';
import { Modal } from '../../../../Dialogs/Modal';
import {
  previewTradeImport,
  selectedDrafts,
  type TradeImportFormat,
  type TradeImportTarget,
} from './tradeImportPreview';
import './trade-import.css';

export type { TradeImportTarget } from './tradeImportPreview';

const MAPPED = 'mapped';
const PREVIEW_ROWS = 500;
const KIND_LABELS: Record<TradeDraftKind, string> = {
  buy: 'Buy',
  sell: 'Sell',
  withdrawal: 'Withdrawal',
  deposit: 'Deposit',
  fee: 'Fee',
};
const CURRENCIES: FiatCurrency[] = ['EUR', 'USD', 'CHF', 'GBP'];

interface LoadedFile {
  name: string;
  text: string;
  headers: string[];
  detected?: string;
}

const rows = (count: number) => `${count} ${count === 1 ? 'row' : 'rows'}`;
const formatTime = (iso: string) => iso.slice(0, 16).replace('T', ' ');
const formatFiat = (draft: TradeDraft) =>
  draft.fiatAmount === undefined ? '' : `${draft.fiatAmount.toFixed(2)} ${draft.fiatCurrency}`;
const formatFee = (draft: TradeDraft) =>
  draft.feeAmount === undefined
    ? ''
    : draft.feeCurrency === 'BTC'
      ? formatSats(draft.feeAmount)
      : `${draft.feeAmount.toFixed(2)} ${draft.feeCurrency}`;

/**
 * Reads an exchange CSV export into trade drafts: detects the venue (or lets the user pick one
 * or map columns), previews drafts, skipped rows and duplicates, and hands the chosen drafts and
 * target to `onConfirm`. The dialog closes after `onConfirm` resolves; a rejection keeps it open.
 */
export function ImportTradesDialog({
  targets,
  existing = [],
  onConfirm,
  onClose,
}: {
  /** Venue accounts and wallets the drafts can be added to. */
  targets: readonly TradeImportTarget[];
  /** Trades already in the ledger, for duplicate flags. */
  existing?: readonly TradeDraftIdentity[];
  onConfirm: (drafts: TradeDraft[], target: TradeImportTarget) => void | Promise<void>;
  onClose: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<LoadedFile>();
  const [formatId, setFormatId] = useState(MAPPED);
  const [mapping, setMapping] = useState<ColumnMapping>();
  const [targetId, setTargetId] = useState(targets[0]?.id ?? '');
  const [overrides, setOverrides] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadFile(chosen: File) {
    setError('');
    if (chosen.size > MAX_TRADE_IMPORT_BYTES) {
      setError('The file exceeds 5 MB.');
      return;
    }
    let text: string;
    try {
      text = await chosen.text();
    } catch {
      setError('Could not read the file.');
      return;
    }
    const headers = csvHeaders(text);
    const detected = detectImporter(text)?.id;
    setFile({ name: chosen.name, text, headers, detected });
    setFormatId(detected ?? MAPPED);
    setMapping(suggestMapping(headers));
    setOverrides(new Map());
  }

  const format: TradeImportFormat | undefined =
    formatId === MAPPED ? mapping && { mapping } : { id: formatId };
  const mappingReady = formatId !== MAPPED || (!!mapping?.date && !!mapping.btc);
  const preview =
    file && format && mappingReady ? previewTradeImport(file.text, format, existing) : undefined;
  const included = (index: number) => overrides.get(index) ?? !preview?.duplicates[index];
  const chosen = preview ? selectedDrafts(preview, included) : [];
  const duplicateCount = preview?.duplicates.filter(Boolean).length ?? 0;
  const target = targets.find((item) => item.id === targetId);

  function changeFormat(id: string) {
    setFormatId(id);
    setOverrides(new Map());
  }
  function changeMapping(change: Partial<ColumnMapping>) {
    setMapping((current) => current && { ...current, ...change });
    setOverrides(new Map());
  }
  function toggle(index: number, value: boolean) {
    setOverrides((current) => new Map(current).set(index, value));
  }

  function confirm() {
    if (!target || !chosen.length) return;
    setBusy(true);
    setError('');
    // A promise chain rather than try/finally, which React Compiler cannot optimize yet.
    Promise.resolve()
      .then(() => onConfirm(chosen, target))
      .then(onClose, (cause: unknown) =>
        setError(cause instanceof Error ? `Import failed: ${cause.message}` : 'Import failed.'),
      )
      .finally(() => setBusy(false));
  }

  const fileControl = (
    <>
      <input
        ref={fileInput}
        type="file"
        accept=".csv,.txt,text/csv"
        hidden
        data-testid="trade-import-file"
        onChange={async (event) => {
          const picked = event.target.files?.[0];
          event.target.value = '';
          if (picked) await loadFile(picked);
        }}
      />
      <button
        type="button"
        className={file ? undefined : 'primary'}
        data-autofocus
        onClick={() => fileInput.current?.click()}
      >
        {file ? 'Choose another file' : 'Choose CSV file'}
      </button>
    </>
  );

  return (
    <Modal title="Import CSV" onClose={onClose} className="trade-import-dialog">
      <div className="stack">
        {!file && (
          <p className="muted small">
            Exports from {TRADE_IMPORTERS.map((importer) => importer.label).join(', ')} are
            recognised. Other files can be mapped column by column.
          </p>
        )}
        {file && (
          <div className="trade-import-source">
            <span className="trade-import-file mono" title={file.name}>
              {file.name}
            </span>
            <label>
              Format
              <select value={formatId} onChange={(event) => changeFormat(event.target.value)}>
                {TRADE_IMPORTERS.map((importer) => (
                  <option key={importer.id} value={importer.id}>
                    {importer.label}
                    {importer.id === file.detected ? ' (detected)' : ''}
                  </option>
                ))}
                <option value={MAPPED}>Other CSV (map columns)</option>
              </select>
            </label>
            <label>
              Add to
              <select
                value={targetId}
                disabled={!targets.length}
                onChange={(event) => setTargetId(event.target.value)}
              >
                {!targets.length && <option value="">No venue accounts or wallets</option>}
                {targets.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {file && !file.detected && formatId === MAPPED && (
          <p className="small">Format not recognised. Map its columns to import it.</p>
        )}
        {file && formatId === MAPPED && mapping && (
          <ColumnMappingFields headers={file.headers} mapping={mapping} onChange={changeMapping} />
        )}
        {preview && (
          <>
            <p className="small trade-import-summary" aria-live="polite">
              {rows(preview.result.drafts.length)} read
              {duplicateCount ? ` · ${duplicateCount} already imported or repeated` : ''}
              {preview.result.skipped.length ? ` · ${preview.result.skipped.length} skipped` : ''}
            </p>
            {preview.result.drafts.length > 0 && (
              <div className="trade-import-table-wrap">
                <table className="trade-import-table">
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="visually-hidden">Import</span>
                      </th>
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
                      <th scope="col">Reference</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.result.drafts.slice(0, PREVIEW_ROWS).map((draft, index) => {
                      const duplicate = preview.duplicates[index];
                      const label = `${KIND_LABELS[draft.kind]} ${formatTime(draft.occurredAt)}`;
                      return (
                        <tr key={index} className={included(index) ? undefined : 'is-excluded'}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Import ${label}`}
                              checked={included(index)}
                              onChange={(event) => toggle(index, event.target.checked)}
                            />
                          </td>
                          <td className="mono">{formatTime(draft.occurredAt)}</td>
                          <td>{KIND_LABELS[draft.kind]}</td>
                          <td className="mono numeric">{formatBitcoinAmount(draft.sats)}</td>
                          <td className="mono numeric">{formatFiat(draft)}</td>
                          <td className="mono numeric">{formatFee(draft)}</td>
                          <td className="mono trade-import-ref" title={draft.note}>
                            {draft.externalRef}
                          </td>
                          <td>{duplicate ? 'Duplicate' : ''}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {preview.result.drafts.length > PREVIEW_ROWS && (
              <p className="muted small">
                Showing the first {PREVIEW_ROWS} rows. All {preview.result.drafts.length} rows are
                imported unless excluded.
              </p>
            )}
            {preview.result.skipped.length > 0 && (
              <details className="trade-import-skipped">
                <summary>{rows(preview.result.skipped.length)} skipped</summary>
                <ul>
                  {preview.result.skipped.map((row, index) => (
                    <li key={index}>
                      Line {row.line}: {row.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="button-row">
          {fileControl}
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          {file && (
            <button
              type="button"
              className="primary"
              disabled={busy || !target || !chosen.length}
              onClick={confirm}
            >
              Import {chosen.length}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

const KIND_CHOICES: { value: NonNullable<ColumnMapping['fixedKind']>; label: string }[] = [
  { value: 'buy', label: 'Every row is a buy' },
  { value: 'sell', label: 'Every row is a sell' },
  { value: 'sign', label: 'Positive is a buy, negative a sell' },
  { value: 'withdrawal', label: 'Every row is a withdrawal' },
  { value: 'deposit', label: 'Every row is a deposit' },
];

function ColumnMappingFields({
  headers,
  mapping,
  onChange,
}: {
  headers: string[];
  mapping: ColumnMapping;
  onChange: (change: Partial<ColumnMapping>) => void;
}) {
  const column = (
    label: string,
    field: 'date' | 'btc' | 'fiat' | 'fee' | 'reference' | 'txid' | 'address' | 'note',
    required = false,
  ) => (
    <label>
      {label}
      <select
        value={mapping[field] ?? ''}
        required={required}
        onChange={(event) => onChange({ [field]: event.target.value || undefined })}
      >
        <option value="">{required ? 'Choose a column' : 'None'}</option>
        {headers.map((header) => (
          <option key={header} value={header}>
            {header}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <fieldset className="trade-import-mapping">
      <legend>Columns</legend>
      {column('Date', 'date', true)}
      {column('Bitcoin amount (BTC)', 'btc', true)}
      <label>
        Type
        <select
          value={mapping.kind ? `column:${mapping.kind}` : `fixed:${mapping.fixedKind ?? 'buy'}`}
          onChange={(event) => {
            const [mode, value] = [
              event.target.value.slice(0, event.target.value.indexOf(':')),
              event.target.value.slice(event.target.value.indexOf(':') + 1),
            ];
            onChange(
              mode === 'column'
                ? { kind: value, fixedKind: undefined }
                : { kind: undefined, fixedKind: value as ColumnMapping['fixedKind'] },
            );
          }}
        >
          {headers.map((header) => (
            <option key={header} value={`column:${header}`}>
              {header}
            </option>
          ))}
          {KIND_CHOICES.map((choice) => (
            <option key={choice.value} value={`fixed:${choice.value}`}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
      {column('Fiat amount', 'fiat')}
      <label>
        Currency
        <select
          value={mapping.currency ? `column:${mapping.currency}` : `fixed:${mapping.fixedCurrency}`}
          onChange={(event) => {
            const value = event.target.value;
            onChange(
              value.startsWith('column:')
                ? { currency: value.slice(7), fixedCurrency: undefined }
                : { currency: undefined, fixedCurrency: value.slice(6) as FiatCurrency },
            );
          }}
        >
          {CURRENCIES.map((code) => (
            <option key={code} value={`fixed:${code}`}>
              {code}
            </option>
          ))}
          {headers.map((header) => (
            <option key={header} value={`column:${header}`}>
              Column {header}
            </option>
          ))}
        </select>
      </label>
      {column('Fee', 'fee')}
      <label>
        Fee currency
        <select
          value={
            mapping.feeCurrency
              ? `column:${mapping.feeCurrency}`
              : `fixed:${mapping.fixedFeeCurrency ?? ''}`
          }
          onChange={(event) => {
            const value = event.target.value;
            onChange(
              value.startsWith('column:')
                ? { feeCurrency: value.slice(7), fixedFeeCurrency: undefined }
                : {
                    feeCurrency: undefined,
                    fixedFeeCurrency: (value.slice(6) || undefined) as
                      ColumnMapping['fixedFeeCurrency'] | undefined,
                  },
            );
          }}
        >
          <option value="fixed:">Same as fiat</option>
          <option value="fixed:BTC">BTC</option>
          {headers.map((header) => (
            <option key={header} value={`column:${header}`}>
              Column {header}
            </option>
          ))}
        </select>
      </label>
      {column('Reference', 'reference')}
      {column('Transaction ID', 'txid')}
      {column('Address', 'address')}
      {column('Note', 'note')}
      <label>
        Decimal separator
        <select
          value={mapping.decimal}
          onChange={(event) =>
            onChange({ decimal: event.target.value as ColumnMapping['decimal'] })
          }
        >
          <option value="auto">Detect</option>
          <option value=".">Point (1,234.56)</option>
          <option value=",">Comma (1.234,56)</option>
        </select>
      </label>
      <label>
        Dates
        <select
          value={mapping.monthFirst ? 'month' : 'day'}
          onChange={(event) => onChange({ monthFirst: event.target.value === 'month' })}
        >
          <option value="day">Day first (31.01.2024)</option>
          <option value="month">Month first (01/31/2024)</option>
        </select>
      </label>
    </fieldset>
  );
}
