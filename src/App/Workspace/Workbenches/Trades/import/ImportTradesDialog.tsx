import { useRef, useState } from 'react';
import type { TradeDraft } from '../../../../../Core/Workspace/Trades/tradeDraft';
import { MAX_TRADE_IMPORT_BYTES } from '../../../../../Core/Workspace/Trades/import/csv';
import { detectDateOrder } from '../../../../../Core/Workspace/Trades/import/dates';
import type {
  ImportLinks,
  KnownEntities,
} from '../../../../../Core/Workspace/Trades/import/entityLinks';
import {
  distinctValues,
  type ColumnMapping,
  type KindChoice,
} from '../../../../../Core/Workspace/Trades/import/mapped';
import {
  TRADE_IMPORTERS,
  type TradeDraftIdentity,
} from '../../../../../Core/Workspace/Trades/import/registry';
import type { TradeImportTemplate } from '../../../../../Core/Workspace/Trades/import/templateRecords';
import type { ImportTemplateInput } from '../../../../../Core/Workspace/Trades/import/templates';
import { Modal } from '../../../../Dialogs/Modal';
import { ImportColumnsTable, ImportFormatFields, ImportTypeValues } from './ImportColumnMapping';
import { ImportLinkTable, LINK_FIELD_LABELS } from './ImportLinkFields';
import { ImportPreviewTable, previewSummary } from './ImportPreviewTable';
import { ImportTemplateBar, ImportTemplateList } from './ImportTemplates';
import {
  effectiveLinks,
  initialSetup,
  linkColumn,
  linkFields,
  loadFile,
  MAPPED,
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
  /** Save the setup as a template for files with the same header row. */
  template?: Omit<ImportTemplateInput, 'links'>;
}

const NO_ENTITIES: KnownEntities = {
  counterparties: [],
  paymentAccounts: [],
  wallets: [],
  venueAccounts: [],
};

/**
 * Reads an exchange CSV export into trade drafts. A recognised venue is read by its importer;
 * any other file is mapped column by column, with its type values, number and date formats and
 * the names it holds linked to known counterparties, payment accounts and accounts. A saved
 * template for the same header row applies itself. The preview shows each row's status, and the
 * chosen drafts, target, links and template go to `onConfirm`. The dialog closes after
 * `onConfirm` resolves; a rejection keeps it open.
 */
export function ImportTradesDialog({
  targets,
  existing = [],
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
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<LoadedFile>();
  const [setup, setSetup] = useState<ImportSetup>();
  const [overrides, setOverrides] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [showLinks, setShowLinks] = useState(false);
  const [saveTemplate, setSaveTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function chooseFile(chosen: File) {
    setError('');
    if (chosen.size > MAX_TRADE_IMPORT_BYTES) {
      setError('The file exceeds 5 MB.');
      return;
    }
    const text = await chosen.text().catch(() => undefined);
    if (text === undefined) {
      setError('Could not read the file.');
      return;
    }
    const loaded = loadFile(chosen.name, text);
    const next = initialSetup(loaded, templates, targets);
    setFile(loaded);
    setSetup(next);
    setOverrides(new Map());
    setShowLinks(!!next.template?.links && next.formatId !== MAPPED);
    setSaveTemplate(next.template ? true : next.formatId === MAPPED);
    setTemplateName(next.template?.name ?? templateNameFor(loaded.name));
  }

  const mapped = setup?.formatId === MAPPED;
  const mapping = setup?.mapping;
  const format: TradeImportFormat | undefined =
    setup && (mapped ? { mapping: setup.mapping } : { id: setup.formatId });
  const mappingReady = !mapped || (!!mapping?.date && !!mapping.btc);
  const preview =
    file && format && mappingReady ? previewTradeImport(file.text, format, existing) : undefined;
  const drafts = preview?.result.drafts ?? [];
  const included = (index: number) => overrides.get(index) ?? !preview?.duplicates[index];
  const chosen = preview ? selectedDrafts(preview, included) : [];
  const target = targets.find((item) => item.id === setup?.targetId);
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
          if (picked) await chooseFile(picked);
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
    <Modal title="Import CSV" onClose={onClose} className="trade-import-dialog">
      <div className="stack">
        {!file && (
          <p className="muted small">
            Exports from {TRADE_IMPORTERS.map((importer) => importer.label).join(', ')} are
            recognised. Any other CSV can be mapped column by column, and the mapping is kept for
            the next file with the same columns.
          </p>
        )}
        {file && setup && (
          <div className="trade-import-source">
            <span className="trade-import-file mono" title={file.name}>
              {file.name}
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
                    {importer.id === file.detected ? ' (detected)' : ''}
                  </option>
                ))}
                <option value={MAPPED}>Other CSV (map columns)</option>
              </select>
            </label>
            <label>
              Add to
              <select
                value={setup.targetId}
                disabled={!targets.length}
                onChange={(event) => update({ targetId: event.target.value })}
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
          <p className="small">Format not recognised. Map its columns to import it.</p>
        )}
        {file && setup && mapping && mapped && editing && (
          <section className="trade-import-step" aria-label="Columns">
            <h3>Columns</h3>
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
          <section className="trade-import-step" aria-label="Values">
            <h3>Values</h3>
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
              {LINK_FIELD_LABELS.counterparty} and payment account
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => update({ formatId: MAPPED, editing: true })}
            >
              Map columns instead
            </button>
          </div>
        )}
        {file && setup && !mapped && showLinks && (
          <div className="trade-import-values-grid">{linkSections}</div>
        )}
        {file && mapped && !mappingReady && (
          <p className="small warning">Map a column to Date and time and one to BTC amount.</p>
        )}
        {preview && (
          <>
            <p className="small trade-import-summary" aria-live="polite">
              {previewSummary(preview, chosen.length)}
            </p>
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
          <p className="small warning">Name each new counterparty, payment account or account.</p>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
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
                {setup.template ? 'Update template' : 'Save as template'}
              </label>
              {saveTemplate && (
                <input
                  aria-label="Template name"
                  maxLength={100}
                  value={templateName}
                  onChange={(event) => setTemplateName(event.target.value)}
                />
              )}
            </span>
          )}
          {fileControl}
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          {file && (
            <button
              type="button"
              className="primary"
              disabled={busy || !target || !chosen.length || missingName}
              onClick={confirm}
            >
              Import {chosen.length}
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
