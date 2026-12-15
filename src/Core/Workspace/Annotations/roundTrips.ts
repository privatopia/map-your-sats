import { canonicalEntityReference } from '../entityReferences';
import { lightningEntryKey, type LightningEntryRef } from '../Lightning/lightningRecords';
import {
  BRIDGE_MEDIA,
  MAX_BRIDGES,
  MAX_BRIDGE_MEMBERS,
  inflowChainOf,
  outflowChainOf,
  validateBridges,
  type BridgeChain,
  type BridgeLink,
  type BridgeMedium,
  type BridgeProvider,
} from './bridges';
import type { Network } from '../../Bitcoin';
import { withCurrentAssetSwapTrades } from '../Trades/taxSources';
import type { TradeRecords } from '../Trades/tradeRecords';

/**
 * Round trips through something the app cannot see (plan section 6, version 11): the user picks
 * outgoing payments (Bitcoin or L-BTC outputs, Lightning payments), the incoming ones that came
 * back (transactions, Lightning receipts) and names what was in between. A round trip is a link
 * (`annotations.bridges`) with a `medium`; provenance follows it like any link.
 *
 * Inheritance per link: by default the returning coins carry the sources and class of what was
 * sent, with a "via <medium>" marker (decision D6); a tag can be added on top; or the link does
 * not inherit (`inherit: false`), and the inflows ask for a sender like any other while the
 * payments need no recipient. No option turns KYC into noKYC.
 */

type WithBridges = { network: Network; annotations: { bridges?: BridgeLink[] } };

export interface RoundTripChange {
  /** A new link's ID, or the ID of the link to replace. */
  id: string;
  outflowOutputIds?: readonly string[];
  outflowEntries?: readonly LightningEntryRef[];
  inflowTransactionIds?: readonly string[];
  inflowEntries?: readonly LightningEntryRef[];
  outflowChain?: BridgeChain;
  inflowChain?: BridgeChain;
  /** Default `other`. */
  provider?: BridgeProvider;
  medium?: BridgeMedium;
  mediumName?: string;
  /** False: the inflows do not inherit. Default: they do. */
  inherit?: boolean;
  /** A workspace tag the inflows carry while inheriting. */
  tagId?: string;
  note?: string;
  viaCounterpartyId?: string;
}

/** Display marker of an inheriting round trip: "via Monero", "via ecash"; undefined for a link
 * without a medium. */
export function roundTripMarker(
  link: Pick<BridgeLink, 'medium' | 'mediumName' | 'inherit'>,
): string | undefined {
  if (!link.medium) return undefined;
  const names: Record<BridgeMedium, string> = {
    monero: 'Monero',
    'other-asset': 'another asset',
    ecash: 'ecash',
    custodial: 'a custodial service',
    other: 'another service',
  };
  return `via ${link.mediumName ?? names[link.medium]}`;
}

function withBridges<T extends WithBridges>(workspace: T, bridges: BridgeLink[]): T {
  if (bridges.length > MAX_BRIDGES)
    throw new Error(`Workspace supports at most ${MAX_BRIDGES.toLocaleString('en-US')} links.`);
  const annotations = { ...workspace.annotations };
  if (bridges.length) annotations.bridges = validateBridges(workspace.network, bridges);
  else delete annotations.bridges;
  const next = { ...workspace, annotations };
  // Asset-swap trades of a changed round trip lose or regain their tax source, as with every
  // link edit (`bridges.ts`).
  return 'trades' in next
    ? (withCurrentAssetSwapTrades(
        next as T & { trades?: TradeRecords },
        workspace.annotations.bridges,
      ) as T)
    : next;
}

/**
 * Save a round trip in one update: the link with `change.id` is created or replaced. Members
 * chosen here leave any other link on the same side (a link left without outflows or inflows
 * is removed), so each output, inflow and Lightning entry stays in one link.
 */
export function saveRoundTrip<T extends WithBridges>(workspace: T, change: RoundTripChange): T {
  const outflowChain = change.outflowChain ?? 'bitcoin';
  const inflowChain = change.inflowChain ?? 'bitcoin';
  const outputs = [
    ...new Set(
      (change.outflowOutputIds ?? []).map((id) => canonicalEntityReference(id, workspace.network)),
    ),
  ];
  const inflows = [...new Set((change.inflowTransactionIds ?? []).map((id) => id.toLowerCase()))];
  const outflowEntries = [...(change.outflowEntries ?? [])];
  const inflowEntries = [...(change.inflowEntries ?? [])];
  if (!outputs.length && !outflowEntries.length) throw new Error('Choose at least one outflow.');
  if (!inflows.length && !inflowEntries.length) throw new Error('Choose at least one inflow.');
  if (
    outputs.length + outflowEntries.length > MAX_BRIDGE_MEMBERS ||
    inflows.length + inflowEntries.length > MAX_BRIDGE_MEMBERS
  )
    throw new Error(
      `A link holds at most ${MAX_BRIDGE_MEMBERS} outflows and ${MAX_BRIDGE_MEMBERS} inflows.`,
    );
  if (change.medium !== undefined && !BRIDGE_MEDIA.includes(change.medium))
    throw new Error('Choose what the value was in between.');
  const outKeys = new Set(outflowEntries.map(lightningEntryKey));
  const inKeys = new Set(inflowEntries.map(lightningEntryKey));
  const others = (workspace.annotations.bridges ?? [])
    .filter((bridge) => bridge.id !== change.id)
    .map((bridge) => {
      const sameOut = outflowChainOf(bridge) === outflowChain;
      const sameIn = inflowChainOf(bridge) === inflowChain;
      const rest: BridgeLink = {
        ...bridge,
        outflowOutputIds: sameOut
          ? bridge.outflowOutputIds.filter((id) => !outputs.includes(id))
          : bridge.outflowOutputIds,
        inflowTransactionIds: sameIn
          ? bridge.inflowTransactionIds.filter((id) => !inflows.includes(id))
          : bridge.inflowTransactionIds,
      };
      const outLeft = bridge.outflowEntries?.filter((ref) => !outKeys.has(lightningEntryKey(ref)));
      const inLeft = bridge.inflowEntries?.filter((ref) => !inKeys.has(lightningEntryKey(ref)));
      if (outLeft?.length) rest.outflowEntries = outLeft;
      else delete rest.outflowEntries;
      if (inLeft?.length) rest.inflowEntries = inLeft;
      else delete rest.inflowEntries;
      return rest;
    })
    .filter(
      (bridge) =>
        bridge.outflowOutputIds.length + (bridge.outflowEntries?.length ?? 0) > 0 &&
        bridge.inflowTransactionIds.length + (bridge.inflowEntries?.length ?? 0) > 0,
    );
  const note = change.note?.trim();
  const mediumName = change.mediumName?.trim();
  const link: BridgeLink = {
    id: change.id,
    kind: 'link',
    outflowOutputIds: outputs,
    inflowTransactionIds: inflows,
    provider: change.provider ?? 'other',
    ...(note ? { note } : {}),
    ...(change.viaCounterpartyId ? { viaCounterpartyId: change.viaCounterpartyId } : {}),
    ...(outflowChain === 'liquid' ? { outflowChain } : {}),
    ...(inflowChain === 'liquid' ? { inflowChain } : {}),
    ...(change.medium ? { medium: change.medium } : {}),
    ...(mediumName ? { mediumName } : {}),
    ...(change.inherit === false ? { inherit: false as const } : {}),
    ...(change.tagId ? { tagId: change.tagId } : {}),
    ...(outflowEntries.length ? { outflowEntries } : {}),
    ...(inflowEntries.length ? { inflowEntries } : {}),
  };
  return withBridges(workspace, [...others, link]);
}

/** Change what a link says about the value in between and whether its inflows inherit. A
 * field left out keeps its value; `null` removes it. */
export function setRoundTripOptions<T extends WithBridges>(
  workspace: T,
  bridgeId: string,
  options: {
    medium?: BridgeMedium | null;
    mediumName?: string | null;
    inherit?: boolean;
    tagId?: string | null;
  },
): T {
  const bridges = workspace.annotations.bridges ?? [];
  const bridge = bridges.find((entry) => entry.id === bridgeId);
  if (!bridge) throw new Error('That link is no longer part of this workspace.');
  const next: BridgeLink = { ...bridge };
  if (options.medium === null) delete next.medium;
  else if (options.medium !== undefined) next.medium = options.medium;
  if (options.mediumName === null || options.mediumName?.trim() === '') delete next.mediumName;
  else if (options.mediumName !== undefined) next.mediumName = options.mediumName.trim();
  if (options.inherit === true) delete next.inherit;
  else if (options.inherit === false) next.inherit = false;
  if (options.tagId === null) delete next.tagId;
  else if (options.tagId !== undefined) next.tagId = options.tagId;
  return withBridges(
    workspace,
    bridges.map((entry) => (entry.id === bridgeId ? next : entry)),
  );
}

/** Remove a link entirely. */
export function removeRoundTrip<T extends WithBridges>(workspace: T, bridgeId: string): T {
  const bridges = workspace.annotations.bridges ?? [];
  if (!bridges.some((bridge) => bridge.id === bridgeId)) return workspace;
  return withBridges(
    workspace,
    bridges.filter((bridge) => bridge.id !== bridgeId),
  );
}
