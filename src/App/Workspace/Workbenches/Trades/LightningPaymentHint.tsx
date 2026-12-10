import { useMemo } from 'react';
import { lightningPaymentHints } from '../../../../Core/Workspace/Lightning/ledger';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { Amount } from '../../../Controls/Display/Amount';
import { useTranslation } from '../../../i18n';

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

/**
 * Lightning payments to others from imported histories, beside Buys & sells. Only recorded
 * buys and sells enter the tax calculation, so these payments are not counted as sales; the
 * hint says so and leads to the accounts, where the user can see them.
 */
export function LightningPaymentHint({
  workspace,
  active,
  onOpenBlackBoxes,
}: {
  workspace: Pick<Workspace, 'lightning'>;
  active: boolean;
  onOpenBlackBoxes?: () => void;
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
        'Only recorded sales count in the tax calculation. Add a sale for any payment that was one.',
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
