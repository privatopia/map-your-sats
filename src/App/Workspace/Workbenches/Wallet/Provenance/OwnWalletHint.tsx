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
      <span>
        Possibly a transfer via an unknown own wallet (score {ownWalletScore(cluster.score)})
      </span>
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
