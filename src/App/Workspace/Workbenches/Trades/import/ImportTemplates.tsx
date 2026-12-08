import { useTranslation } from '../../../../i18n';
import { useTradesFormat } from '../useTradesFormat';
import { useState } from 'react';
import { Bookmark, Pencil, Trash2 } from 'lucide-react';
import type { TradeImportTemplate } from '../../../../../Core/Workspace/Trades/import/templateRecords';

/** The template applied to the file, with edit and forget actions. */
export function ImportTemplateBar({
  template,
  editing,
  onEdit,
  onForget,
}: {
  template: TradeImportTemplate;
  editing: boolean;
  onEdit: () => void;
  onForget: () => void;
}) {
  const t = useTranslation();
  const { privateText } = useTradesFormat();
  return (
    <div className="trade-import-template" role="status">
      <Bookmark size={14} aria-hidden="true" />
      <span>
        {t('Using template') + ' '}
        <strong>{privateText(template.name)}</strong>
      </span>
      {!editing && (
        <button type="button" className="text-button" onClick={onEdit}>
          {t('Edit mapping')}
        </button>
      )}
      <button type="button" className="text-button" onClick={onForget}>
        {t('Forget template')}
      </button>
    </div>
  );
}

/** Saved templates with rename and delete; each change is an undoable workspace edit. */
export function ImportTemplateList({
  templates,
  onRename,
  onRemove,
}: {
  templates: readonly TradeImportTemplate[];
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
}) {
  const t = useTranslation();
  const { privateText } = useTradesFormat();
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  return (
    <details className="trade-import-templates">
      <summary>
        {t('Saved templates (')}
        {templates.length})
      </summary>
      <ul>
        {templates.map((template) => (
          <li key={template.id}>
            {renaming?.id === template.id ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (renaming.name.trim()) onRename(template.id, renaming.name);
                  setRenaming(undefined);
                }}
              >
                <input
                  aria-label={t('Template name')}
                  maxLength={100}
                  value={renaming.name}
                  autoFocus
                  onChange={(event) => setRenaming({ id: template.id, name: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.stopPropagation();
                      setRenaming(undefined);
                    }
                  }}
                />
                <button type="submit">{t('Save')}</button>
              </form>
            ) : (
              <>
                <span className="trade-import-template-name">{privateText(template.name)}</span>
                <small className="muted">
                  {template.headers.length}
                  {' ' + t('columns ·') + ' '}
                  {template.updatedAt.slice(0, 10)}
                </small>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Rename template ${privateText(template.name)}`}
                  onClick={() => setRenaming({ id: template.id, name: template.name })}
                >
                  <Pencil size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Delete template ${privateText(template.name)}`}
                  onClick={() => onRemove(template.id)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
