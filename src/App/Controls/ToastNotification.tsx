import { X } from 'lucide-react';
import { ADDRESS_DISPLAY_NOTICE } from '../Workspace/workspaceNotices';
import type { WorkspaceController } from '../Workspace/useWorkspace';
import type { useAppState } from '../useAppState';
import { useTranslation } from '../i18n';
import { usePrivateText } from './Display/usePrivateText';

interface ToastNotificationProps {
  app: ReturnType<typeof useAppState>;
  workspace: WorkspaceController;
}

export function ToastNotification({ app, workspace }: ToastNotificationProps) {
  const t = useTranslation();
  const { activeWorkspace, workspaces } = app;
  // Undo and redo states keep names that a notice may still mention after the step changes, and
  // names seen while this notice is shown stay masked after a later edit clears Redo.
  const reveal = usePrivateText(activeWorkspace, workspaces.active, app.notice);
  const toastText = app.error || workspaces.storageError || app.notice?.visibleMessage;
  const toastAccessibleText = app.error || workspaces.storageError || app.notice?.message;
  const toastIsError = !!app.error || !!workspaces.storageError || app.notice?.kind === 'error';
  const toastMessageIsTruncated = !!app.notice && app.notice.message !== app.notice.visibleMessage;
  if (!toastText) return null;
  return (
    <div
      className={`toast ${toastIsError ? 'error' : ''}`}
      role={toastIsError ? 'alert' : 'status'}
    >
      <span
        className="feedback-message"
        title={
          toastMessageIsTruncated && toastAccessibleText ? reveal(toastAccessibleText) : undefined
        }
        aria-label={
          toastMessageIsTruncated && toastAccessibleText ? reveal(toastAccessibleText) : undefined
        }
        tabIndex={toastMessageIsTruncated ? 0 : undefined}
      >
        {reveal(toastText)}
      </span>
      {!app.error &&
        !workspaces.storageError &&
        app.notice?.message === ADDRESS_DISPLAY_NOTICE &&
        activeWorkspace &&
        !activeWorkspace.view.showAddresses && (
          <button
            onClick={() => {
              workspace.edit((current) => ({
                ...current,
                view: { ...current.view, showAddresses: true },
              }));
              app.setNotice('');
            }}
          >
            {t('Enable address display')}
          </button>
        )}
      {!workspaces.storageError && (
        <button
          className="icon-button"
          aria-label={t('Dismiss message')}
          onClick={() => {
            app.setError('');
            app.setNotice('');
          }}
        >
          <X size={15} />
        </button>
      )}
    </div>
  );
}
