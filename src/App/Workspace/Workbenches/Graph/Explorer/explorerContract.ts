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
 * One entry per output, index-aligned with vout.
 * Missing evidence is never unspent: `unknown: true` means the spender could not be determined
 * (no spender index, partial Electrum fallback). In that case `spent` is false but must not be
 * presented as "unspent".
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
  getTxOutspends(txid: string, signal?: AbortSignal): Promise<GraphOutspend[]>;
  /** Optional fallback and address lookups. */
  getAddressTxs?(address: string, maxPages?: number): Promise<GraphTx[]>;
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

export interface GraphLegendEntry {
  label: string;
  color: string;
  dash?: string;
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
  nodeLabel?(node: { txid: string; tx: GraphTx }): string | undefined;
  legend?: GraphLegendEntry[];
  /** Bump to re-render when provenance data changes. */
  version?: number;
}
