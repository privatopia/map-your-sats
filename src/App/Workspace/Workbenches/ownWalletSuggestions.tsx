import { decideOwnWallet } from '../../../Core/Workspace/Annotations/ownWallets';
import type { PossibleOwnWallet } from '../../../Core/Workspace/Provenance/possibleOwnWallets';
import type { Workspace } from '../../../Core/Workspace/workspace';

// Possible own wallet wording and the confirm edit, shared by Provenance's lists and Flow.

export interface OwnWalletConfirming {
  onChange: (update: (workspace: Workspace) => Workspace, group?: string) => void;
  onNotice: (message: string) => void;
  /** Confirms a deep search suggestion and loads its path transactions in one Undo step. */
  confirmWithPath?: (cluster: PossibleOwnWallet, name?: string) => boolean;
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

/** Confirm a suggested cluster as the user's own unknown wallet in one edit. A suggestion found
 * by the deep search also loads the transactions on its paths, in the same edit. */
export function confirmOwnWallet(
  editing: OwnWalletConfirming,
  cluster: PossibleOwnWallet,
  name?: string,
) {
  if (cluster.foundByDeepSearch) {
    if (!editing.confirmWithPath?.(cluster, name)) {
      editing.onNotice('This suggestion could not be confirmed. Nothing was changed.');
      return;
    }
  } else
    editing.onChange((current) =>
      decideOwnWallet(current, { addresses: cluster.addresses, status: 'confirmed', name }),
    );
  const count = cluster.addresses.length;
  editing.onNotice(
    `${count === 1 ? '1 address now counts' : `${count} addresses now count`} as your unknown wallet; transfers through it are internal.`,
  );
}
