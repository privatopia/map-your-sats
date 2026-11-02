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
import { provenanceAttention } from '../../../../../../Core/Workspace/Provenance/attention';
import { outpointReference } from '../../../../../../Core/Workspace/entityReferences';
import {
  isUnknownWalletId,
  unknownWalletId,
  type OwnWalletDecision,
} from '../../../../../../Core/Workspace/Annotations/ownWallets';
import {
  PROVENANCE_GROUP_NAMES,
  PROVENANCE_STATUS_COLORS,
  provenanceStatusColor,
  provenanceStatusGroup,
} from '../../../../../Controls/Display/provenanceStatus';
import { currentColorTheme, type ColorTheme } from '../../../../../colorTheme';
import type {
  GraphBadge,
  GraphEdgeStyle,
  GraphLane,
  GraphLegendEntry,
  GraphStyleProvider,
  ProvenanceEdgeClass,
} from '../explorerContract';

export interface ProvenanceStyleOptions {
  /** Bump when provenance recomputes so the explorer re-renders. */
  version: number;
  /** Light or dark drawing colours; defaults to the theme applied to the document. */
  theme?: ColorTheme;
  /** The user's label for a transaction, shown as its node headline. */
  transactionLabel?: (txid: string) => string | undefined;
  /** Workspace wallets in their listed order: one timeline lane each. */
  wallets?: readonly { id: string; name: string; color: string }[];
  /** Own wallet decisions; each confirmed one gets a lane after the wallets. */
  ownWallets?: readonly OwnWalletDecision[];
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

const PARTIAL_DASH = '4 3';
const UNKNOWN_WALLET_DASH = '1 3';

/** Edge and badge colours that are not provenance statuses, per theme. Badges carry their label,
 * so their colours only need to read as marks on the theme's node surface. The unknown wallet
 * mark keeps at least 4.5:1 on the node surfaces and stays apart from the partial and outside
 * greys. */
const THEME_MARKS = {
  light: {
    outside: '#8c9bab',
    outsideOpacity: 0.6,
    unknownWallet: '#4f5b93',
    badge: { in: '#0b6e7a', out: '#a84b07', mix: '#9f1239' },
  },
  dark: {
    outside: '#8aa1bf',
    outsideOpacity: 0.45,
    unknownWallet: '#b7c0f0',
    badge: { in: '#65cbbb', out: '#e9944c', mix: '#ff8a94' },
  },
} as const;

function badges(theme: ColorTheme) {
  const marks = THEME_MARKS[theme];
  return {
    in: { label: 'IN', color: marks.badge.in },
    out: { label: 'OUT', color: marks.badge.out },
    mix: { label: 'MIX', color: marks.badge.mix },
    unknownWallet: { label: 'UW', color: marks.unknownWallet },
  } as const satisfies Record<string, GraphBadge>;
}

const ORIGIN = 'Coin origin: lines and borders';
const LINES = 'Lines';
const BADGES = 'Badges';

/** Legend entries for the given theme; the unknown wallet entries only when one is in use. */
export function provenanceExplorerLegend(
  theme: ColorTheme = currentColorTheme(),
  unknownWallets = false,
): GraphLegendEntry[] {
  const marks = THEME_MARKS[theme];
  const BADGE = badges(theme);
  const neutral = PROVENANCE_STATUS_COLORS[theme].unknown;
  const legend: GraphLegendEntry[] = [
    { label: PROVENANCE_GROUP_NAMES.kyc, color: provenanceStatusColor('kyc', theme) },
    { label: PROVENANCE_GROUP_NAMES.nokyc, color: provenanceStatusColor('nokyc', theme) },
    { label: PROVENANCE_GROUP_NAMES.mixed, color: provenanceStatusColor('mixed', theme) },
    { label: 'Outside wallets', color: marks.outside },
  ].map((entry) => ({ ...entry, group: ORIGIN }));
  legend.push(
    { label: 'Dashed: origin partly unknown', color: neutral, dash: PARTIAL_DASH, group: LINES },
    ...(unknownWallets
      ? [
          {
            label: 'Dotted: your unknown wallet',
            color: marks.unknownWallet,
            dash: UNKNOWN_WALLET_DASH,
            group: LINES,
          },
        ]
      : []),
    { label: 'Thicker: more bitcoin', color: neutral, width: 4, group: LINES },
    { label: 'Payment received', color: BADGE.in.color, badge: BADGE.in.label, group: BADGES },
    { label: 'Payment sent', color: BADGE.out.color, badge: BADGE.out.label, group: BADGES },
    {
      label: 'KYC and noKYC combined',
      color: BADGE.mix.color,
      badge: BADGE.mix.label,
      group: BADGES,
    },
  );
  if (unknownWallets)
    legend.push({
      label: 'Your unknown wallet',
      color: marks.unknownWallet,
      badge: BADGE.unknownWallet.label,
      group: BADGES,
    });
  return legend;
}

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

/** Names of labelled senders only: the generic ones (unlabelled, outside inputs) name nobody. */
function namedSources(result: ProvenanceResult, sourceIds: readonly string[]) {
  return sourceIds.flatMap((id) => {
    const source = result.sources.get(id);
    return source && (source.kind === 'counterparty' || source.kind === 'label')
      ? [source.name]
      : [];
  });
}

const shortAddress = (address: string) =>
  address.length > 16 ? `${address.slice(0, 8)}...${address.slice(-6)}` : address;

/** Timeline lanes: the workspace wallets in order, then the confirmed unknown wallets. */
export function provenanceLanes(
  opts: Pick<ProvenanceStyleOptions, 'wallets' | 'ownWallets'>,
  theme: ColorTheme,
): GraphLane[] {
  const lanes: GraphLane[] = (opts.wallets ?? []).map((wallet) => ({
    id: wallet.id,
    label: wallet.name,
    color: wallet.color,
  }));
  for (const decision of opts.ownWallets ?? [])
    if (decision.status === 'confirmed')
      lanes.push({
        id: unknownWalletId(decision),
        label: `Unknown wallet: ${decision.name ?? shortAddress(decision.id)}`,
        color: THEME_MARKS[theme].unknownWallet,
      });
  return lanes;
}

/**
 * The lane of a transaction: the wallet whose coins it spends (the one with most inputs), or for
 * a pure inflow the wallet that receives (most outputs). Ties go to the earlier lane. Undefined
 * for a transaction that touches no lane.
 */
export function provenanceLaneOf(
  result: ProvenanceResult,
  laneIndex: ReadonlyMap<string, number>,
  txid: string,
): string | undefined {
  const transaction = result.transactions.get(txid.toLowerCase());
  if (!transaction) return undefined;
  const pick = (outputIds: readonly string[], fallback: readonly string[]) => {
    const counts = new Map<string, number>();
    for (const id of outputIds)
      for (const walletId of result.outputs.get(id)?.walletIds ?? [])
        if (laneIndex.has(walletId)) counts.set(walletId, (counts.get(walletId) ?? 0) + 1);
    if (!counts.size)
      for (const walletId of fallback) if (laneIndex.has(walletId)) counts.set(walletId, 1);
    let best: string | undefined;
    for (const [walletId, count] of counts) {
      const current = best === undefined ? -1 : counts.get(best)!;
      if (
        count > current ||
        (count === current && laneIndex.get(walletId)! < laneIndex.get(best!)!)
      )
        best = walletId;
    }
    return best;
  };
  return (
    pick(transaction.ownInputIds, transaction.inputWalletIds) ??
    pick(transaction.ownOutputIds, transaction.outputWalletIds)
  );
}

/** Pure styling from one provenance snapshot. */
export function createProvenanceStyleProvider(
  result: ProvenanceResult,
  opts: ProvenanceStyleOptions,
): GraphStyleProvider {
  const contaminated = new Set(result.contaminationEvents.map((event) => event.transactionId));
  const theme = opts.theme ?? currentColorTheme();
  const marks = THEME_MARKS[theme];
  const BADGE = badges(theme);
  const statusColor = (status: ProvenanceStatus) => provenanceStatusColor(status, theme);
  const lanes = provenanceLanes(opts, theme);
  const laneIndex = new Map(lanes.map((lane, i) => [lane.id, i]));
  const attention = provenanceAttention(result);
  return {
    version: opts.version,
    lanes,
    laneOf: ({ txid }) => provenanceLaneOf(result, laneIndex, txid),
    legend: provenanceExplorerLegend(
      theme,
      [...result.outputs.values()].some((output) => output.walletIds.some(isUnknownWalletId)),
    ),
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
        color: combined.status ? statusColor(combined.status) : marks.outside,
        width: edgeWidth(value),
        dash:
          combined.edgeClass === 'partial' || combined.incomplete
            ? PARTIAL_DASH
            : combined.unknownWallet
              ? UNKNOWN_WALLET_DASH
              : '',
        opacity: combined.edgeClass === 'outside' ? marks.outsideOpacity : 0.9,
        title: edgeTitle(result, combined),
      };
    },
    nodeStyle: ({ txid, tx }) => {
      const id = txid.toLowerCase();
      if (contaminated.has(id)) return { aura: statusColor('mixed'), stroke: statusColor('mixed') };
      if (!result.transactions.has(id)) return { stroke: marks.outside, aura: '' };
      // The border carries the coins the transaction moved, like the Coins chips: what arrived
      // in the wallets, or what left them.
      const parts = tx.vout
        .map((_, vout) => classifyOutput(result, id, vout))
        .filter((part) => part.status !== undefined);
      const status = parts.length ? combineClassifications(parts).status : undefined;
      return status ? { stroke: statusColor(status) } : undefined;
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
    nodeTitle: ({ txid }) => opts.transactionLabel?.(txid.toLowerCase())?.trim() || undefined,
    nodeAttention: ({ txid }) =>
      (attention.byTransaction.get(txid.toLowerCase()) ?? []).map(({ kind, label }) => ({
        kind,
        label,
      })),
    nodeLabel: ({ txid }) => {
      const transaction = result.transactions.get(txid.toLowerCase());
      if (!transaction) return undefined;
      let names: string[] = [];
      if (transaction.kind === 'inflow')
        names = transaction.assignedSenderIds.length
          ? transaction.assignedSenderIds.flatMap((id) => sourceName(result, id) ?? [])
          : namedSources(result, transaction.senderSourceIds);
      else if (transaction.kind === 'outflow')
        names = transaction.recipientIds.flatMap(
          (id) => (result.recipients.get(id) ?? result.deposits.get(id))?.name ?? [],
        );
      return names.length ? names.join(', ') : undefined;
    },
  };
}

/**
 * A version number that changes whenever a different provenance snapshot, or a different set of
 * labels for its node headlines, is styled.
 */
const versions = new WeakMap<ProvenanceResult, WeakMap<object, number>>();
const NO_LABELS = {};
let lastVersion = 0;
export function provenanceVersion(result: ProvenanceResult, labels: object = NO_LABELS): number {
  let byLabels = versions.get(result);
  if (!byLabels) {
    byLabels = new WeakMap();
    versions.set(result, byLabels);
  }
  let version = byLabels.get(labels);
  if (version === undefined) {
    version = ++lastVersion;
    byLabels.set(labels, version);
  }
  return version;
}
