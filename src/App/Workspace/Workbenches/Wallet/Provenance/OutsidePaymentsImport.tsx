import { useId, useMemo, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { isSavedBankRow } from '../../../../../Core/Workspace/FiatPayments/fiatPaymentEdits';
import {
  FIAT_CURRENCIES,
  type FiatCurrency,
  type FiatPayment,
  type FiatPaymentDirection,
} from '../../../../../Core/Workspace/FiatPayments/fiatPayments';
import {
  bankCsvHeaders,
  isAccountDataHeader,
  suggestBankMapping,
  type BankCsvMapping,
} from '../../../../../Core/Workspace/FiatPayments/import/bankCsv';
import {
  paymentsFromTickedRows,
  type BankImportResult,
  type BankRow,
} from '../../../../../Core/Workspace/FiatPayments/import/bankRows';
import { decodeBankFile } from '../../../../../Core/Workspace/FiatPayments/import/decode';
import {
  MAX_PASTE_CHARS,
  parsePastedRows,
} from '../../../../../Core/Workspace/FiatPayments/import/paste';
import {
  detectBankFormat,
  readBankText,
  type BankFileFormat,
} from '../../../../../Core/Workspace/FiatPayments/import/registry';
import type { DecimalStyle } from '../../../../../Core/Workspace/Trades/import/mapped';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Modal } from '../../../../Dialogs/Modal';
import { useTranslation } from '../../../../i18n';
import { usePrivate } from '../../../../privacyMode';
import { fiat } from '../../Trades/tradesView';
import { counterpartyOptions, PLATFORM_SUGGESTIONS } from './OutsidePaymentsForm';
import { paymentDateText, readerMessage } from './OutsidePaymentsText';

/** Rows the preview lists per page, and skipped lines it lists; the counts cover all of them. */
const SHOWN_ROWS = 500;
const SHOWN_SKIPPED = 100;

/** The time zone of this device, offered first. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

const TIME_ZONES: readonly string[] = [
  'UTC',
  ...(typeof Intl.supportedValuesOf === 'function'
    ? Intl.supportedValuesOf('timeZone').filter((zone) => zone !== 'UTC')
    : []),
];

type MappingField = 'date' | 'amount' | 'currency' | 'reference' | 'counterparty' | 'purpose';
const MAPPING_FIELDS: readonly { field: MappingField; label: string; required?: boolean }[] = [
  { field: 'date', label: 'Booking date', required: true },
  { field: 'amount', label: 'Amount (negative = paid)', required: true },
  { field: 'currency', label: 'Currency column' },
  { field: 'reference', label: 'Bank reference' },
  { field: 'counterparty', label: 'Name of the other party' },
  { field: 'purpose', label: 'Purpose' },
];

function formatName(t: ReturnType<typeof useTranslation>, format: BankFileFormat | undefined) {
  if (!format) return t('Columns mapped by hand');
  if (format.kind === 'camt053') return 'camt.053 (ISO 20022)';
  if (format.kind === 'revolut') return 'Revolut CSV';
  return format.label;
}

interface Source {
  name?: string;
  text: string;
  format?: BankFileFormat;
}

/**
 * Reads a bank file (camt.053, Revolut CSV, a German bank preset or any CSV through a column
 * mapping) or pasted rows into a preview where the user ticks the payments that were bitcoin
 * trades. Everything runs in the browser. Only ticked rows are saved, without IBAN, BIC, balance
 * or the statement text (unless the user keeps it as the note); everything else is dropped with
 * the dialog. `onConfirm` receives the new payments; a thrown error keeps the dialog open.
 */
export function OutsidePaymentsImport({
  workspace,
  existing,
  mode,
  onConfirm,
  onClose,
}: {
  workspace: Workspace;
  existing: readonly FiatPayment[];
  mode: 'file' | 'paste';
  onConfirm: (payments: FiatPayment[]) => void;
  onClose: () => void;
}) {
  const t = useTranslation();
  const reveal = usePrivate();
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<Source>();
  const [pasted, setPasted] = useState('');
  const [pasteCurrency, setPasteCurrency] = useState<FiatCurrency>('EUR');
  const [pasteDirection, setPasteDirection] = useState<FiatPaymentDirection>('paid');
  const [timeZone, setTimeZone] = useState(deviceTimeZone);
  const [mapping, setMapping] = useState<BankCsvMapping>();
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [page, setPage] = useState(0);
  const [notes, setNotes] = useState<ReadonlySet<number>>(new Set());
  const [platform, setPlatform] = useState('');
  const [counterpartyId, setCounterpartyId] = useState('');
  const [error, setError] = useState('');
  const parties = counterpartyOptions(workspace);

  const read = useMemo((): { result?: BankImportResult; error?: string } => {
    try {
      if (mode === 'paste')
        return pasted.trim()
          ? {
              result: parsePastedRows(pasted, {
                currency: pasteCurrency,
                direction: pasteDirection,
                timeZone,
              }),
            }
          : {};
      if (!source) return {};
      const result = readBankText(source.text, { timeZone, mapping });
      return result ? { result } : {};
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : 'Could not read the file.' };
    }
  }, [mode, pasted, pasteCurrency, pasteDirection, timeZone, source, mapping]);
  const result = read.result;
  const rows = result?.rows ?? [];
  const saved = useMemo(
    () =>
      new Set(
        result
          ? result.rows
              .filter((row) => isSavedBankRow(existing, row, result.source))
              .map((row) => row.line)
          : [],
      ),
    [existing, result],
  );
  const chosen = rows.filter((row) => ticked.has(row.line) && !saved.has(row.line));
  // Every row can be seen and ticked: long statements are shown page by page, and "Tick all"
  // ticks only the rows on the page.
  const pages = Math.max(1, Math.ceil(rows.length / SHOWN_ROWS));
  const shownPage = Math.min(page, pages - 1);
  const shown = rows.slice(shownPage * SHOWN_ROWS, (shownPage + 1) * SHOWN_ROWS);
  const headers = useMemo(
    () => (source && (mapping || !source.format) ? bankCsvHeaders(source.text) : []),
    [source, mapping],
  );

  async function chooseFile(file: File) {
    setError('');
    let text: string;
    try {
      text = decodeBankFile(new Uint8Array(await file.arrayBuffer()));
    } catch (cause) {
      setError(
        readerMessage(t, cause instanceof Error ? cause.message : 'Could not read the file.'),
      );
      return;
    }
    const format = detectBankFormat(text);
    setSource({ name: file.name, text, format });
    setMapping(format ? undefined : suggestBankMapping(bankCsvHeaders(text)));
    resetPicks();
  }

  /** Ticks and kept notes belong to the rows of one reading; a new reading starts empty. */
  function resetPicks() {
    setTicked(new Set());
    setNotes(new Set());
    setPage(0);
  }

  const toggle = (set: ReadonlySet<number>, line: number) => {
    const next = new Set(set);
    if (next.has(line)) next.delete(line);
    else next.add(line);
    return next;
  };

  function confirm() {
    if (!result || !chosen.length) return;
    setError('');
    const picks = chosen.map((row) => ({
      line: row.line,
      ...(notes.has(row.line) && row.description && { note: row.description }),
      ...(platform.trim() && { platform: platform.trim() }),
      ...(counterpartyId && { counterpartyId }),
    }));
    try {
      onConfirm(paymentsFromTickedRows(result, picks));
    } catch (cause) {
      setError(readerMessage(t, cause instanceof Error ? cause.message : 'Could not save.'));
      return;
    }
    onClose();
  }

  const unchecked = source?.format?.kind === 'revolut' || source?.format?.kind === 'preset';
  const setField = (field: MappingField, value: string) =>
    setMapping((current) => ({
      ...(current ?? suggestBankMapping(headers)),
      [field]: field === 'date' || field === 'amount' ? value : value || undefined,
    }));

  return (
    <Modal
      title={t(mode === 'paste' ? 'Paste payment rows' : 'Import bank file')}
      onClose={onClose}
      className="outside-payments-import"
    >
      <div className="stack">
        <p className="small muted">
          {t(
            'Tick the rows that were bitcoin trades. Only ticked rows are saved, without IBAN, BIC or balance. The file is read in this browser and not sent anywhere.',
          )}
        </p>
        {mode === 'file' && !source && (
          <p className="small muted">
            {t(
              'camt.053 XML, Revolut CSV, CSV exports of N26, DKB, ING, Sparkasse or Volksbank, or any CSV whose columns you map.',
            )}
          </p>
        )}
        {mode === 'paste' && (
          <div className="outside-payments-paste">
            <label>
              {t(
                'Rows from online banking or a spreadsheet: date, amount, optional currency and text',
              )}
              <textarea
                rows={6}
                value={pasted}
                maxLength={MAX_PASTE_CHARS}
                data-autofocus
                placeholder={'2026-03-15\t-500.00\tEUR\tRoboSats seller'}
                onChange={(event) => {
                  setPasted(event.target.value);
                  resetPicks();
                }}
              />
            </label>
            <div className="outside-payments-options">
              <label>
                {t('Currency of rows without one')}
                <select
                  value={pasteCurrency}
                  onChange={(event) => setPasteCurrency(event.target.value as FiatCurrency)}
                >
                  {FIAT_CURRENCIES.map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </select>
              </label>
              <label>
                {t('Amounts without a sign')}
                <select
                  value={pasteDirection}
                  onChange={(event) =>
                    setPasteDirection(event.target.value as FiatPaymentDirection)
                  }
                >
                  <option value="paid">{t('I paid (a purchase)')}</option>
                  <option value="received">{t('I was paid (a sale)')}</option>
                </select>
              </label>
            </div>
          </div>
        )}
        {mode === 'file' && source && (
          <div className="outside-payments-options">
            <span className="mono small" title={reveal(source.name ?? '')}>
              {reveal(source.name ?? '')}
            </span>
            <span className="small">
              {t('Format')}: {mapping ? t('Columns mapped by hand') : formatName(t, source.format)}
            </span>
            {source.format?.kind !== 'camt053' && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  if (mapping && source.format) setMapping(undefined);
                  else
                    setMapping(
                      source.format?.kind === 'preset'
                        ? source.format.mapping
                        : suggestBankMapping(bankCsvHeaders(source.text)),
                    );
                  resetPicks();
                }}
              >
                {mapping && source.format ? t('Use the detected format') : t('Map columns')}
              </button>
            )}
          </div>
        )}
        {mode === 'file' && source && !source.format && (
          <p className="small warning">
            {t('Format not recognised. Map the columns of the file.')}
          </p>
        )}
        {unchecked && !mapping && (
          <p className="small warning">
            {t(
              'This format was not checked against a real file. Check the rows before you save them.',
            )}
          </p>
        )}
        {mode === 'file' && source && mapping && (
          <fieldset className="outside-payments-mapping">
            <legend>{t('Columns')}</legend>
            {MAPPING_FIELDS.map(({ field, label, required }) => (
              <label key={field}>
                {t(label)}
                <select
                  value={mapping[field] ?? ''}
                  onChange={(event) => {
                    setField(field, event.target.value);
                    resetPicks();
                  }}
                >
                  <option value="">{required ? t('Choose…') : t('None')}</option>
                  {headers
                    .filter((header) => !isAccountDataHeader(header))
                    .map((header) => (
                      <option key={header} value={header}>
                        {header}
                      </option>
                    ))}
                </select>
              </label>
            ))}
            {!mapping.currency && (
              <label>
                {t('Currency of every row')}
                <select
                  value={mapping.fixedCurrency ?? 'EUR'}
                  onChange={(event) =>
                    setMapping({ ...mapping, fixedCurrency: event.target.value as FiatCurrency })
                  }
                >
                  {FIAT_CURRENCIES.map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t('Decimal separator')}
              <select
                value={mapping.decimal}
                onChange={(event) =>
                  setMapping({ ...mapping, decimal: event.target.value as DecimalStyle })
                }
              >
                <option value="auto">{t('Detect')}</option>
                <option value=",">{t('Comma (1.234,56)')}</option>
                <option value=".">{t('Point (1,234.56)')}</option>
              </select>
            </label>
            <p className="small muted">{t('IBAN, BIC and balance columns are never read.')}</p>
          </fieldset>
        )}
        {(source || mode === 'paste') && (
          <label className="outside-payments-zone">
            {t('Time zone of times in the file')}
            <select value={timeZone} onChange={(event) => setTimeZone(event.target.value)}>
              {TIME_ZONES.map((name) => (
                <option key={name} value={name}>
                  {name}
                  {name === deviceTimeZone() ? ` (${t('this device')})` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {read.error && (
          <p className="small warning" role="status">
            {readerMessage(t, read.error)}
          </p>
        )}
        {result?.notices.map((notice) => (
          <p key={notice} className="small warning">
            {readerMessage(t, notice)}
          </p>
        ))}
        {result && (
          <>
            <div className="outside-payments-options">
              <p className="small" aria-live="polite">
                {[
                  t('{count} rows', { count: rows.length.toLocaleString() }),
                  t('{count} ticked', { count: chosen.length.toLocaleString() }),
                  saved.size
                    ? t('{count} already saved', { count: saved.size.toLocaleString() })
                    : '',
                  result.skipped.length
                    ? t('{count} skipped', { count: result.skipped.length.toLocaleString() })
                    : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <button
                type="button"
                className="text-button"
                disabled={!rows.length}
                onClick={() =>
                  setTicked(
                    chosen.length
                      ? new Set()
                      : new Set(shown.filter((row) => !saved.has(row.line)).map((row) => row.line)),
                  )
                }
              >
                {chosen.length
                  ? t('Untick all')
                  : pages > 1
                    ? t('Tick the {count} rows shown', { count: shown.length.toLocaleString() })
                    : t('Tick all')}
              </button>
            </div>
            {rows.length > 0 && (
              <div className="outside-payments-preview">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('Bitcoin trade')}</th>
                      <th scope="col">{t('Date')}</th>
                      <th scope="col">{t('Amount')}</th>
                      <th scope="col">{t('Text from the statement')}</th>
                      <th scope="col">{t('Keep as note')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((row) => (
                      <PreviewRow
                        key={row.line}
                        row={row}
                        id={id}
                        saved={saved.has(row.line)}
                        ticked={ticked.has(row.line)}
                        keepNote={notes.has(row.line)}
                        timeZone={timeZone}
                        onTick={() => setTicked((current) => toggle(current, row.line))}
                        onKeepNote={() => setNotes((current) => toggle(current, row.line))}
                      />
                    ))}
                  </tbody>
                </table>
                {pages > 1 && (
                  <div className="outside-payments-options">
                    <button
                      type="button"
                      className="text-button"
                      disabled={shownPage === 0}
                      onClick={() => setPage(shownPage - 1)}
                    >
                      {t('Previous rows')}
                    </button>
                    <span className="small muted" aria-live="polite">
                      {t('Rows {from} to {to} of {count}', {
                        from: (shownPage * SHOWN_ROWS + 1).toLocaleString(),
                        to: (shownPage * SHOWN_ROWS + shown.length).toLocaleString(),
                        count: rows.length.toLocaleString(),
                      })}
                    </span>
                    <button
                      type="button"
                      className="text-button"
                      disabled={shownPage === pages - 1}
                      onClick={() => setPage(shownPage + 1)}
                    >
                      {t('Next rows')}
                    </button>
                  </div>
                )}
              </div>
            )}
            {result.skipped.length > 0 && (
              <details className="lightning-import-problems">
                <summary>
                  {t('Rows skipped')} ({result.skipped.length.toLocaleString()})
                </summary>
                <ul>
                  {result.skipped.slice(0, SHOWN_SKIPPED).map((skip, index) => (
                    <li key={index}>
                      <span className="provenance-date">{t('Row {row}', { row: skip.line })}</span>
                      <span>{readerMessage(t, skip.reason)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {chosen.length > 0 && (
              <div className="outside-payments-options">
                <label>
                  {t('Platform of the ticked rows')}
                  <input
                    list={`${id}-platforms`}
                    value={platform}
                    placeholder={t('Optional, such as RoboSats')}
                    onChange={(event) => setPlatform(event.target.value)}
                  />
                  <datalist id={`${id}-platforms`}>
                    {PLATFORM_SUGGESTIONS.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </label>
                {parties.length > 0 && (
                  <label>
                    {t('Counterparty')}
                    <select
                      value={counterpartyId}
                      onChange={(event) => {
                        const party = parties.find((entry) => entry.id === event.target.value);
                        setCounterpartyId(event.target.value);
                        if (party?.platform && !platform.trim()) setPlatform(party.platform);
                      }}
                    >
                      <option value="">{t('None')}</option>
                      {parties.map((party) => (
                        <option key={party.id} value={party.id}>
                          {party.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
          </>
        )}
        {mode === 'file' && source && !result && !read.error && (
          <p className="small warning">{t('Choose the date and amount columns.')}</p>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="button-row">
          {mode === 'file' && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept=".csv,.xml,.txt,text/csv,application/xml,text/xml"
                hidden
                data-testid="outside-payments-file"
                onChange={async (event) => {
                  const picked = event.target.files?.[0];
                  event.target.value = '';
                  if (picked) await chooseFile(picked);
                }}
              />
              <button
                type="button"
                className={source ? undefined : 'primary'}
                data-autofocus
                onClick={() => fileInput.current?.click()}
              >
                <Upload size={14} aria-hidden="true" />{' '}
                {source ? t('Choose another file') : t('Choose file')}
              </button>
            </>
          )}
          <button type="button" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="button" className="primary" disabled={!chosen.length} onClick={confirm}>
            {t('Save {count} ticked', { count: chosen.length.toLocaleString() })}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PreviewRow({
  row,
  id,
  saved,
  ticked,
  keepNote,
  timeZone,
  onTick,
  onKeepNote,
}: {
  row: BankRow;
  timeZone: string;
  id: string;
  saved: boolean;
  ticked: boolean;
  keepNote: boolean;
  onTick: () => void;
  onKeepNote: () => void;
}) {
  const t = useTranslation();
  const reveal = usePrivate();
  const amount = fiat(row.amount, row.currency);
  const date = paymentDateText(row.date, timeZone);
  const label = t(
    row.direction === 'paid' ? 'Paid {amount} on {date}' : 'Received {amount} on {date}',
    {
      amount: reveal(amount),
      date,
    },
  );
  return (
    <tr className={saved ? 'muted' : undefined}>
      <td>
        <input
          type="checkbox"
          id={`${id}-row-${row.line}`}
          checked={ticked && !saved}
          disabled={saved}
          aria-label={label}
          onChange={onTick}
        />
      </td>
      <td className="provenance-date">{date}</td>
      <td className="outside-payment-amount">
        {row.direction === 'paid' ? '−' : '+'}
        {reveal(amount)}
        {saved && <span className="provenance-badge">{t('already saved')}</span>}
        {row.warnings?.map((warning) => (
          <span key={warning} className="provenance-badge warning">
            {readerMessage(t, warning)}
          </span>
        ))}
      </td>
      <td className="outside-payment-text">{reveal(row.description ?? '')}</td>
      <td>
        {row.description && (
          <input
            type="checkbox"
            checked={keepNote}
            disabled={saved || !ticked}
            aria-label={t('Keep the statement text as note')}
            onChange={onKeepNote}
          />
        )}
      </td>
    </tr>
  );
}
