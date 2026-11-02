import { short } from '../../../../../Core/Formatting';
import { decideOwnWallet } from '../../../../../Core/Workspace/Annotations/ownWallets';
import type {
  PossibleOwnWallet,
  PossibleOwnWalletResult,
} from '../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import type { Workspace } from '../../../../../Core/Workspace/workspace';

interface Confirming {
  onChange: (update: (workspace: Workspace) => Workspace, group?: string) => void;
  onNotice: (message: string) => void;
}

export const ownWalletScore = (score: number) => `${Math.round(score * 100)}%`;

export type OwnWalletConfidence = 'Very likely' | 'Possible' | 'Unlikely';

/** Plain confidence for a suggestion's score; the percentage stays available on hover. */
export function ownWalletConfidence(score: number): OwnWalletConfidence {
  if (score >= 0.85) return 'Very likely';
  if (score >= 0.4) return 'Possible';
  return 'Unlikely';
}

export function ConfidenceBadge({ score }: { score: number }) {
  const confidence = ownWalletConfidence(score);
  return (
    <span
      className={`provenance-badge provenance-confidence is-${confidence === 'Very likely' ? 'high' : confidence === 'Possible' ? 'medium' : 'low'}`}
      title={`Score ${ownWalletScore(score)}`}
    >
      {confidence}
    </span>
  );
}

/** Confirm a suggested cluster as the user's own unknown wallet in one edit. */
export function confirmOwnWallet(editing: Confirming, cluster: PossibleOwnWallet, name?: string) {
  editing.onChange((current) =>
    decideOwnWallet(current, { addresses: cluster.addresses, status: 'confirmed', name }),
  );
  const count = cluster.addresses.length;
  editing.onNotice(
    `${count === 1 ? '1 address now counts' : `${count} addresses now count`} as your unknown wallet; transfers through it are internal.`,
  );
}

/** One-click confirmation on a worklist row a suggestion explains. */
export function OwnWalletHint({
  editing,
  txid,
}: {
  editing: Confirming & {
    possible?: PossibleOwnWalletResult;
    active: boolean;
    busy: boolean;
  };
  txid: string;
}) {
  const cluster = editing.possible?.byTransaction.get(txid);
  if (!cluster) return null;
  return (
    <div className="provenance-row-fields provenance-hint">
      <span>Transfer through an unknown wallet of yours?</span>
      <ConfidenceBadge score={cluster.score} />
      <button
        disabled={!editing.active || editing.busy}
        aria-label={`This is mine: ${cluster.addresses.map((address) => short(address)).join(', ')}`}
        onClick={() => confirmOwnWallet(editing, cluster)}
      >
        This is mine
      </button>
    </div>
  );
}
