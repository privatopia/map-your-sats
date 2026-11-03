import {
  classifyProvenanceTag,
  provenanceStatus,
  type ProvenanceResult,
  type ProvenanceStatus,
} from '../../../../../../Core/Workspace/Provenance/provenance';
import { outpointReference } from '../../../../../../Core/Workspace/entityReferences';
import { isUnknownWalletId } from '../../../../../../Core/Workspace/Annotations/ownWallets';
import { provenanceStatusGroup } from '../../../../../Controls/Display/provenanceStatus';
import type { ProvenanceEdgeClass } from '../explorerContract';

// How the coins of one output are classified for drawing: by the edge styles, node borders and
// the In and Out band chips.

/** One spent output's derived classification. */
export interface OutputClassification {
  edgeClass: ProvenanceEdgeClass;
  /** Absent for outputs outside the workspace wallets. */
  status?: ProvenanceStatus;
  incomplete: boolean;
  sourceIds: readonly string[];
  /** The output belongs only to confirmed unknown wallets of the user. */
  unknownWallet?: boolean;
}

interface Flags {
  kyc: boolean;
  noKyc: boolean;
  unclassified: boolean;
  incomplete: boolean;
}

/** The edge class a provenance status is drawn as. */
export function edgeClassOf(status: ProvenanceStatus): ProvenanceEdgeClass {
  const group = provenanceStatusGroup(status);
  return group === 'partial' ? 'partial' : group;
}

function flagsOf(status: ProvenanceStatus): Pick<Flags, 'kyc' | 'noKyc' | 'unclassified'> {
  return {
    kyc: status === 'kyc' || status === 'kyc+unknown' || status === 'mixed',
    noKyc: status === 'nokyc' || status === 'nokyc+unknown' || status === 'mixed',
    unclassified: status === 'kyc+unknown' || status === 'nokyc+unknown' || status === 'unknown',
  };
}

/**
 * An external output of a wallet transaction carries the profile of the coins that left: the
 * union of the wallet inputs' provenance, any co-spent outside inputs and missing inputs, as
 * the engine derives for that transaction's own outputs.
 */
function externalOutputFlags(result: ProvenanceResult, txid: string): Flags {
  const transaction = result.transactions.get(txid)!;
  const flags: Flags = { kyc: false, noKyc: false, unclassified: false, incomplete: false };
  const covered = new Set<string>();
  for (const inputId of transaction.ownInputIds) {
    const input = result.outputs.get(inputId);
    if (!input) {
      flags.unclassified = flags.incomplete = true;
      continue;
    }
    for (const id of input.sourceIds) covered.add(id);
    flags.kyc ||= input.kyc;
    flags.noKyc ||= input.noKyc;
    flags.unclassified ||= input.unclassified;
    flags.incomplete ||= input.incomplete;
  }
  // Sender sources not carried by wallet inputs: outside co-spenders or missing funding data.
  for (const id of transaction.senderSourceIds) {
    if (covered.has(id)) continue;
    const source = result.sources.get(id);
    const classes = new Set((source?.tags ?? []).map(classifyProvenanceTag));
    flags.kyc ||= classes.has('kyc');
    flags.noKyc ||= classes.has('noKyc');
    if (!classes.has('kyc') && !classes.has('noKyc')) flags.unclassified = true;
    if (!source || source.kind === 'missing-data') flags.incomplete = true;
  }
  if (transaction.unknownInputCount > 0) flags.unclassified = flags.incomplete = true;
  return flags;
}

const OUTSIDE: OutputClassification = Object.freeze({
  edgeClass: 'outside',
  incomplete: false,
  sourceIds: Object.freeze([]),
});

/** Classify one output of `txid` for edge styling. */
export function classifyOutput(
  result: ProvenanceResult,
  txid: string,
  vout: number,
): OutputClassification {
  const id = outpointReference(txid.toLowerCase(), vout);
  const own = result.outputs.get(id);
  if (own)
    return {
      edgeClass: edgeClassOf(own.status),
      status: own.status,
      incomplete: own.incomplete,
      sourceIds: own.sourceIds,
      ...(own.walletIds.every(isUnknownWalletId) ? { unknownWallet: true } : {}),
    };
  const transaction = result.transactions.get(txid.toLowerCase());
  if (
    transaction?.ownInputIds.length &&
    transaction.externalOutputs.some((output) => output.outputId === id)
  ) {
    const flags = externalOutputFlags(result, transaction.transactionId);
    const status = provenanceStatus(flags);
    return {
      edgeClass: edgeClassOf(status),
      status,
      incomplete: flags.incomplete,
      sourceIds: transaction.senderSourceIds,
    };
  }
  // A sender's change on an inflow, or a transaction no wallet touches.
  return OUTSIDE;
}

/** Worst case over several outputs: KYC with noKYC is mixed, anything unknown is partial. */
export function combineClassifications(
  parts: readonly OutputClassification[],
): OutputClassification {
  if (!parts.length) return { edgeClass: 'none', incomplete: false, sourceIds: [] };
  const wallet = parts.filter((part) => part.status !== undefined);
  if (!wallet.length) return OUTSIDE;
  const flags = { kyc: false, noKyc: false, unclassified: wallet.length < parts.length };
  for (const part of wallet) {
    const next = flagsOf(part.status!);
    flags.kyc ||= next.kyc;
    flags.noKyc ||= next.noKyc;
    flags.unclassified ||= next.unclassified;
  }
  const status = provenanceStatus(flags);
  return {
    edgeClass: edgeClassOf(status),
    status,
    incomplete: parts.some((part) => part.incomplete),
    sourceIds: [...new Set(parts.flatMap((part) => part.sourceIds))],
    ...(parts.every((part) => part.unknownWallet) ? { unknownWallet: true } : {}),
  };
}
