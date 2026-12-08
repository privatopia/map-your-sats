import { CopyButton } from '../../../Controls/CopyButton';
import { ResponsiveIdentifier } from '../../../Controls/Display/ResponsiveIdentifier';
import { usePrivate } from '../../../privacyMode';

export function WalletReference({
  value,
  kind,
  preferFull = false,
}: {
  value: string;
  kind: 'address' | 'outpoint' | 'transaction ID';
  preferFull?: boolean;
}) {
  const reveal = usePrivate();
  return (
    <span className="wallet-reference">
      <code title={reveal(value)}>
        <ResponsiveIdentifier value={value} preferFull={preferFull} />
      </code>
      <CopyButton value={value} label={`Copy ${kind}`} />
    </span>
  );
}
