import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, WalletCards } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import { decideOwnWallet } from '../../../../../Core/Workspace/Annotations/ownWallets';
import type { PossibleOwnWallet } from '../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { ConfidenceBadge, confirmOwnWallet } from '../../ownWalletSuggestions';
import { useTranslation } from '../../../../i18n';
import { usePrivate } from '../../../../privacyMode';

interface Editing {
  onChange: (update: (workspace: Workspace) => Workspace, group?: string) => void;
  onNotice: (message: string) => void;
  /** Edits are allowed: the workspace is shown, unlocked and not touring. */
  active: boolean;
  busy: boolean;
}

/**
 * A suggested own wallet at one end of the open transaction, decided in Flow with the same
 * edits as the Possible own wallets list: confirming makes its addresses an unknown wallet of
 * the user's, rejecting shows the end as a plain unknown again. Each is one Undo step.
 */
export function FlowOwnWalletSuggestion({
  cluster,
  editing,
  focusKey,
}: {
  cluster: PossibleOwnWallet;
  editing: Editing;
  /** A new value moves focus to the section, after its chip or Next unknown opened it. */
  focusKey?: number;
}) {
  const t = useTranslation();
  const mask = usePrivate();
  const [name, setName] = useState('');
  const [why, setWhy] = useState(false);
  const whyId = useId();
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusKey !== undefined) headingRef.current?.focus({ preventScroll: false });
  }, [focusKey]);
  const disabled = !editing.active || editing.busy;
  const supporting = cluster.factors.filter((factor) => factor.logOdds >= 0);
  const against = cluster.factors.filter((factor) => factor.logOdds < 0);
  return (
    <section
      className="flow-own-wallet compact-controls"
      aria-labelledby={headingId}
      data-testid="own-wallet-suggestion"
    >
      <h3 className="flow-own-wallet-heading" id={headingId} ref={headingRef} tabIndex={-1}>
        <WalletCards size={15} aria-hidden="true" />
        {t('Possibly your wallet')}
        <ConfidenceBadge score={cluster.score} />
      </h3>
      <p className="small muted">
        {t(
          cluster.addresses.length === 1
            ? 'Coins moved between your wallets through this address: {addresses}'
            : 'Coins moved between your wallets through these addresses: {addresses}',
          { addresses: cluster.addresses.map((address) => mask(short(address))).join(', ') },
        )}
      </p>
      <button
        type="button"
        className="text-button flow-own-wallet-why"
        aria-expanded={why}
        aria-controls={why ? whyId : undefined}
        onClick={() => setWhy(!why)}
      >
        {t('Why?')}
        <ChevronDown size={13} aria-hidden="true" className={why ? 'is-open' : ''} />
      </button>
      {why && (
        <div className="flow-own-wallet-factors" id={whyId}>
          {supporting.length > 0 && (
            <ul aria-label={t('Points to you')}>
              {supporting.map((factor) => (
                <li key={factor.id}>{factor.label}</li>
              ))}
            </ul>
          )}
          {against.length > 0 && (
            <ul aria-label={t('Points against')} className="negative">
              {against.map((factor) => (
                <li key={factor.id}>{factor.label}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flow-own-wallet-actions">
        <input
          aria-label={t('Name for this wallet')}
          placeholder={t('Name (optional)')}
          value={name}
          maxLength={100}
          disabled={disabled}
          onChange={(event) => setName(event.target.value)}
        />
        <button
          type="button"
          className="primary"
          disabled={disabled}
          onClick={() => confirmOwnWallet(editing, cluster, name.trim() || undefined)}
        >
          {t('This is mine')}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            editing.onChange((current) =>
              decideOwnWallet(current, { addresses: cluster.addresses, status: 'rejected' }),
            )
          }
        >
          {t('Reject')}
        </button>
      </div>
    </section>
  );
}
