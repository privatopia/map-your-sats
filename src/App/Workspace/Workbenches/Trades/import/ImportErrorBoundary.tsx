import { Component, type ReactNode } from 'react';
import { useTranslation } from '../../../../i18n';
import { Modal } from '../../../../Dialogs/Modal';
import { importReason } from './importReasons';

/**
 * Keeps an error thrown while a file is read into the preview inside the import dialog: the
 * dialog shows the reason and can start over, and the rest of the app keeps running.
 */
export class ImportErrorBoundary extends Component<
  { children: ReactNode; onClose: () => void },
  { error?: unknown }
> {
  state: { error?: unknown } = {};

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  render() {
    if (this.state.error === undefined) return this.props.children;
    return (
      <ImportFailed
        error={this.state.error}
        onRestart={() => this.setState({ error: undefined })}
        onClose={this.props.onClose}
      />
    );
  }
}

function ImportFailed({
  error,
  onRestart,
  onClose,
}: {
  error: unknown;
  onRestart: () => void;
  onClose: () => void;
}) {
  const t = useTranslation();
  const reason = error instanceof Error && error.message ? importReason(error.message) : '';
  return (
    <Modal title={t('Import CSV')} onClose={onClose} className="trade-import-dialog">
      <div className="stack">
        <p role="alert" className="error-text">
          {t('Could not read the file.')}
          {reason && ' ' + reason}
        </p>
        <div className="button-row trade-import-footer">
          <button type="button" className="primary" onClick={onRestart}>
            {t('Start over')}
          </button>
          <button type="button" onClick={onClose}>
            {t('Cancel')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
