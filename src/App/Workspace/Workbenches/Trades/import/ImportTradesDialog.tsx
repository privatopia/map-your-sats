import { useTranslation } from '../../../../i18n';
import { useTradesFormat } from '../useTradesFormat';
import { useRef, useState } from 'react';
import type { TradeDraft } from '../../../../../Core/Workspace/Trades/tradeDraft';
import { MAX_TRADE_IMPORT_BYTES } from '../../../../../Core/Workspace/Trades/import/csv';
import { detectDateOrder } from '../../../../../Core/Workspace/Trades/import/dates';
import {
  draftScopes,
  type ImportLinks,
  type KnownEntities,
} from '../../../../../Core/Workspace/Trades/import/entityLinks';
import type { EnteredCoveringPurchase } from '../../../../../Core/Workspace/Trades/addTradeDrafts';
import {
  distinctValues,
  type ColumnMapping,
  type KindChoice,
} from '../../../../../Core/Workspace/Trades/import/mapped';
import {
  importerById,
  TRADE_IMPORTERS,
  type TradeDraftIdentity,
} from '../../../../../Core/Workspace/Trades/import/registry';
import type { TradeImportTemplate } from '../../../../../Core/Workspace/Trades/import/templateRecords';
import type { ImportTemplateInput } from '../../../../../Core/Workspace/Trades/import/templates';
import { Modal } from '../../../../Dialogs/Modal';
import { ImportErrorBoundary } from './ImportErrorBoundary';
import {
  ImportColumnsTable,
  ImportFormatFields,
  ImportTypeValues,
  TIME_ZONES,
} from './ImportColumnMapping';
import { ImportLinkTable, LINK_FIELD_LABELS } from './ImportLinkFields';
import { ImportPreviewTable, leftOutSummary, previewSummary } from './ImportPreviewTable';
import { ImportTemplateBar, ImportTemplateList } from './ImportTemplates';
import {
  effectiveLinks,
  initialSetup,
  linkColumn,
  linkFields,
  loadFile,
  MAPPED,
  NEW_VENUE,
  templateNameFor,
  unnamedLinks,
  type ImportSetup,
  type LoadedFile,
} from './importSetup';
import {
  previewTradeImport,
  selectedDrafts,
  type TradeImportFormat,
  type TradeImportTarget,
} from './tradeImportPreview';
import './trade-import.css';

export type { TradeImportTarget } from './tradeImportPreview';

/** What the dialog hands over besides the drafts and the default target. */
export interface TradeImportExtras {
  links: ImportLinks;
  newVenueName?: string;
  kycClass?: 'kyc' | 'noKyc';
  /** Save the setup as a template for files with the same header row. */
  template?: Omit<ImportTemplateInput, 'links'>;
  /** Purchases entered to cover a sale that chosen imported buys replace. */
  replace?: string[];
}

const NO_ENTITIES: KnownEntities = {
  counterparties: [],
  paymentAccounts: [],
  wallets: [],
  venueAccounts: [],
};

type ImportTradesDialogProps = Parameters<typeof ImportTradesDialogBody>[0];

/** The zone this browser runs in, offered first where an export's zone must be chosen. */
const DEVICE_ZONE = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    return '';
  }
})();

/**
 * The import dialog inside an error boundary: an error while a file is read into the preview
 * shows its reason in the dialog instead of taking the app down.
 */
export function ImportTradesDialog(props: ImportTradesDialogProps) {
  return (
    <ImportErrorBoundary onClose={props.onClose}>
      <ImportTradesDialogBody {...props} />
    </ImportErrorBoundary>
  );
}

/**
 * Reads an exchange CSV export into trade drafts. A recognised venue is read by its importer;
 * any other file is mapped column by column, with its type values, number and date formats and
 * the names it holds linked to known counterparties, payment accounts and accounts. A saved
 * template for the same header row applies itself. The preview shows each row's status, and the
 * chosen drafts, target, links and template go to `onConfirm`. The dialog closes after
 * `onConfirm` resolves; a rejection keeps it open.
 */
function ImportTradesDialogBody({
  targets,
  existing = [],
  covering = [],
  known = NO_ENTITIES,
  templates = [],
  onRenameTemplate,
  onRemoveTemplate,
  onConfirm,
  onClose,
}: {
  /** Venue accounts and wallets the drafts can be added to. */
  targets: readonly TradeImportTarget[];
  /** Trades already in the ledger, for duplicate flags. */
  existing?: readonly TradeDraftIdentity[];
  /** Purchases entered to cover a sale, which an imported buy may repeat. */
  covering?: readonly EnteredCoveringPurchase[];
  /** Counterparties, payment accounts, wallets and venue accounts values can link to. */
  known?: KnownEntities;
  templates?: readonly TradeImportTemplate[];
  onRenameTemplate?: (id: string, name: string) => void;
  onRemoveTemplate?: (id: string) => void;
  onConfirm: (
    drafts: TradeDraft[],
    target: TradeImportTarget,
    extras: TradeImportExtras,
  ) => void | Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslation();
  // The file and account names are masked while privacy mode is on.
  const { privateText } = useTradesFormat();
  const [newVenueId] = useState(() => crypto.randomUUID());
  const fileInput = useRef<HTMLInputElement>(null);
  const companionInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<LoadedFile>();
  // The zone of local times an importer asks for, and its second file; both start empty.
  const [timeZone, setTimeZone] = useState('');
  const [companion, setCompanion] = useState<{ name: string; text: string }>();
  const [setup, setSetup] = useState<ImportSetup>();
  const [overrides, setOverrides] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [showLinks, setShowLinks] = useState(false);
  const [saveTemplate, setSaveTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [venueClass, setVenueClass] = useState<{ id: string; value: 'kyc' | 'noKyc' }>();
  const [replaceCovering, setReplaceCovering] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function readText(chosen: File): Promise<string | undefined> {
    setError('');
    if (chosen.size > MAX_TRADE_IMPORT_BYTES) {
      setError('The file exceeds 5 MB.');
      return;
    }
    let text = await chosen.text().catch(() => undefined);
    if (text?.includes('\uFFFD')) {
      // Older German exports use Windows-1252 for characters such as ä and ü in the headers.
      text = await chosen
        .arrayBuffer()
        .then((bytes) => new TextDecoder('windows-1252').decode(bytes))
        .catch(() => undefined);
    }
    if (text === undefined) setError('Could not read the file.');
    return text;
  }

  async function chooseFile(chosen: File) {
    const text = await readText(chosen);
    if (text === undefined) return;
    const loaded = loadFile(chosen.name, text);
    if (!loaded.detected) {
      const owner = TRADE_IMPORTERS.find((importer) => importer.companion?.detect(text));
      if (owner?.companion) {
        setError(
          t('This is {file} of {venue}. Choose its trade history first, then add this file.', {
            file: owner.companion.fileName,
            venue: owner.venueName ?? owner.label,
          }),
        );
        return;
      }
    }
    const next = initialSetup(loaded, templates, targets);
    setFile(loaded);
    setTimeZone('');
    setCompanion(undefined);
    setVenueClass(undefined);
    setSetup(next);
    setOverrides(new Map());
    setReplaceCovering(false);
    setShowLinks(!!next.template?.links && next.formatId !== MAPPED);
    setSaveTemplate(next.template ? true : next.formatId === MAPPED);
    setTemplateName(next.template?.name ?? templateNameFor(loaded.name));
  }

  async function chooseCompanion(chosen: File) {
    const text = await readText(chosen);
    if (text === undefined || !venueImporter?.companion) return;
    if (!venueImporter.companion.detect(text)) {
      setError(
        t('This file is not {file} of {venue}.', {
          file: venueImporter.companion.fileName,
          venue: venueImporter.venueName ?? venueImporter.label,
        }),
      );
      return;
    }
    setCompanion({ name: chosen.name, text });
    setOverrides(new Map());
  }

  const mapped = setup?.formatId === MAPPED;
  const venueImporter = setup && !mapped ? importerById(setup.formatId) : undefined;
  const zoneMissing = !!venueImporter?.asksTimeZone && !timeZone;
  const mapping = setup?.mapping;
  const format: TradeImportFormat | undefined =
    setup && (mapped ? { mapping: setup.mapping } : { id: setup.formatId });
  const mappingReady = !mapped || (!!mapping?.date && !!mapping.btc);
  const creatingVenue = setup?.targetId === NEW_VENUE;
  const name = setup?.newVenueName.trim() ?? '';
  const nameTaken =
    creatingVenue &&
    targets.some(
      (item) => item.kind === 'venue' && item.label.trim().toLowerCase() === name.toLowerCase(),
    );
  const target =
    creatingVenue && name && !nameTaken
      ? { id: newVenueId, kind: 'venue' as const, label: name }
      : targets.find((item) => item.id === setup?.targetId);
  // Only trades on the existing account or wallet a row goes to count as already imported.
  const base =
    target && !creatingVenue
      ? target.kind === 'venue'
        ? { accountId: target.id }
        : { walletId: target.id }
      : undefined;
  const preview =
    file && format && mappingReady && setup && !zoneMissing
      ? previewTradeImport(file.text, format, existing, {
          scopes: (parsed) => draftScopes(parsed, effectiveLinks(setup, parsed, known).links, base),
          covering,
          importOptions: {
            ...(venueImporter?.asksTimeZone && timeZone && { timeZone }),
            ...(venueImporter?.companion && companion && { companion: companion.text }),
          },
        })
      : undefined;
  const drafts = preview?.result.drafts ?? [];
  const included = (index: number) =>
    overrides.get(index) ?? (!preview?.duplicates[index] && !drafts[index]?.confirmSettlement);
  const chosen = preview ? selectedDrafts(preview, included) : [];
  // Entered covering purchases that a chosen imported buy may repeat.
  const replaceable = (preview?.rows ?? []).flatMap((row) =>
    row.covers && row.draftIndex !== undefined && included(row.draftIndex) ? [row.covers] : [],
  );
  const kycClass =
    target?.kind === 'venue'
      ? venueClass?.id === target.id
        ? venueClass.value
        : (target.kycClass ?? 'kyc')
      : undefined;
  const resolved = setup ? effectiveLinks(setup, drafts, known) : undefined;
  const typeValues = file && mapped && mapping?.kind ? distinctValues(file.text, mapping.kind) : [];
  const dateValues = file && mapped && mapping?.date ? distinctValues(file.text, mapping.date) : [];
  const editing = !!setup && (setup.editing || !setup.template);
  const missingName = !!resolved && unnamedLinks(resolved.links);

  function update(change: Partial<ImportSetup>) {
    setSetup((current) => current && { ...current, ...change });
    setOverrides(new Map());
  }
  function changeMapping(next: ColumnMapping) {
    update({ mapping: next });
  }
  function changeLink(field: keyof ImportLinks, key: string, link: unknown) {
    setSetup(
      (current) =>
        current && {
          ...current,
          links: { ...current.links, [field]: { ...current.links[field], [key]: link } },
        },
    );
  }
  function forgetTemplate() {
    if (!file || !setup?.template) return;
    onRemoveTemplate?.(setup.template.id);
    const next = initialSetup(file, templates, targets, true);
    setSetup(next);
    setOverrides(new Map());
    setSaveTemplate(next.formatId === MAPPED);
    setTemplateName(templateNameFor(file.name));
  }

  function confirm() {
    if (!target || !chosen.length || !setup || !file || !resolved) return;
    setBusy(true);
    setError('');
    const extras: TradeImportExtras = {
      links: resolved.links,
      ...(kycClass && { kycClass }),
      ...(creatingVenue && { newVenueName: name }),
      ...(replaceCovering && replaceable.length && { replace: replaceable }),
      ...(saveTemplate && {
        template: {
          id: setup.template?.id,
          name: templateName || templateNameFor(file.name),
          headers: file.headers,
          format: mapped ? { mapping: setup.mapping } : { importer: setup.formatId },
          targetId: target.id,
        },
      }),
    };
    // A promise chain rather than try/finally, which React Compiler cannot optimize yet.
    Promise.resolve()
      .then(() => onConfirm(chosen, target, extras))
      .then(onClose, (cause: unknown) =>
        setError(
          cause instanceof Error
            ? t('Import failed: {reason}', { reason: t(cause.message) })
            : t('Import failed.'),
        ),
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
          if (picked) await chooseFile(picked);
        }}
      />
      <button
        type="button"
        className={file ? undefined : 'primary'}
        data-autofocus
        onClick={() => fileInput.current?.click()}
      >
        {file ? t('Choose another file') : t('Choose CSV file')}
      </button>
    </>
  );

  const linkSections =
    setup && resolved
      ? linkFields(setup).map((field) => (
          <ImportLinkTable
            key={field}
            field={field}
            column={linkColumn(setup, field)}
            values={resolved.values[field]}
            links={(resolved.links[field] ?? {}) as Record<string, never>}
            known={known}
            onChange={(key, link) => changeLink(field, key, link)}
          />
        ))
      : null;

  return (
    <Modal title={t('Import CSV')} onClose={onClose} className="trade-import-dialog">
      <div className="stack">
        {!file && (
          <p className="muted small">
            {t('Exports from') + ' '}
            {TRADE_IMPORTERS.map((importer) => importer.label).join(', ')}
            {' ' +
              t(
                'are recognised. Any other CSV can be mapped column by column, and the mapping is kept for the next file with the same columns.',
              )}
          </p>
        )}
        {file && setup && (
          <div className="trade-import-source">
            <span className="trade-import-file mono" title={privateText(file.name)}>
              {privateText(file.name)}
            </span>
            <label>
              Format
              <select
                value={setup.formatId}
                onChange={(event) =>
                  update({ formatId: event.target.value, editing: event.target.value === MAPPED })
                }
              >
                {TRADE_IMPORTERS.map((importer) => (
                  <option key={importer.id} value={importer.id}>
                    {importer.label}
                    {importer.id === file.detected ? ' (' + t('detected') + ')' : ''}
                  </option>
                ))}
                <option value={MAPPED}>{t('Other CSV (map columns)')}</option>
              </select>
            </label>
            <label>
              {t('Add to')}
              <select
                value={setup.targetId}
                onChange={(event) => update({ targetId: event.target.value })}
              >
                {!setup.targetId && <option value="">{t('Choose an account')}</option>}
                {targets.map((item) => (
                  <option key={item.id} value={item.id}>
                    {privateText(item.label)}
                  </option>
                ))}
                <option value={NEW_VENUE}>{t('New venue account')}</option>
              </select>
            </label>
            {creatingVenue && (
              <label>
                {t('Account name')}
                <input
                  value={setup.newVenueName}
                  maxLength={100}
                  onChange={(event) => setSetup({ ...setup, newVenueName: event.target.value })}
                />
              </label>
            )}
            {target && kycClass && (
              <label>
                {t('Exchange account classification')}
                <select
                  value={kycClass}
                  onChange={(event) =>
                    setVenueClass({
                      id: target.id,
                      value: event.target.value === 'noKyc' ? 'noKyc' : 'kyc',
                    })
                  }
                >
                  <option value="kyc">KYC</option>
                  <option value="noKyc">noKYC</option>
                </select>
              </label>
            )}
            {nameTaken && (
              <p role="status">{t('Choose the existing account or enter another name.')}</p>
            )}
          </div>
        )}
        {file && venueImporter && (venueImporter.asksTimeZone || venueImporter.companion) && (
          <div className="trade-import-source">
            {venueImporter.asksTimeZone && (
              <label>
                {t('Time zone of the export')}
                <select value={timeZone} onChange={(event) => setTimeZone(event.target.value)}>
                  <option value="">{t('Choose a time zone')}</option>
                  {[DEVICE_ZONE, ...TIME_ZONES.filter((zone) => zone !== DEVICE_ZONE)]
                    .filter(Boolean)
                    .map((zone) => (
                      <option key={zone} value={zone}>
                        {zone === DEVICE_ZONE ? `${zone} (${t('this device')})` : zone}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {venueImporter.companion && (
              <span className="trade-import-companion">
                <input
                  ref={companionInput}
                  type="file"
                  accept=".csv,.txt,text/csv"
                  hidden
                  data-testid="trade-import-companion"
                  onChange={async (event) => {
                    const picked = event.target.files?.[0];
                    event.target.value = '';
                    if (picked) await chooseCompanion(picked);
                  }}
                />
                {companion && (
                  <span className="trade-import-file mono" title={privateText(companion.name)}>
                    {privateText(companion.name)}
                  </span>
                )}
                <button type="button" onClick={() => companionInput.current?.click()}>
                  {companion
                    ? t('Replace {file}', { file: venueImporter.companion.fileName })
                    : t('Add {file}', { file: venueImporter.companion.fileName })}
                </button>
                {companion && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setCompanion(undefined);
                      setOverrides(new Map());
                    }}
                  >
                    {t('Remove')}
                  </button>
                )}
              </span>
            )}
            {zoneMissing && (
              <p className="small" role="status">
                {t(
                  'The export writes local times without a time zone. Choose the zone of the computer it was made on.',
                )}
              </p>
            )}
            {venueImporter.companion && !companion && (
              <p className="small muted">
                {t(
                  "Add {file} from the same program to find each trade's transactions and to check payouts after a mediation.",
                  { file: venueImporter.companion.fileName },
                )}
              </p>
            )}
          </div>
        )}
        {setup?.template && (
          <ImportTemplateBar
            template={setup.template}
            editing={editing}
            onEdit={() => {
              update({ editing: true });
              setShowLinks(true);
            }}
            onForget={forgetTemplate}
          />
        )}
        {file && setup && !file.detected && mapped && !setup.template && (
          <p className="small">{t('Format not recognised. Map its columns to import it.')}</p>
        )}
        {file && setup && mapping && mapped && editing && (
          <section className="trade-import-step" aria-label={t('Columns')}>
            <h3>{t('Columns')}</h3>
            <div className="trade-import-mapping-grid">
              <ImportColumnsTable
                columns={file.columns}
                mapping={mapping}
                onChange={changeMapping}
              />
              <ImportFormatFields
                mapping={mapping}
                detectedDateOrder={detectDateOrder(dateValues.map((entry) => entry.value))}
                onChange={(change) => changeMapping({ ...mapping, ...change })}
              />
            </div>
          </section>
        )}
        {file && setup && mapped && editing && mappingReady && (
          <section className="trade-import-step" aria-label={t('Values')}>
            <h3>{t('Values')}</h3>
            <div className="trade-import-values-grid">
              {mapping?.kind && typeValues.length > 0 && (
                <ImportTypeValues
                  values={typeValues}
                  mapping={mapping}
                  onChange={(kindValues: Record<string, KindChoice>) =>
                    changeMapping({ ...mapping, kindValues })
                  }
                />
              )}
              {linkSections}
            </div>
          </section>
        )}
        {file && setup && !mapped && (
          <div className="trade-import-adjust">
            <button
              type="button"
              className="text-button"
              aria-expanded={showLinks}
              onClick={() => setShowLinks(!showLinks)}
            >
              {t(LINK_FIELD_LABELS.counterparty)}
              {' ' + t('and payment account')}
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => update({ formatId: MAPPED, editing: true })}
            >
              {t('Map columns instead')}
            </button>
          </div>
        )}
        {file && setup && !mapped && showLinks && (
          <div className="trade-import-values-grid">{linkSections}</div>
        )}
        {file && mapped && !mappingReady && (
          <p className="small warning">
            {t('Map a column to Date and time and one to BTC amount.')}
          </p>
        )}
        {preview && (
          <>
            <p className="small trade-import-summary" aria-live="polite">
              {previewSummary(preview, chosen.length, t)}
            </p>
            {leftOutSummary(preview, t) && (
              <p className="small muted">{leftOutSummary(preview, t)}</p>
            )}
            {replaceable.length > 0 && (
              <label className="small">
                <input
                  type="checkbox"
                  checked={replaceCovering}
                  onChange={(event) => setReplaceCovering(event.target.checked)}
                />{' '}
                {t(
                  replaceable.length === 1
                    ? 'Replace the purchase entered for a sale with the imported buy of the same amount'
                    : 'Replace the {count} purchases entered for a sale with the imported buys of the same amount',
                  { count: replaceable.length },
                )}
              </label>
            )}
            {preview.rows.length > 0 && (
              <ImportPreviewTable
                preview={preview}
                included={included}
                onToggle={(index, value) =>
                  setOverrides((current) => new Map(current).set(index, value))
                }
              />
            )}
          </>
        )}
        {missingName && (
          <p className="small warning">
            {t('Name each new counterparty, payment account or account.')}
          </p>
        )}
        {error && (
          <p role="alert" className="error-text">
            {t(error)}
          </p>
        )}
        <div className="button-row trade-import-footer">
          {file && setup && (
            <span className="trade-import-save">
              <label>
                <input
                  type="checkbox"
                  checked={saveTemplate}
                  onChange={(event) => setSaveTemplate(event.target.checked)}
                />
                {setup.template ? t('Update template') : t('Save as template')}
              </label>
              {saveTemplate && (
                <input
                  aria-label={t('Template name')}
                  maxLength={100}
                  value={templateName}
                  onChange={(event) => setTemplateName(event.target.value)}
                />
              )}
            </span>
          )}
          {fileControl}
          <button type="button" onClick={onClose}>
            {t('Cancel')}
          </button>
          {file && (
            <button
              type="button"
              className="primary"
              disabled={busy || !target || !chosen.length || missingName}
              onClick={confirm}
            >
              {t('Import') + ' '}
              {chosen.length}
            </button>
          )}
        </div>
        {templates.length > 0 && onRenameTemplate && onRemoveTemplate && (
          <ImportTemplateList
            templates={templates}
            onRename={onRenameTemplate}
            onRemove={(id) => {
              onRemoveTemplate(id);
              if (setup?.template?.id === id) update({ template: undefined, editing: true });
            }}
          />
        )}
      </div>
    </Modal>
  );
}
