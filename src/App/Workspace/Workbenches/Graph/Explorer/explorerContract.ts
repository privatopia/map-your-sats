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

/** A horizontal lane of the timeline layout, usually one wallet. */
export interface GraphLane {
  /** Stable id, as returned by `laneOf`. */
  id: string;
  /** Name shown at the lane's left edge. */
  label: string;
  /** `#rrggbb` mark colour of the lane. */
  color: string;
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
  /** Bump to re-render when provenance data changes. */
  version?: number;
}
