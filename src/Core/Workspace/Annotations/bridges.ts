import { z } from 'zod';
import type { Network } from '../../Bitcoin';
import { canonicalEntityReference } from '../entityReferences';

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

export interface BridgeLink {
  id: string;
  kind: 'link';
  /** External outputs (`out:<txid>:<vout>`) of the user's outflows. */
  outflowOutputIds: string[];
  /** Transactions paying the user's wallets that the linked value returned through. */
  inflowTransactionIds: string[];
  provider: BridgeProvider;
  note?: string;
  /** The own account (`own-account` counterparty) the value sat in between, when known. */
  viaCounterpartyId?: string;
  /** Chain of the outflow outputs; absent means Bitcoin. Saved only when `liquid`. */
  outflowChain?: BridgeChain;
  /** Chain of the inflow transactions; absent means Bitcoin. Saved only when `liquid`. */
  inflowChain?: BridgeChain;
}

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

export const bridgeLinkSchema = z.object({
  id: z.uuid().transform((value) => value.toLowerCase()),
  kind: z.literal('link'),
  outflowOutputIds: z.array(z.string().max(200)).min(1).max(MAX_BRIDGE_MEMBERS),
  inflowTransactionIds: z.array(txid).min(1).max(MAX_BRIDGE_MEMBERS),
  provider: z.enum(BRIDGE_PROVIDERS),
  note: z.string().trim().min(1).max(1000).optional(),
  viaCounterpartyId: z
    .uuid()
    .transform((value) => value.toLowerCase())
    .optional(),
  outflowChain: z.enum(BRIDGE_CHAINS).optional(),
  inflowChain: z.enum(BRIDGE_CHAINS).optional(),
});

export const bridgesSchema = z.array(bridgeLinkSchema).max(MAX_BRIDGES);

type WithBridges = { network: Network; annotations: { bridges?: BridgeLink[] } };

/** Canonical form and cross-record rules: each output and each inflow belongs to at most one
 * link, and an inflow is never one of its own linked outflows on the same chain. Unloaded
 * subjects are fine. */
export function validateBridges(
  network: Network,
  bridges: readonly BridgeLink[] | undefined,
): BridgeLink[] | undefined {
  if (!bridges) return undefined;
  const ids = new Set<string>();
  const outputs = new Set<string>();
  const inflows = new Set<string>();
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
    return {
      id: bridge.id,
      kind: 'link',
      outflowOutputIds,
      inflowTransactionIds,
      provider: bridge.provider,
      ...(bridge.note ? { note: bridge.note } : {}),
      ...(bridge.viaCounterpartyId ? { viaCounterpartyId: bridge.viaCounterpartyId } : {}),
      ...chainFields(outflowChain, inflowChain),
    };
  });
}

function withBridges<T extends WithBridges>(workspace: T, bridges: BridgeLink[]): T {
  const annotations = { ...workspace.annotations };
  if (bridges.length) annotations.bridges = validateBridges(workspace.network, bridges);
  else delete annotations.bridges;
  return { ...workspace, annotations };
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
    .filter((bridge) => bridge.inflowTransactionIds.length);
  const joined = current.filter(
    (bridge) =>
      outflowChainOf(bridge) === outflowChain &&
      bridge.outflowOutputIds.some((id) => outputs.includes(id)),
  );
  if (joined.some((bridge) => inflowChainOf(bridge) !== inflowChain))
    throw new Error('The inflows of one link are on one chain.');
  const note = change.note?.trim() || joined.find((bridge) => bridge.note)?.note;
  const via = joined.find((bridge) => bridge.viaCounterpartyId)?.viaCounterpartyId;
  const merged: BridgeLink = {
    id: joined[0]?.id ?? change.id,
    kind: 'link',
    outflowOutputIds: [...new Set([...joined.flatMap((b) => b.outflowOutputIds), ...outputs])],
    inflowTransactionIds: [...new Set([...joined.flatMap((b) => b.inflowTransactionIds), inflow])],
    provider: change.provider,
    ...(note ? { note } : {}),
    ...(via ? { viaCounterpartyId: via } : {}),
    ...chainFields(outflowChain, inflowChain),
  };
  if (
    merged.outflowOutputIds.length > MAX_BRIDGE_MEMBERS ||
    merged.inflowTransactionIds.length > MAX_BRIDGE_MEMBERS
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
      .filter((bridge) => bridge.inflowTransactionIds.length),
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
