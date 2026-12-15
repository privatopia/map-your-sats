import { z } from 'zod';
import type { Network } from '../../Bitcoin';
import { canonicalEntityReference } from '../entityReferences';
import type { LightningEntryRef } from '../Lightning/lightningRecords';
import { withCurrentAssetSwapTrades } from '../Trades/taxSources';
import type { TradeRecords } from '../Trades/tradeRecords';

/**
 * Human-confirmed links between the user's own outflows and later inflows that the same value
 * came back through, such as a submarine swap, a Liquid peg or a swap service. A linked inflow
 * inherits exactly the provenance of the linked outflows; links are never pooled together.
 *
 * Own off-chain accounts (exchange accounts, Lightning wallets) need no record here: they are
 * counterparties of kind `own-account`, and provenance pools what is sent to them. A link may
 * name the own account the value sat in between (`viaCounterpartyId`, such as a Liquid wallet
 * between a peg-in and a peg-out); provenance still follows the link exactly, and the account
 * counts the linked payments as deposits and the inflows as withdrawals.
 *
 * Since version 10 either side may be on Liquid (`outflowChain`, `inflowChain`; absent means
 * Bitcoin), so a peg-in, a peg-out or a swap between the chains is one link. The `peg`
 * provider covers Liquid pegs in both directions. References on the Liquid side name Liquid
 * transactions and outputs in the same `out:<txid>:<vout>` and txid forms.
 */
export const BRIDGE_CHAINS = ['bitcoin', 'liquid'] as const;
export type BridgeChain = (typeof BRIDGE_CHAINS)[number];

export const BRIDGE_PROVIDERS = ['boltz', 'sideswap', 'peg', 'other'] as const;
export type BridgeProvider = (typeof BRIDGE_PROVIDERS)[number];

export const BRIDGE_PROVIDER_NAMES: Record<BridgeProvider, string> = {
  boltz: 'Boltz',
  sideswap: 'SideSwap',
  peg: 'Peg',
  other: 'Other',
};

/**
 * What the value was in between, for a round trip (version 11). `monero` and `other-asset`
 * left bitcoin (decision T5: a sale out and a purchase back, suggested); `ecash` and
 * `custodial` stayed bitcoin (no tax event). Absent: a swap or peg as before.
 */
export const BRIDGE_MEDIA = ['monero', 'other-asset', 'ecash', 'custodial', 'other'] as const;
export type BridgeMedium = (typeof BRIDGE_MEDIA)[number];

export interface BridgeLink {
  id: string;
  kind: 'link';
  /** External outputs (`out:<txid>:<vout>`) of the user's outflows. Empty only when
   * `outflowEntries` is not (version 11). */
  outflowOutputIds: string[];
  /** Transactions paying the user's wallets that the linked value returned through. Empty
   * only when `inflowEntries` is not (version 11). */
  inflowTransactionIds: string[];
  provider: BridgeProvider;
  note?: string;
  /** The own account (`own-account` counterparty) the value sat in between, when known. */
  viaCounterpartyId?: string;
  /** Chain of the outflow outputs; absent means Bitcoin. Saved only when `liquid`. */
  outflowChain?: BridgeChain;
  /** Chain of the inflow transactions; absent means Bitcoin. Saved only when `liquid`. */
  inflowChain?: BridgeChain;
  /** What the value was in between (version 11). */
  medium?: BridgeMedium;
  /** The user's name for it, such as "Monero" or a service (version 11). */
  mediumName?: string;
  /** Saved only as false (version 11): the inflows do not inherit the outflows' provenance
   * and ask for a sender like any other inflow. Absent: they inherit (decision D6). */
  inherit?: false;
  /** A workspace tag (`annotations.tags`) the inflows carry while inheriting (version 11). */
  tagId?: string;
  /** Lightning payments on the outgoing side (version 11). */
  outflowEntries?: LightningEntryRef[];
  /** Lightning receipts on the returning side (version 11). */
  inflowEntries?: LightningEntryRef[];
}

/** Members on each side, on chain and Lightning together. */
export const outflowMemberCount = (bridge: BridgeLink) =>
  bridge.outflowOutputIds.length + (bridge.outflowEntries?.length ?? 0);
export const inflowMemberCount = (bridge: BridgeLink) =>
  bridge.inflowTransactionIds.length + (bridge.inflowEntries?.length ?? 0);

export const outflowChainOf = (bridge: Pick<BridgeLink, 'outflowChain'>): BridgeChain =>
  bridge.outflowChain ?? 'bitcoin';
export const inflowChainOf = (bridge: Pick<BridgeLink, 'inflowChain'>): BridgeChain =>
  bridge.inflowChain ?? 'bitcoin';

const chainFields = (outflowChain: BridgeChain, inflowChain: BridgeChain) => ({
  ...(outflowChain === 'liquid' && { outflowChain }),
  ...(inflowChain === 'liquid' && { inflowChain }),
});

export const MAX_BRIDGES = 5_000;
export const MAX_BRIDGE_MEMBERS = 100;

const txid = z
  .string()
  .regex(/^[0-9a-f]{64}$/i)
  .transform((value) => value.toLowerCase());

const uuid = z.uuid().transform((value) => value.toLowerCase());
const entryRefs = z
  .array(z.object({ counterpartyId: uuid, entryId: z.string().trim().min(1).max(200) }))
  .min(1)
  .max(MAX_BRIDGE_MEMBERS);

export const bridgeLinkSchema = z
  .object({
    id: uuid,
    kind: z.literal('link'),
    outflowOutputIds: z.array(z.string().max(200)).max(MAX_BRIDGE_MEMBERS),
    inflowTransactionIds: z.array(txid).max(MAX_BRIDGE_MEMBERS),
    provider: z.enum(BRIDGE_PROVIDERS),
    note: z.string().trim().min(1).max(1000).optional(),
    viaCounterpartyId: uuid.optional(),
    outflowChain: z.enum(BRIDGE_CHAINS).optional(),
    inflowChain: z.enum(BRIDGE_CHAINS).optional(),
    medium: z.enum(BRIDGE_MEDIA).optional(),
    mediumName: z.string().trim().min(1).max(100).optional(),
    inherit: z.literal(false).optional(),
    tagId: uuid.optional(),
    outflowEntries: entryRefs.optional(),
    inflowEntries: entryRefs.optional(),
  })
  .refine(
    (bridge) =>
      bridge.outflowOutputIds.length + (bridge.outflowEntries?.length ?? 0) >= 1 &&
      bridge.inflowTransactionIds.length + (bridge.inflowEntries?.length ?? 0) >= 1,
    'A link needs at least one outflow and one inflow.',
  )
  .refine(
    (bridge) =>
      bridge.outflowOutputIds.length + (bridge.outflowEntries?.length ?? 0) <= MAX_BRIDGE_MEMBERS &&
      bridge.inflowTransactionIds.length + (bridge.inflowEntries?.length ?? 0) <=
        MAX_BRIDGE_MEMBERS,
    `A link holds at most ${MAX_BRIDGE_MEMBERS} outflows and ${MAX_BRIDGE_MEMBERS} inflows.`,
  );

const entryKey = (ref: LightningEntryRef) => `${ref.counterpartyId}|${ref.entryId}`;

/** Entry references in a stable order, each once. */
function canonicalEntries(refs: readonly LightningEntryRef[] | undefined) {
  if (!refs?.length) return undefined;
  const unique = new Map(refs.map((ref) => [entryKey(ref), ref]));
  return [...unique.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, ref]) => ({ counterpartyId: ref.counterpartyId, entryId: ref.entryId }));
}

export const bridgesSchema = z.array(bridgeLinkSchema).max(MAX_BRIDGES);

type WithBridges = { network: Network; annotations: { bridges?: BridgeLink[] } };

/** Canonical form and cross-record rules: each output, inflow and Lightning entry belongs to
 * at most one link on its side, and an inflow is never one of its own linked outflows on the
 * same chain. Unloaded subjects and entries are fine. */
export function validateBridges(
  network: Network,
  bridges: readonly BridgeLink[] | undefined,
): BridgeLink[] | undefined {
  if (!bridges) return undefined;
  const ids = new Set<string>();
  const outputs = new Set<string>();
  const inflows = new Set<string>();
  const outflowEntryKeys = new Set<string>();
  const inflowEntryKeys = new Set<string>();
  return bridges.map((original) => {
    const bridge = bridgeLinkSchema.parse(original);
    if (ids.has(bridge.id)) throw new Error('Workspace contains duplicate bridge IDs.');
    ids.add(bridge.id);
    const outflowChain = outflowChainOf(bridge);
    const inflowChain = inflowChainOf(bridge);
    const outflowOutputIds = [
      ...new Set(
        bridge.outflowOutputIds.map((id) => {
          const reference = canonicalEntityReference(id, network);
          if (!reference.startsWith('out:'))
            throw new Error('A bridge links outflow outputs to inflow transactions.');
          return reference;
        }),
      ),
    ].sort();
    const inflowTransactionIds = [...new Set(bridge.inflowTransactionIds)].sort();
    for (const id of outflowOutputIds) {
      const key = `${outflowChain}|${id}`;
      if (outputs.has(key)) throw new Error('An outflow output belongs to more than one bridge.');
      outputs.add(key);
    }
    for (const id of inflowTransactionIds) {
      const key = `${inflowChain}|${id}`;
      if (inflows.has(key)) throw new Error('An inflow belongs to more than one bridge.');
      inflows.add(key);
      if (
        outflowChain === inflowChain &&
        outflowOutputIds.some((output) => output.slice(4, 68) === id)
      )
        throw new Error('A transaction cannot bridge to itself.');
    }
    const outflowEntries = canonicalEntries(bridge.outflowEntries);
    const inflowEntries = canonicalEntries(bridge.inflowEntries);
    for (const [refs, seen] of [
      [outflowEntries, outflowEntryKeys],
      [inflowEntries, inflowEntryKeys],
    ] as const)
      for (const ref of refs ?? []) {
        if (seen.has(entryKey(ref)))
          throw new Error('A Lightning entry belongs to more than one link.');
        seen.add(entryKey(ref));
      }
    return {
      id: bridge.id,
      kind: 'link',
      outflowOutputIds,
      inflowTransactionIds,
      provider: bridge.provider,
      ...(bridge.note ? { note: bridge.note } : {}),
      ...(bridge.viaCounterpartyId ? { viaCounterpartyId: bridge.viaCounterpartyId } : {}),
      ...chainFields(outflowChain, inflowChain),
      ...(bridge.medium ? { medium: bridge.medium } : {}),
      ...(bridge.mediumName ? { mediumName: bridge.mediumName } : {}),
      ...(bridge.inherit === false ? { inherit: false as const } : {}),
      ...(bridge.tagId ? { tagId: bridge.tagId } : {}),
      ...(outflowEntries ? { outflowEntries } : {}),
      ...(inflowEntries ? { inflowEntries } : {}),
    };
  });
}

/** The workspace with these links. A trade confirmed from a round trip through another asset
 * loses its tax source when its link or its payment's place in it goes (decision T5). */
function withBridges<T extends WithBridges>(workspace: T, bridges: BridgeLink[]): T {
  const annotations = { ...workspace.annotations };
  if (bridges.length) annotations.bridges = validateBridges(workspace.network, bridges);
  else delete annotations.bridges;
  const next = { ...workspace, annotations };
  return 'trades' in next
    ? (withCurrentAssetSwapTrades(
        next as T & { trades?: TradeRecords },
        workspace.annotations.bridges,
      ) as T)
    : next;
}

/**
 * Link an inflow to outflow outputs the user confirmed, in one update. Outputs already in a
 * link join it, so one swap paid out or received in several transactions stays one link
 * (N:M); separate swaps stay separate. The inflow leaves any link it was in before. Chains
 * default to Bitcoin; a link keeps one chain per side.
 */
export function linkInflowToOutflows<T extends WithBridges>(
  workspace: T,
  change: {
    id: string;
    inflowTransactionId: string;
    outflowOutputIds: readonly string[];
    provider: BridgeProvider;
    note?: string;
    outflowChain?: BridgeChain;
    inflowChain?: BridgeChain;
  },
): T {
  const inflow = txid.parse(change.inflowTransactionId);
  const outflowChain = change.outflowChain ?? 'bitcoin';
  const inflowChain = change.inflowChain ?? 'bitcoin';
  if (!change.outflowOutputIds.length) throw new Error('Choose at least one outflow.');
  const outputs = change.outflowOutputIds.map((id) =>
    canonicalEntityReference(id, workspace.network),
  );
  const current = (workspace.annotations.bridges ?? [])
    .map((bridge) =>
      inflowChainOf(bridge) === inflowChain
        ? {
            ...bridge,
            inflowTransactionIds: bridge.inflowTransactionIds.filter((id) => id !== inflow),
          }
        : bridge,
    )
    .filter((bridge) => inflowMemberCount(bridge));
  const joined = current.filter(
    (bridge) =>
      outflowChainOf(bridge) === outflowChain &&
      bridge.outflowOutputIds.some((id) => outputs.includes(id)),
  );
  if (joined.some((bridge) => inflowChainOf(bridge) !== inflowChain))
    throw new Error('The inflows of one link are on one chain.');
  const note = change.note?.trim() || joined.find((bridge) => bridge.note)?.note;
  const via = joined.find((bridge) => bridge.viaCounterpartyId)?.viaCounterpartyId;
  // Round-trip details (version 11) of the links joined here carry over.
  const first = <K extends 'medium' | 'mediumName' | 'tagId'>(key: K) =>
    joined.find((bridge) => bridge[key] !== undefined)?.[key];
  const medium = first('medium');
  const mediumName = first('mediumName');
  const tagId = first('tagId');
  const outflowEntries = canonicalEntries(joined.flatMap((b) => b.outflowEntries ?? []));
  const inflowEntries = canonicalEntries(joined.flatMap((b) => b.inflowEntries ?? []));
  const merged: BridgeLink = {
    id: joined[0]?.id ?? change.id,
    kind: 'link',
    outflowOutputIds: [...new Set([...joined.flatMap((b) => b.outflowOutputIds), ...outputs])],
    inflowTransactionIds: [...new Set([...joined.flatMap((b) => b.inflowTransactionIds), inflow])],
    provider: change.provider,
    ...(note ? { note } : {}),
    ...(via ? { viaCounterpartyId: via } : {}),
    ...chainFields(outflowChain, inflowChain),
    ...(medium ? { medium } : {}),
    ...(mediumName ? { mediumName } : {}),
    ...(joined.some((bridge) => bridge.inherit === false) ? { inherit: false as const } : {}),
    ...(tagId ? { tagId } : {}),
    ...(outflowEntries ? { outflowEntries } : {}),
    ...(inflowEntries ? { inflowEntries } : {}),
  };
  if (
    outflowMemberCount(merged) > MAX_BRIDGE_MEMBERS ||
    inflowMemberCount(merged) > MAX_BRIDGE_MEMBERS
  )
    throw new Error(`A link holds at most ${MAX_BRIDGE_MEMBERS} outputs and inflows.`);
  const next = [...current.filter((bridge) => !joined.includes(bridge)), merged];
  if (next.length > MAX_BRIDGES)
    throw new Error(`Workspace supports at most ${MAX_BRIDGES.toLocaleString('en-US')} links.`);
  return withBridges(workspace, next);
}

/** Remove an inflow from its link; a link left without inflows is removed. */
export function unlinkInflow<T extends WithBridges>(
  workspace: T,
  inflowTransactionId: string,
  inflowChain: BridgeChain = 'bitcoin',
): T {
  const bridges = workspace.annotations.bridges ?? [];
  const holds = (bridge: BridgeLink) =>
    inflowChainOf(bridge) === inflowChain &&
    bridge.inflowTransactionIds.includes(inflowTransactionId);
  if (!bridges.some(holds)) return workspace;
  return withBridges(
    workspace,
    bridges
      .map((bridge) =>
        holds(bridge)
          ? {
              ...bridge,
              inflowTransactionIds: bridge.inflowTransactionIds.filter(
                (id) => id !== inflowTransactionId,
              ),
            }
          : bridge,
      )
      .filter((bridge) => inflowMemberCount(bridge)),
  );
}

/** Name the own account a link's value sat in between, or none. */
export function setBridgeVia<T extends WithBridges>(
  workspace: T,
  bridgeId: string,
  counterpartyId: string | undefined,
): T {
  const bridges = workspace.annotations.bridges ?? [];
  const bridge = bridges.find((entry) => entry.id === bridgeId);
  if (!bridge) throw new Error('That link is no longer part of this workspace.');
  if (bridge.viaCounterpartyId === counterpartyId) return workspace;
  return withBridges(
    workspace,
    bridges.map((entry) => {
      if (entry.id !== bridgeId) return entry;
      const { viaCounterpartyId: _previous, ...rest } = entry;
      return counterpartyId ? { ...rest, viaCounterpartyId: counterpartyId } : rest;
    }),
  );
}

/** Bitcoin transaction references a link keeps alive: its inflows and the outflows it names,
 * on the sides that are on Bitcoin. Liquid-side references are not Bitcoin entities. */
export function bridgeReferences(bridge: BridgeLink): string[] {
  return [
    ...(inflowChainOf(bridge) === 'bitcoin'
      ? bridge.inflowTransactionIds.map((id) => `tx:${id}`)
      : []),
    ...(outflowChainOf(bridge) === 'bitcoin' ? bridge.outflowOutputIds : []),
  ];
}
