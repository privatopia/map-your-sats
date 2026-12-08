import { formatBitcoinAmount, formatSats } from '../../../Core/Formatting';
import { usePrivacyMode } from '../../privacyMode';
import { PrivateMask } from './Private';

/** Shared amount text and exact satoshi tooltip, without adding an interactive control. */
export function Amount({
  value,
  as: Element = 'span',
  className,
  unknown = 'Unknown value',
  signed = false,
}: {
  value?: number | bigint;
  as?: 'span' | 'small' | 'strong' | 'dd';
  className?: string;
  unknown?: string;
  signed?: boolean;
}) {
  const hidden = usePrivacyMode();
  const amount = formatBitcoinAmount(value);
  const known = amount !== 'Unknown value';
  if (hidden && known)
    return (
      <Element className={['bitcoin-amount', className].filter(Boolean).join(' ')}>
        <PrivateMask />
      </Element>
    );
  return (
    <Element
      className={['bitcoin-amount', className].filter(Boolean).join(' ')}
      title={known ? formatSats(value) : undefined}
    >
      {known ? `${signed && value !== undefined && value > 0 ? '+' : ''}${amount}` : unknown}
    </Element>
  );
}
