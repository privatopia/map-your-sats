import {
  type ProvenanceResult,
  type ProvenanceStatus,
} from '../../../../../../Core/Workspace/Provenance/provenance';
import {
  PROVENANCE_STATUS_NAMES,
  provenanceSourceNames,
} from '../../../../../../Core/Workspace/Provenance/provenanceLabels';
import {
  attentionLabel,
  provenanceAttention,
} from '../../../../../../Core/Workspace/Provenance/attention';
import {
  isUnknownWalletId,
  unknownWalletId,
  type OwnWalletDecision,
} from '../../../../../../Core/Workspace/Annotations/ownWallets';
import {
  PROVENANCE_GROUP_NAMES,
  PROVENANCE_STATUS_COLORS,
  provenanceStatusColor,
} from '../../../../../Controls/Display/provenanceStatus';
import { currentColorTheme, type ColorTheme } from '../../../../../colorTheme';
import { t } from '../../../../../i18n';
import type { PossibleOwnWalletResult } from '../../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import { blackBoxLanes, type BlackBox } from '../../../../../../Core/Workspace/Trades/blackBoxes';
import type { LightningTransferEdge } from '../../../../../../Core/Workspace/Provenance/lightningPools';
import { BLACK_BOX_KIND_NAMES } from '../../../../../../Core/Workspace/Counterparties/ownAccounts';
import { blackBoxKindColors } from '../../../../../Controls/Display/blackBoxKind';
import {
  classifyOutput,
  combineClassifications,
  type OutputClassification,
} from './outputClassification';
import {
  createEndpointIndex,
  createOpenEndIndex,
  provenanceOwnPorts,
  walletBalances,
} from './provenanceEndpoints';
import type {
  GraphBadge,
  GraphBoxTransfer,
  GraphEdgeStyle,
  GraphLane,
  GraphLegendEntry,
  GraphStyleProvider,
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
  /** Undecided possible own wallets: their ends show in the "?" rows with their suggestion. */
  possible?: PossibleOwnWalletResult;
  /** The user's own accounts outside the chain: one black box lane each, before the wallets. */
  boxes?: readonly BlackBox[];
  /** Liquid wallets, drawn like own accounts after the black boxes (see `liquidGraphLane`). */
  liquid?: readonly GraphLane[];
  /** Replaces sender, recipient and counterparty names in titles and markers, for privacy mode. */
  mask?: (name: string) => string;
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

function edgeTitle(
  result: ProvenanceResult,
  combined: OutputClassification,
  mask: (name: string) => string = (name) => name,
) {
  if (!combined.status) return t('Outside wallets');
  const named = new Set(namedSources(result, combined.sourceIds));
  const names = provenanceSourceNames(combined.sourceIds, result.sources).map((name) =>
    named.has(name) ? mask(name) : name,
  );
  const status = t(PROVENANCE_STATUS_NAMES[combined.status]);
  const title = names.length ? `${status}: ${names.join(' | ')}` : status;
  return combined.unknownWallet ? t('Your unknown wallet, {title}', { title }) : title;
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

/**
 * Timeline lanes: the workspace wallets in order, then the confirmed unknown wallets, each with
 * its current balance when every one of its coins has a known spend status.
 */
export function provenanceLanes(
  opts: Pick<ProvenanceStyleOptions, 'wallets' | 'ownWallets' | 'boxes' | 'liquid'>,
  theme: ColorTheme,
  balances: ReadonlyMap<string, number | undefined> = new Map(),
  transfers: readonly LightningTransferEdge[] = [],
): GraphLane[] {
  const balance = (id: string) => {
    const sats = balances.get(id);
    return sats !== undefined ? { balanceSats: sats } : {};
  };
  const boxes = new Map((opts.boxes ?? []).map((box) => [box.counterpartyId, box]));
  // Confirmed Lightning transfers between two own accounts, by the paying account
  const paid = new Map<string, GraphBoxTransfer[]>();
  for (const transfer of transfers) {
    if (!boxes.has(transfer.fromAccountId) || !boxes.has(transfer.toAccountId)) continue;
    if (transfer.fromAccountId === transfer.toAccountId) continue;
    const list = paid.get(transfer.fromAccountId) ?? [];
    list.push({
      toLaneId: `box:${transfer.toAccountId}`,
      time: transfer.time,
      ...(transfer.sats !== undefined ? { sats: transfer.sats } : {}),
    });
    paid.set(transfer.fromAccountId, list);
  }
  const lanes: GraphLane[] = blackBoxLanes([...boxes.values()], blackBoxKindColors(theme)).map(
    (lane) => {
      const box = boxes.get(lane.counterpartyId)!;
      return {
        id: lane.id,
        label: lane.label,
        color: lane.colour,
        group: 'account' as const,
        box: {
          kind: lane.kind,
          kindName: t(BLACK_BOX_KIND_NAMES[lane.kind]),
          inSats: box.inSats,
          outSats: box.outSats,
          netSats: box.netSats,
          spentInsideSats: box.spentInsideSats,
          receivedInsideSats: box.receivedInsideSats,
          balanceSats: box.balanceSats,
          incomplete: box.incomplete,
          events: lane.events
            .filter((e) => e.kind === 'deposit' || e.kind === 'withdrawal')
            .map(({ time, direction, sats, balanceSats, txid }) => ({
              ...(time !== undefined ? { time } : {}),
              direction,
              sats,
              balanceSats,
              ...(txid ? { txid } : {}),
            })),
          ...(paid.has(lane.counterpartyId) ? { transfers: paid.get(lane.counterpartyId)! } : {}),
        },
      };
    },
  );
  lanes.push(...(opts.liquid ?? []));
  lanes.push(
    ...(opts.wallets ?? []).map((wallet): GraphLane => ({
      id: wallet.id,
      label: wallet.name,
      color: wallet.color,
      group: 'wallet',
      ...balance(wallet.id),
    })),
  );
  for (const decision of opts.ownWallets ?? [])
    if (decision.status === 'confirmed') {
      const id = unknownWalletId(decision);
      lanes.push({
        id,
        label: decision.name ?? t('My wallet · {address}', { address: shortAddress(decision.id) }),
        color: THEME_MARKS[theme].unknownWallet,
        group: 'unknown-wallet',
        ...balance(id),
      });
    }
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
  const lanes = provenanceLanes(opts, theme, walletBalances(result), result.lightning?.transfers);
  const laneIndex = new Map(lanes.map((lane, i) => [lane.id, i]));
  const attention = provenanceAttention(result);
  // Payments into a box and withdrawals from one connect to its lane instead of chips
  const boxDeposits = new Set<string>();
  const boxWithdrawals = new Set<string>();
  for (const lane of lanes)
    for (const event of lane.box?.events ?? [])
      if (event.txid)
        (event.direction === 'in' ? boxDeposits : boxWithdrawals).add(event.txid.toLowerCase());
  const endpoints = createEndpointIndex(result, {
    theme,
    outside: marks.outside,
    possible: opts.possible,
    boxes: {
      ids: new Set((opts.boxes ?? []).map((box) => box.counterpartyId)),
      deposits: boxDeposits,
      withdrawals: boxWithdrawals,
    },
  });
  const openEnds = createOpenEndIndex(result, theme);
  return {
    version: opts.version,
    lanes,
    laneOf: ({ txid }) => provenanceLaneOf(result, laneIndex, txid),
    endpoints: ({ txid }) => endpoints(txid),
    openEnds: ({ txid }) => openEnds(txid),
    ownPorts: ({ txid, tx }) => provenanceOwnPorts(result, txid, tx),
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
        title: edgeTitle(result, combined, opts.mask),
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
      (attention.byTransaction.get(txid.toLowerCase()) ?? []).map((item) => ({
        kind: item.kind,
        label: attentionLabel(item, opts.mask),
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
