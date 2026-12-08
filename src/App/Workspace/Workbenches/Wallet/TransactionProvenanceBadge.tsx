import { transactionProvenanceStatus } from '../../../../Core/Workspace/Provenance/provenance';
import { provenanceAttention } from '../../../../Core/Workspace/Provenance/attention';
import { AttentionMark } from '../../../Controls/Display/AttentionMark';
import { usePrivateText } from '../../../Controls/Display/usePrivateText';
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

/** The "?" and "!" of a wallet transaction, as Flow marks its node. */
export function TransactionAttentionMarks({
  workspace,
  txid,
}: {
  workspace: Workspace;
  txid: string;
}) {
  const result = useWorkspaceProvenance(workspace, true);
  const revealText = usePrivateText(workspace);
  const items = result ? provenanceAttention(result).byTransaction.get(txid) : undefined;
  if (!items?.length) return null;
  return (['question', 'warning'] as const).map((kind) => {
    const labels = items.filter((item) => item.kind === kind).map((item) => item.label);
    return labels.length ? (
      <AttentionMark key={kind} kind={kind} label={revealText(labels.join('. '))} />
    ) : null;
  });
}
