import { useEffect, useMemo, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import {
  MAX_LIGHTNING_IMPORT_BYTES,
  type LightningImportProblem,
} from '../../../../../Core/Workspace/Lightning/import/importer';
import {
  detectLightningImporter,
  LIGHTNING_IMPORTERS,
  lightningImporterById,
} from '../../../../../Core/Workspace/Lightning/import/registry';
import type { LightningEntry } from '../../../../../Core/Workspace/Lightning/lightningRecords';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Amount } from '../../../../Controls/Display/Amount';
import { transactionBlockTime } from '../../../../Controls/Display/transactionTime';
import { Modal } from '../../../../Dialogs/Modal';
import { useTranslation } from '../../../../i18n';
import { usePrivate } from '../../../../privacyMode';
import { useChainDataReads, useTransactionFetch } from '../../../TransactionFetchProvider';
import { loadedBlockTime, previewLightningImport } from './lightningImportPreview';

/** Rows not read or skipped that the dialog lists; the counts cover all of them. */
const SHOWN_PROBLEMS = 100;

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Zones offered when a file's times have no offset. No default: the user picks the device's. */
const TIME_ZONES: readonly string[] = [
  'UTC',
  ...(typeof Intl.supportedValuesOf === 'function'
    ? Intl.supportedValuesOf('timeZone').filter((zone) => zone !== 'UTC')
    : []),
];

const counted = (t: ReturnType<typeof useTranslation>, count: number, one: string, many: string) =>
  count === 1 ? t(one) : t(many, { count: count.toLocaleString() });

function ProblemList({
  title,
  problems,
  open,
}: {
  title: string;
  problems: readonly LightningImportProblem[];
  open?: boolean;
}) {
  const t = useTranslation();
  if (!problems.length) return null;
  return (
    <details className="lightning-import-problems" open={open}>
      <summary>
        {title} ({problems.length.toLocaleString()})
      </summary>
      <ul>
        {problems.slice(0, SHOWN_PROBLEMS).map((problem, index) => (
          <li key={index}>
            <span className="provenance-date">
              {problem.row ? t('Row {row}', { row: problem.row }) : t('File')}
            </span>
            <span>{t(problem.reason)}</span>
          </li>
        ))}
      </ul>
      {problems.length > SHOWN_PROBLEMS && (
        <p className="small muted">
          {t('{count} more not shown.', {
            count: (problems.length - SHOWN_PROBLEMS).toLocaleString(),
          })}
        </p>
      )}
    </details>
  );
}

/**
 * Reads a Phoenix, LND, Core Lightning, Blink, Zeus, Alby Hub or Bull Bitcoin file into one
 * account's Lightning ledger. Times without an offset wait for the user to choose the time zone
 * of the device that wrote the file. The preview
 * lists what is new, what the ledger already has, and every row that could not be read with
 * its reason. LND channel lists carry no dates; their entries take the block time of the
 * channel transaction, from loaded transactions or, when the user asks, a lookup by txid.
 * `onConfirm` receives the new entries; a thrown error keeps the dialog open.
 */
export function LightningImportDialog({
  workspace,
  existing,
  onConfirm,
  onClose,
}: {
  workspace: Pick<Workspace, 'chainData' | 'network'>;
  /** The account's ledger entries. */
  existing: readonly LightningEntry[];
  onConfirm: (entries: LightningEntry[]) => void;
  onClose: () => void;
}) {
  const t = useTranslation();
  const reveal = usePrivate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; text: string; detected?: string }>();
  const [importerId, setImporterId] = useState<string>();
  const [timeZone, setTimeZone] = useState('');
  const [error, setError] = useState('');
  const [looked, setLooked] = useState<ReadonlyMap<string, string>>(new Map());
  const [lookup, setLookup] = useState<{ busy: boolean; failed: number }>();
  const reads = useChainDataReads();
  const fetchTransaction = useTransactionFetch('visible');
  const abort = useRef<AbortController>(undefined);
  useEffect(() => () => abort.current?.abort(), []);

  const importer = importerId ? lightningImporterById(importerId) : undefined;
  const { chainData, network } = workspace;
  const preview = useMemo(
    () =>
      file && importer
        ? previewLightningImport(file.text, importer, existing, {
            network,
            blockTime: (txid) => loadedBlockTime({ chainData }, txid) ?? looked.get(txid),
            timeZone: timeZone || undefined,
          })
        : undefined,
    [file, importer, existing, network, chainData, looked, timeZone],
  );

  async function chooseFile(chosen: File) {
    setError('');
    if (chosen.size > MAX_LIGHTNING_IMPORT_BYTES) {
      setError(t('The file exceeds 25 MB.'));
      return;
    }
    const text = await chosen.text().catch(() => undefined);
    if (text === undefined) {
      setError(t('Could not read the file.'));
      return;
    }
    const detected = detectLightningImporter(text)?.id;
    abort.current?.abort();
    setFile({ name: chosen.name, text, detected });
    setImporterId(detected ?? LIGHTNING_IMPORTERS[0].id);
    setTimeZone('');
    setLooked(new Map());
    setLookup(undefined);
  }

  function lookUpDates(txids: readonly string[]) {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setLookup({ busy: true, failed: 0 });
    const found = new Map<string, string>();
    let failed = 0;
    // One request per transaction, through the session's scheduler; only txids leave the browser.
    Promise.all(
      txids.map((txid) =>
        fetchTransaction(network, txid, controller.signal).then(
          (transaction) => {
            const time = transactionBlockTime(transaction)?.iso;
            if (time) found.set(txid, time);
            else failed++;
          },
          () => {
            failed++;
          },
        ),
      ),
    ).then(() => {
      if (controller.signal.aborted) return;
      setLooked((current) => new Map([...current, ...found]));
      setLookup({ busy: false, failed });
    });
  }

  function confirm() {
    if (!preview?.fresh.length) return;
    setError('');
    try {
      onConfirm(preview.fresh);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? t('Import failed: {reason}', { reason: t(cause.message) })
          : t('Import failed.'),
      );
      return;
    }
    onClose();
  }

  const fileProblem = preview?.problems.find((problem) => problem.row === 0);
  return (
    <Modal title={t('Import Lightning history')} onClose={onClose} className="lightning-import">
      <div className="stack">
        {!file && (
          <p className="muted small">
            {t(
              'Phoenix CSV export, LND lncli JSON (listpayments, listinvoices, listchannels or closedchannels) or Core Lightning bookkeeper CSV (bkpr-dumpincomecsv, harmony or koinly).',
            )}{' '}
            {t('Also the CSV exports of Blink, Zeus, Alby Hub and the Bull Bitcoin wallet.')}
          </p>
        )}
        {file && (
          <div className="lightning-import-source">
            <span className="lightning-import-file mono" title={reveal(file.name)}>
              {reveal(file.name)}
            </span>
            <label>
              {t('Format')}
              <select
                value={importerId}
                onChange={(event) => {
                  setImporterId(event.target.value);
                  setLookup(undefined);
                }}
              >
                {LIGHTNING_IMPORTERS.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {t(entry.label)}
                    {entry.id === file.detected ? ` (${t('detected')})` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {file && !file.detected && (
          <p className="small warning">
            {t('Format not recognised. Choose the format the file was exported in.')}
          </p>
        )}
        {file && importer?.hint && <p className="small muted">{t(importer.hint)}</p>}
        {file && (preview?.result.needsTimeZone || timeZone) && (
          <div className="lightning-import-source">
            <p className="small warning">
              {t(
                'Some times in this file have no time zone. Choose the time zone of the device that exported it.',
              )}
            </p>
            <label>
              {t('Time zone')}
              <select value={timeZone} onChange={(event) => setTimeZone(event.target.value)}>
                <option value="">{t('Choose…')}</option>
                {TIME_ZONES.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {preview && !fileProblem && (
          <>
            <p className="small" aria-live="polite">
              {[
                counted(t, preview.fresh.length, '1 new entry', '{count} new entries'),
                preview.duplicates
                  ? counted(t, preview.duplicates, '1 already imported', '{count} already imported')
                  : '',
                preview.problems.length
                  ? counted(t, preview.problems.length, '1 row not read', '{count} rows not read')
                  : '',
                preview.skipped.length
                  ? counted(t, preview.skipped.length, '1 row skipped', '{count} rows skipped')
                  : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {preview.from !== undefined && preview.until !== undefined && (
              <dl className="lightning-import-figures">
                <div>
                  <dt>{t('Period')}</dt>
                  <dd>
                    {dayOf(preview.from)} – {dayOf(preview.until)}
                  </dd>
                </div>
                <div>
                  <dt>{t('Balance change')}</dt>
                  <Amount value={preview.netSats} as="dd" signed />
                </div>
                <div>
                  <dt>{t('Fees')}</dt>
                  <Amount value={preview.feeSats} as="dd" />
                </div>
              </dl>
            )}
            {preview.undated.length > 0 && (
              <div className="lightning-import-undated">
                <p className="small warning">
                  {t(
                    preview.undated.length === 1
                      ? 'A channel entry needs the date of its on-chain transaction, which is not loaded.'
                      : '{count} channel entries need the date of their on-chain transactions, which are not loaded.',
                    { count: preview.undated.length.toLocaleString() },
                  )}
                </p>
                {reads && (
                  <button
                    type="button"
                    disabled={lookup?.busy}
                    onClick={() => lookUpDates(preview.undated)}
                  >
                    {lookup?.busy ? t('Looking up dates…') : t('Look up dates')}
                  </button>
                )}
                {lookup && !lookup.busy && lookup.failed > 0 && (
                  <p className="small" role="status">
                    {counted(
                      t,
                      lookup.failed,
                      '1 transaction could not be dated.',
                      '{count} transactions could not be dated.',
                    )}
                  </p>
                )}
              </div>
            )}
            <ProblemList title={t('Rows not read')} problems={preview.problems} open />
            <ProblemList title={t('Rows skipped')} problems={preview.skipped} />
          </>
        )}
        {fileProblem && (
          <p className="small warning" role="status">
            {t(fileProblem.reason)}
          </p>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="button-row lightning-import-footer">
          <input
            ref={fileInput}
            type="file"
            accept=".csv,.json,.txt,text/csv,application/json"
            hidden
            data-testid="lightning-import-file"
            onChange={async (event) => {
              const picked = event.target.files?.[0];
              event.target.value = '';
              if (picked) await chooseFile(picked);
            }}
          />
          <button
            type="button"
            className={file ? undefined : 'primary'}
            data-autofocus
            onClick={() => fileInput.current?.click()}
          >
            <Upload size={14} aria-hidden="true" />{' '}
            {file ? t('Choose another file') : t('Choose file')}
          </button>
          <button type="button" onClick={onClose}>
            {t('Cancel')}
          </button>
          {file && (
            <button
              type="button"
              className="primary"
              disabled={!preview?.fresh.length || lookup?.busy}
              onClick={confirm}
            >
              {t('Import {count}', { count: (preview?.fresh.length ?? 0).toLocaleString() })}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
