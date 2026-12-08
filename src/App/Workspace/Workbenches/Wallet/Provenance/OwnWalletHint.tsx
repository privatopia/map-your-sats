import { short } from '../../../../../Core/Formatting';
import type { PossibleOwnWalletResult } from '../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import {
  ConfidenceBadge,
  confirmOwnWallet,
  type OwnWalletConfirming,
} from '../../ownWalletSuggestions';
import { usePrivate } from '../../../../privacyMode';

/** One-click confirmation on a worklist row a suggestion explains. */
export function OwnWalletHint({
  editing,
  txid,
}: {
  editing: OwnWalletConfirming & {
    possible?: PossibleOwnWalletResult;
    active: boolean;
    busy: boolean;
  };
  txid: string;
}) {
  const reveal = usePrivate();
  const cluster = editing.possible?.byTransaction.get(txid);
  if (!cluster) return null;
  return (
    <div className="provenance-row-fields provenance-hint">
      <span>Transfer through an unknown wallet of yours?</span>
      <ConfidenceBadge score={cluster.score} />
      <button
        disabled={!editing.active || editing.busy}
        aria-label={`This is mine: ${cluster.addresses.map((address) => reveal(short(address))).join(', ')}`}
        onClick={() => confirmOwnWallet(editing, cluster)}
      >
        This is mine
      </button>
    </div>
  );
}
