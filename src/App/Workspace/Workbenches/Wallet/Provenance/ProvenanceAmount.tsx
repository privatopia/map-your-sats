import { Amount } from '../../../../Controls/Display/Amount';
import { useTranslation } from '../../../../i18n';

/**
 * An amount that may be hidden: a confidential Liquid output the wallet cannot unblind has no
 * known value, so it reads "Amount hidden" rather than a zero.
 */
export function ProvenanceAmount({
  value,
  as,
}: {
  /** Satoshis, or undefined when a confidential output hides part of the amount. */
  value: number | undefined;
  as?: 'strong' | 'small';
}) {
  const t = useTranslation();
  return <Amount value={value} as={as} unknown={t('Amount hidden')} />;
}
