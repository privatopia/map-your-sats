import { transactionProvenanceStatus } from '../../../../Core/Workspace/Provenance/provenance';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { ProvenanceStatusBadge } from '../../../Controls/Display/ProvenanceStatusBadge';
import {
  PROVENANCE_GROUP_DESCRIPTIONS,
  provenanceStatusGroup,
} from '../../../Controls/Display/provenanceStatus';
import { useWorkspaceProvenance } from '../../useWorkspaceProvenance';

/** KYC or noKYC class of the coins a wallet transaction received or spent. */
export function TransactionProvenanceBadge({
  workspace,
  txid,
  direction,
}: {
  workspace: Workspace;
  txid: string;
  direction: 'received' | 'sent' | 'transfer' | 'unknown';
}) {
  const applies = direction === 'received' || direction === 'sent';
  const result = useWorkspaceProvenance(workspace, applies);
  if (!result || !applies) return null;
  const status = transactionProvenanceStatus(result, txid, direction);
  if (!status) return null;
  return (
    <ProvenanceStatusBadge
      status={status}
      title={`${direction === 'sent' ? 'Coins spent' : 'Coins received'}: ${PROVENANCE_GROUP_DESCRIPTIONS[provenanceStatusGroup(status)]}`}
    />
  );
}
