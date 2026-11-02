import {
  classifyProvenanceTag,
  provenanceStatus,
  type ProvenanceResult,
  type ProvenanceStatus,
} from '../../../../../../Core/Workspace/Provenance/provenance';
import {
  PROVENANCE_STATUS_NAMES,
  provenanceSourceNames,
} from '../../../../../../Core/Workspace/Provenance/provenanceLabels';
import { outpointReference } from '../../../../../../Core/Workspace/entityReferences';
import { isUnknownWalletId } from '../../../../../../Core/Workspace/Annotations/ownWallets';
import {
  PROVENANCE_GROUP_NAMES,
  provenanceStatusColor,
  provenanceStatusGroup,
} from '../../../../../Controls/Display/provenanceStatus';
import { TAG_COLOR } from '../../../../../Controls/Metadata/tagColors';
import type {
  GraphBadge,
  GraphEdgeStyle,
  GraphLegendEntry,
  GraphStyleProvider,
  ProvenanceEdgeClass,
} from '../explorerContract';

export interface ProvenanceStyleOptions {
  /** Bump when provenance recomputes so the explorer re-renders. */
  version: number;
}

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

const OUTSIDE_COLOR = TAG_COLOR.silver;
const PARTIAL_DASH = '4 3';
const UNKNOWN_WALLET_DASH = '1 3';
const UNKNOWN_WALLET_COLOR = TAG_COLOR.slate;
const BADGE = {
  in: { label: 'IN', color: TAG_COLOR.teal },
  out: { label: 'OUT', color: TAG_COLOR.orange },
  mix: { label: 'MIX', color: TAG_COLOR.red },
  unknownWallet: { label: 'UW', color: UNKNOWN_WALLET_COLOR },
} as const satisfies Record<string, GraphBadge>;

export const PROVENANCE_EXPLORER_LEGEND: readonly GraphLegendEntry[] = Object.freeze([
  { label: PROVENANCE_GROUP_NAMES.kyc, color: provenanceStatusColor('kyc') },
  { label: PROVENANCE_GROUP_NAMES.nokyc, color: provenanceStatusColor('nokyc') },
  { label: PROVENANCE_GROUP_NAMES.mixed, color: provenanceStatusColor('mixed') },
  { label: PROVENANCE_GROUP_NAMES.partial, color: TAG_COLOR.slate, dash: PARTIAL_DASH },
  { label: 'Outside wallets', color: OUTSIDE_COLOR },
]);

const UNKNOWN_WALLET_LEGEND: GraphLegendEntry = {
  label: 'UW: your unknown wallet',
  color: UNKNOWN_WALLET_COLOR,
  dash: UNKNOWN_WALLET_DASH,
};

function edgeClassOf(status: ProvenanceStatus): ProvenanceEdgeClass {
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

function edgeTitle(result: ProvenanceResult, combined: OutputClassification) {
  if (!combined.status) return 'Outside wallets';
  const names = provenanceSourceNames(combined.sourceIds, result.sources);
  const status = PROVENANCE_STATUS_NAMES[combined.status];
  const title = names.length ? `${status}: ${names.join(' | ')}` : status;
  return combined.unknownWallet ? `Your unknown wallet, ${title}` : title;
}

/** Modest width scaling: about 1 for dust, capped at 4 from 1 BTC. */
function edgeWidth(valueSats: number) {
  return 1 + Math.min(3, Math.log10(1 + Math.max(0, valueSats) / 100_000));
}

function sourceName(result: ProvenanceResult, counterpartyId: string) {
  return result.sources.get(`party:${counterpartyId}`)?.name;
}

/** Pure styling from one provenance snapshot. */
export function createProvenanceStyleProvider(
  result: ProvenanceResult,
  opts: ProvenanceStyleOptions,
): GraphStyleProvider {
  const contaminated = new Set(result.contaminationEvents.map((event) => event.transactionId));
  return {
    version: opts.version,
    legend: [
      ...PROVENANCE_EXPLORER_LEGEND,
      ...([...result.outputs.values()].some((output) => output.walletIds.some(isUnknownWalletId))
        ? [UNKNOWN_WALLET_LEGEND]
        : []),
    ],
    edgeStyle: ({ fromTxid, outputIndices, fromTx }): Partial<GraphEdgeStyle> | undefined => {
      const combined = combineClassifications(
        outputIndices.map((vout) => classifyOutput(result, fromTxid, vout)),
      );
      if (combined.edgeClass === 'none') return undefined;
      const value = outputIndices.reduce(
        (total, vout) => total + (fromTx.vout[vout]?.value ?? 0),
        0,
      );
      return {
        color: combined.status ? provenanceStatusColor(combined.status) : OUTSIDE_COLOR,
        width: edgeWidth(value),
        dash:
          combined.edgeClass === 'partial' || combined.incomplete
            ? PARTIAL_DASH
            : combined.unknownWallet
              ? UNKNOWN_WALLET_DASH
              : '',
        opacity: combined.edgeClass === 'outside' ? 0.35 : 0.9,
        title: edgeTitle(result, combined),
      };
    },
    nodeStyle: ({ txid }) => {
      const id = txid.toLowerCase();
      if (contaminated.has(id))
        return { aura: provenanceStatusColor('mixed'), stroke: provenanceStatusColor('mixed') };
      if (!result.transactions.has(id)) return { stroke: OUTSIDE_COLOR, aura: '' };
      return undefined;
    },
    nodeBadges: ({ txid }) => {
      const id = txid.toLowerCase();
      const transaction = result.transactions.get(id);
      if (!transaction) return [];
      const badges: GraphBadge[] = [];
      if (transaction.kind === 'inflow') badges.push(BADGE.in);
      if (transaction.kind === 'outflow') badges.push(BADGE.out);
      if (contaminated.has(id)) badges.push(BADGE.mix);
      if ([...transaction.inputWalletIds, ...transaction.outputWalletIds].some(isUnknownWalletId))
        badges.push(BADGE.unknownWallet);
      // CoinJoin badges come from the explorer's own analysis, which uses the same detector.
      return badges;
    },
    nodeLabel: ({ txid }) => {
      const transaction = result.transactions.get(txid.toLowerCase());
      if (!transaction) return undefined;
      let names: string[] = [];
      if (transaction.kind === 'inflow')
        names = transaction.assignedSenderIds.length
          ? transaction.assignedSenderIds.flatMap((id) => sourceName(result, id) ?? [])
          : provenanceSourceNames(transaction.senderSourceIds, result.sources);
      else if (transaction.kind === 'outflow')
        names = transaction.recipientIds.flatMap((id) => result.recipients.get(id)?.name ?? []);
      return names.length ? names.join(', ') : undefined;
    },
  };
}

/** A version number that changes whenever a different provenance snapshot is styled. */
const versions = new WeakMap<ProvenanceResult, number>();
let lastVersion = 0;
export function provenanceVersion(result: ProvenanceResult): number {
  let version = versions.get(result);
  if (version === undefined) {
    version = ++lastVersion;
    versions.set(result, version);
  }
  return version;
}
