import { LockKeyhole } from 'lucide-react';
import { useLocale, useTranslation } from '../i18n';
import { usePrivate } from '../privacyMode';
import { usePrivateText } from '../Controls/Display/usePrivateText';

/** Idle status bar summary: listed entities and loaded transactions. */
export function WorkspaceCounts({
  entities,
  transactions,
}: {
  entities: number;
  transactions: number;
}) {
  const t = useTranslation();
  const locale = useLocale();
  return (
    <>
      <span className="status-dot" />
      <span data-testid="entity-count">
        {t(entities === 1 ? '{count} entity' : '{count} entities', {
          count: entities.toLocaleString(locale),
        })}
      </span>
      <span className="status-separator">/</span>
      {t(transactions === 1 ? '{count} transaction' : '{count} transactions', {
        count: transactions.toLocaleString(locale),
      })}
    </>
  );
}

export function WorkspaceSaveStatus({
  failed,
  saving,
  saved,
}: {
  failed: boolean;
  saving: boolean;
  saved: boolean;
}) {
  const t = useTranslation();
  return (
    <span className="save-status">
      <LockKeyhole size={12} />
      {failed
        ? t('Save failed')
        : saving
          ? t('Encrypting…')
          : saved
            ? t('Encrypted · saved')
            : t('Unsaved changes')}
    </span>
  );
}

/**
 * Operations and wallet refreshes report English messages with substituted values.
 * Match their templates here so the status bar follows the interface language.
 */
const ACTIVITY_TEMPLATES: [RegExp, string][] = [
  [
    /^Loading UTXO timestamps (?<done>\d+)\/(?<total>\d+)$/,
    'Loading UTXO timestamps {done}/{total}',
  ],
  [
    /^(?<name>.+): checked (?<addresses>\d+) addresses · (?<transactions>\d+) transactions$/,
    '{name}: checked {addresses} addresses · {transactions} transactions',
  ],
  [
    /^(?<name>.+): loading transactions (?<done>\d+)\/(?<total>\d+)$/,
    '{name}: loading transactions {done}/{total}',
  ],
  [/^Refreshing (?<name>.+)$/, 'Refreshing {name}'],
];

/** One active operation or wallet refresh message, translated when shown. */
export function WorkspaceActivity({ message }: { message: string }) {
  const t = useTranslation();
  const locale = useLocale();
  const reveal = usePrivate();
  const revealText = usePrivateText();
  for (const [pattern, template] of ACTIVITY_TEMPLATES) {
    const values = pattern.exec(message)?.groups;
    if (values)
      return t(
        template,
        Object.fromEntries(
          Object.entries(values).map(([key, value]) => [
            key,
            key === 'name' ? reveal(value) : Number(value).toLocaleString(locale),
          ]),
        ),
      );
  }
  return revealText(t(message));
}
