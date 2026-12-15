// Shared contract between the vendored transaction graph explorer (./vendor, adapted from
// am-i-exposed, MIT) and chaingraph. The explorer only ever sees these shapes; all chain data
// arrives through a GraphExpansionFetcher backed by the user's own node, and all provenance
// styling arrives through a GraphStyleProvider.

/** Mempool-style transaction as the explorer expects it. Values are integer sats. */
export interface GraphTx {
  txid: string;
  version: number;
  locktime: number;
  size: number;
  weight: number;
  /** Sats. 0 when unknown (see feeKnown). */
  fee: number;
  /** False when the fee could not be derived (missing prevouts, coinbase, unconfirmed data). */
  feeKnown: boolean;
  vin: GraphVin[];
  vout: GraphVout[];
  status: GraphTxStatus;
}

export interface GraphPrevout {
  scriptpubkey: string;
  scriptpubkey_asm: string;
  /** Mempool script-type names: p2pkh, p2sh, v0_p2wpkh, v0_p2wsh, v1_p2tr, op_return, unknown. */
  scriptpubkey_type: string;
  scriptpubkey_address: string;
  /** Sats. */
  value: number;
}

export interface GraphVin {
  txid: string;
  vout: number;
  /** null when the previous output is not known locally. */
  prevout: GraphPrevout | null;
  scriptsig: string;
  scriptsig_asm: string;
  witness?: string[];
  is_coinbase: boolean;
  sequence: number;
}

export interface GraphVout {
  scriptpubkey: string;
  scriptpubkey_asm: string;
  scriptpubkey_type: string;
  scriptpubkey_address?: string;
  /** Sats. */
  value: number;
}

export interface GraphTxStatus {
  confirmed: boolean;
  block_height?: number;
  block_hash?: string;
  block_time?: number;
}

/**
 * Spend status of one output. Missing evidence is never unspent:
 *
 * - `{ spent: false }` (no `unknown`): positive evidence that the output is unspent, such as a
 *   current UTXO-set check, or an output that can never be spent (OP_RETURN).
 * - `{ spent: true, txid, vin }`: spent by a known transaction.
 * - `{ spent: true, unknown: true }` without `txid`: spent, spender unknown. Use it when the
 *   output is known to be gone from the UTXO set but no spender has been found. A `spent: true`
 *   entry without `txid` means the same, with or without the flag.
 * - `{ spent: false, unknown: true }`: the spend status could not be determined (no spender
 *   index, partial Electrum fallback, failed lookup). `spent` is false here only for shape
 *   compatibility; it must never be presented as unspent.
 */
export interface GraphOutspend {
  spent: boolean;
  unknown?: boolean;
  txid?: string;
  vin?: number;
  status?: GraphTxStatus;
}

export interface GraphExpansionFetcher {
  getTransaction(txid: string, signal?: AbortSignal): Promise<GraphTx>;
  /**
   * One entry per output, index-aligned with `vout`. An array shorter than `vout` is allowed:
   * every missing entry means the spend status is unknown, never unspent.
   */
  getTxOutspends(txid: string, signal?: AbortSignal): Promise<GraphOutspend[]>;
  /** Optional address history, newest first, used as a fallback and for Find connection. */
  getAddressTxs?(address: string, maxPages?: number, signal?: AbortSignal): Promise<GraphTx[]>;
  /**
   * False when the node cannot be asked for anything (offline, no backend for this network, a
   * browser-only build): following coins then works only to transactions known locally.
   * Undefined counts as true.
   */
  readonly online?: boolean;
  /** Whether `getTransaction(txid)` can answer without the node. */
  hasLocal?(txid: string): boolean;
  /** The spender of an output known without the node, if exactly one is. */
  localSpender?(txid: string, vout: number): string | undefined;
}

export type ProvenanceEdgeClass =
  'kyc' | 'nokyc' | 'mixed' | 'partial' | 'unknown' | 'outside' | 'none';

export interface GraphEdgeStyleInput {
  fromTxid: string;
  toTxid: string;
  /** Output indices of fromTx that are spent by toTx. */
  outputIndices: number[];
  fromTx: GraphTx;
  toTx: GraphTx;
}

export interface GraphEdgeStyle {
  color: string;
  width: number;
  dash: string;
  opacity: number;
  /** Tooltip text, e.g. "noKYC: Joe (P2P)". */
  title: string;
}

export interface GraphNodeStyle {
  stroke: string;
  fill: string;
  aura: string;
}

export interface GraphBadge {
  label: string;
  color: string;
}

/**
 * Something about a transaction the user should look at, drawn as a round marker in the node's
 * top-right corner. A question is information the user can add ("?"); a warning is something
 * that happened to the coins ("!").
 */
export interface GraphAttention {
  kind: 'question' | 'warning';
  /** Accessible name of the marker, e.g. "Needs information: who sent this?". */
  label: string;
}

export interface GraphLegendEntry {
  label: string;
  color: string;
  dash?: string;
  /** Line width of the swatch; defaults to 2. */
  width?: number;
  /** Shows the entry as a node badge with this text instead of a line. */
  badge?: string;
  /** Heading the entry is listed under; entries without one share the first heading. */
  group?: string;
}

/**
 * Lane groups of the timeline, top to bottom: own accounts the chain cannot see into (exchange,
 * Lightning or Liquid accounts), the user's wallets, then wallets the user confirmed as their own
 * without knowing them as a workspace wallet. Lanes without a group count as `wallet`.
 */
export const GRAPH_LANE_GROUPS = ['account', 'wallet', 'unknown-wallet'] as const;
export type GraphLaneGroup = (typeof GRAPH_LANE_GROUPS)[number];

/** A horizontal lane of the timeline layout, usually one wallet. */
export interface GraphLane {
  /** Stable id, as returned by `laneOf`. */
  id: string;
  /** Name shown at the lane's left edge. */
  label: string;
  /** `#rrggbb` mark colour of the lane. */
  color: string;
  /** Lane group; lanes keep their order within a group. */
  group?: GraphLaneGroup;
  /** Current balance, only when every coin of the lane has a known spend status. */
  balanceSats?: number;
  /**
   * An own account the chain cannot see into (exchange, Lightning, Liquid, ecash, custodial):
   * a "black box" lane. It holds no transactions; it draws its balance over time, and edges
   * join it to the wallet transactions of its deposits and withdrawals.
   */
  box?: GraphBox;
}

export type GraphBoxKind =
  'exchange' | 'lightning' | 'liquid' | 'ecash' | 'custodial' | 'other-asset';

/** A change of a black box's balance. */
export interface GraphBoxEvent {
  /** Milliseconds since the epoch; absent when unplaced (unconfirmed). */
  time?: number;
  /** `in` crosses into the account, `out` leaves it, `inside` stays inside it. */
  direction: 'in' | 'out' | 'inside';
  /** Signed change of the balance. */
  sats: number;
  /** Balance right after the event. */
  balanceSats: number;
  /** The wallet transaction that paid in or received the withdrawal. */
  txid?: string;
}

export interface GraphBox {
  kind: GraphBoxKind;
  /** The kind in words, e.g. "Lightning". */
  kindName: string;
  inSats: number;
  outSats: number;
  netSats: number;
  spentInsideSats: number;
  receivedInsideSats: number;
  balanceSats: number;
  /** Some movement is missing or unknown, so the balance may be wrong. */
  incomplete: boolean;
  /** In time order; unplaced ones last. */
  events: readonly GraphBoxEvent[];
  /** Payments from this account to another own account's lane (version 11: confirmed
   * Lightning transfers), drawn as an edge between the two lanes when both are shown. */
  transfers?: readonly GraphBoxTransfer[];
}

/** A payment from one black box lane to another. */
export interface GraphBoxTransfer {
  /** The receiving lane's id. */
  toLaneId: string;
  /** Milliseconds since the epoch. */
  time: number;
  /** Amount moved, when known. */
  sats?: number;
}

/**
 * An own output with positive evidence that it is unspent now (a coin check listed it), drawn as
 * a small coin to the right of its transaction. Outputs whose spend status is unknown are never
 * open ends.
 */
export interface GraphOpenEnd {
  vout: number;
  amountSats: number;
  /** `#rrggbb` colour of the coin's class. */
  color: string;
}

/**
 * Where a wallet transaction's coins came from (a source) or went (a destination), drawn on the
 * timeline as a compact chip in the In band above the lanes or the Out band below them. A chip
 * is not a transaction: it names a counterparty, or asks for one.
 */
export interface GraphEndpoint {
  /** Stable within one provider snapshot. */
  id: string;
  /** Counterparty or recipient name; ignored for unknown endpoints, which show a "?". */
  label: string;
  /** The label is a name from the workspace rather than English copy; privacy mode hides it. */
  named?: boolean;
  /** Class of the coins that arrived (sources) or left (destinations). */
  status: ProvenanceEdgeClass;
  /** `#rrggbb` mark colour of that class. */
  color: string;
  amountSats: number;
  /** No sender or recipient is known yet: the chip sits in the "? Unknown" row of its band. */
  unknown: boolean;
  /** Counterparty id; endpoints of one counterparty at one time are grouped. */
  counterpartyId?: string;
  /**
   * An unconfirmed suggestion that the other end is a wallet of the user's own. Shown in the
   * "?" row with its own look; `confidence` is plain wording such as "Very likely".
   */
  suggestion?: { id: string; confidence: string };
  /**
   * The two ends of one movement share a link id: a destination of one transaction and a source
   * of a later one. When both ends are shown, a `swap` link replaces both chips with a connector
   * between the two transactions labelled `label` (for example "Boltz"); an `own-wallet` link
   * keeps both chips and joins them with a dotted path.
   */
  link?: { id: string; kind: 'swap' | 'own-wallet'; label: string };
}

export interface GraphEndpoints {
  sources: readonly GraphEndpoint[];
  destinations: readonly GraphEndpoint[];
}

/** Inputs and outputs of a transaction that belong to the user, listed first in an open box. */
export interface GraphOwnPorts {
  inputs: readonly number[];
  outputs: readonly number[];
}

/** Saved workspace records drawn alongside observed transactions in Compact. */
export type VenueSection = 'in' | 'out' | 'activity';

/**
 * `detail`, `question` and link labels are English copy that the renderer translates, each
 * " · " part on its own, filling `{name}` placeholders from `detailValues` (whose text values
 * are translated too). A `label` is a name or an address, translated only with `translateLabel`.
 */
export interface CompactRecords {
  focusRecord?: string;
  nodes: {
    id: string;
    kind: 'account' | 'booking' | 'address' | 'wallet' | 'endpoint' | 'transaction';
    venue?: { id: string; section: VenueSection };
    endpointName?: string;
    movementId?: string;
    column?: number;
    chainTxid?: string;
    /** The user confirmed the address, or it belongs to an imported wallet. A `color` marks the
     * imported wallet; a confirmed address outside one stays plain. */
    mine?: boolean;
    ownershipLabel?: string;
    contextPosition?: { col: number; row: number };
    /** Observed context the user has not confirmed as theirs, drawn muted. */
    unconfirmed?: boolean;
    /** The address this record lets the user confirm or reject directly, outside imported wallets. */
    ownershipChoice?: { address: string; status?: 'confirmed' | 'rejected' };
    question?: string;
    balanceAt?: string;
    occurredAt?: string;
    label: string;
    /** The label is English copy, such as a booking kind, rather than a name. It applies to an
     * `endpointName` equal to the label too. */
    translateLabel?: boolean;
    /** The label is copy already in the current language, such as a swap service, rather than a
     * name, so privacy mode keeps it. */
    copyLabel?: boolean;
    detail: string;
    detailValues?: Record<string, string | number>;
    sats?: number;
    color?: string;
    laneId?: string;
    bookingId?: string;
    reference?: string;
    note?: string;
    bookmarked?: boolean;
  }[];
  links: {
    from: string;
    to: string;
    label: string;
    flow?: boolean;
    path?: 'chain' | 'statement' | 'anchor';
    steps?: { outpoint: string; txid: string; sats?: number }[];
    bookingFlow?: 'in' | 'out';
  }[];
}

/** Injected styling. Anything returned overrides the explorer's own colouring. */
export interface GraphStyleProvider {
  edgeStyle?(edge: GraphEdgeStyleInput): Partial<GraphEdgeStyle> | undefined;
  nodeStyle?(node: {
    txid: string;
    tx: GraphTx;
    isRoot: boolean;
  }): Partial<GraphNodeStyle> | undefined;
  nodeBadges?(node: { txid: string; tx: GraphTx }): GraphBadge[];
  /** Counterparty or source name, shown inside the node. */
  nodeLabel?(node: { txid: string; tx: GraphTx }): string | undefined;
  /** The user's own name for the transaction: the node headline, with the txid beneath it. */
  nodeTitle?(node: { txid: string; tx: GraphTx }): string | undefined;
  /** Markers on the node: at most one per kind is drawn, questions on the corner. */
  nodeAttention?(node: { txid: string; tx: GraphTx }): GraphAttention[];
  legend?: GraphLegendEntry[];
  /** Timeline lanes, top to bottom. Only lanes with a shown transaction are drawn. */
  lanes?: GraphLane[];
  /**
   * The lane of a transaction, one of `lanes`. Undefined places it in an outside band: above the
   * lanes when its coins flow into a lane, below otherwise.
   */
  laneOf?(node: { txid: string; tx: GraphTx }): string | undefined;
  /** Sources and destinations of a wallet transaction, drawn as chips in the In and Out bands. */
  endpoints?(node: { txid: string; tx: GraphTx }): GraphEndpoints | undefined;
  /** Own outputs of a transaction known to be unspent now. */
  openEnds?(node: { txid: string; tx: GraphTx }): readonly GraphOpenEnd[] | undefined;
  /** The user's own inputs and outputs of a transaction, listed first in its open box. */
  ownPorts?(node: { txid: string; tx: GraphTx }): GraphOwnPorts | undefined;
  /** Bump to re-render when provenance data changes. */
  version?: number;
}
