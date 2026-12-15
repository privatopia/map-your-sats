import { useMemo } from 'react';
import { lightningPaymentHints } from '../../../../Core/Workspace/Lightning/ledger';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { Amount } from '../../../Controls/Display/Amount';
import { useTranslation } from '../../../i18n';

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

/**
 * Lightning payments to others from imported histories, beside Buys & sells. Only sales
 * imported from a CSV file enter the tax calculation (a sale added by hand stays in the
 * overview), so these payments are not counted as sales. The hint says so and leads to the
 * CSV import, which does count, and to the accounts, where the user can see the payments.
 */
export function LightningPaymentHint({
  workspace,
  active,
  onOpenBlackBoxes,
  onImportCsv,
}: {
  workspace: Pick<Workspace, 'lightning'>;
  active: boolean;
  onOpenBlackBoxes?: () => void;
  onImportCsv?: () => void;
}) {
  const t = useTranslation();
  const hints = useMemo(() => lightningPaymentHints(workspace), [workspace]);
  if (!hints.length) return null;
  const payments = hints.reduce((sum, hint) => sum + hint.payments, 0);
  const spent = hints.reduce((sum, hint) => sum + hint.spentSats, 0);
  const from = Math.min(...hints.map((hint) => hint.from));
  const until = Math.max(...hints.map((hint) => hint.until));
  return (
    <p className="trades-notice small" role="note">
      {t(
        payments === 1
          ? '1 Lightning payment to others, {from} to {until}:'
          : '{count} Lightning payments to others, {from} to {until}:',
        { count: payments.toLocaleString(), from: dayOf(from), until: dayOf(until) },
      )}{' '}
      <Amount value={spent} />.{' '}
      {t(
        'They are not counted in the tax calculation: only sales imported from a CSV file count there, and a sale added by hand shows in the overview only. Import any payment that was a sale from a CSV file.',
      )}
      {onImportCsv && (
        <>
          {' '}
          <button type="button" className="text-button" disabled={!active} onClick={onImportCsv}>
            {t('Import sales from CSV')}
          </button>
        </>
      )}
      {onOpenBlackBoxes && (
        <>
          {' '}
          <button
            type="button"
            className="text-button"
            disabled={!active}
            onClick={onOpenBlackBoxes}
          >
            {t('Open in Black boxes')}
          </button>
        </>
      )}
    </p>
  );
}
