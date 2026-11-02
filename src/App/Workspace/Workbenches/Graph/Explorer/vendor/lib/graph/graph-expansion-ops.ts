// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
/**
 * Graph expansion operations: expand backward (input) and forward (output).
 *
 * Pure async functions extracted from useGraphExpansion to reduce hook size.
 * They accept accessor callbacks instead of directly using React refs/state.
 */

import type { MempoolTransaction, MempoolOutspend } from '../api/types';
import type { GraphNode, GraphExpansionFetcher, GraphAction } from './graph-reducer';
import { isSpenderUnknown } from './outspends';

/** Minimal accessors that expansion operations need from the hook. */
export interface ExpansionContext {
  dispatch: (action: GraphAction) => void;
  getNodes: () => Map<string, GraphNode>;
  getMaxNodes: () => number;
  getFetcher: () => GraphExpansionFetcher | null;
}

/**
 * Address-based fallback to find a child tx spending a specific output.
 * Scans the output address's transaction history for one that references our txid:vout.
 */
async function findChildViaAddress(
  client: GraphExpansionFetcher,
  tx: MempoolTransaction,
  currentTxid: string,
  outputIndex: number,
  existingNodes: Map<string, GraphNode>,
): Promise<{ childTx: MempoolTransaction; outputIdx: number } | null> {
  if (!client.getAddressTxs) return null;

  const vout = tx.vout;
  for (let offset = 0; offset < vout.length; offset++) {
    const oi = (outputIndex + offset) % vout.length;
    const out = vout[oi];
    const addr = out?.scriptpubkey_address;
    if (!out || !addr || out.value === 0) continue;

    const addrTxs = await client.getAddressTxs(addr);
    for (const atx of addrTxs) {
      if (atx.txid === currentTxid) continue;
      if (existingNodes.has(atx.txid)) continue;
      const spendsOur = atx.vin.some((v) => v.txid === currentTxid && v.vout === oi);
      if (spendsOur) return { childTx: atx, outputIdx: oi };
    }
  }
  return null;
}

/** Look up the fetcher and the node to expand, dispatching SET_ERROR when either is missing. */
function resolveExpansion(
  ctx: ExpansionContext,
  txid: string,
): { client: GraphExpansionFetcher; nodes: Map<string, GraphNode>; node: GraphNode } | null {
  const client = ctx.getFetcher();
  if (!client) {
    ctx.dispatch({ type: 'SET_ERROR', txid, error: 'No API client available' });
    return null;
  }
  const nodes = ctx.getNodes();
  const node = nodes.get(txid);
  if (!node) {
    ctx.dispatch({ type: 'SET_ERROR', txid, error: 'Transaction not found in graph' });
    return null;
  }
  return { client, nodes, node };
}

/** Expand backward: fetch the parent tx that created the given input. */
export async function expandInputOp(
  ctx: ExpansionContext,
  currentTxid: string,
  inputIndex: number,
): Promise<void> {
  const resolved = resolveExpansion(ctx, currentTxid);
  if (!resolved) return;
  const { client, nodes, node } = resolved;

  const vin = node.tx.vin[inputIndex];
  if (!vin || vin.is_coinbase) return;

  const parentTxid = vin.txid;
  if (nodes.has(parentTxid)) return; // already in graph
  if (nodes.size >= ctx.getMaxNodes()) {
    ctx.dispatch({ type: 'SET_ERROR', txid: currentTxid, error: 'Maximum nodes reached' });
    return;
  }

  ctx.dispatch({ type: 'SET_LOADING', txid: parentTxid, loading: true });

  try {
    const parentTx = await client.getTransaction(parentTxid);
    ctx.dispatch({
      type: 'ADD_NODE',
      node: {
        txid: parentTxid,
        tx: parentTx,
        depth: node.depth - 1,
        childEdge: { toTxid: currentTxid, inputIndex },
      },
    });
  } catch (err) {
    ctx.dispatch({
      type: 'SET_ERROR',
      txid: parentTxid,
      error: err instanceof Error ? err.message : 'Failed to fetch',
    });
  } finally {
    ctx.dispatch({ type: 'SET_LOADING', txid: parentTxid, loading: false });
  }
}

/**
 * Expand forward: fetch the child tx that spends the given output.
 * Scans all outputs starting from the hint index to find an expandable one.
 * Falls back to address-based lookup if outspends endpoint is unavailable.
 */
export async function expandOutputOp(
  ctx: ExpansionContext,
  currentTxid: string,
  outputIndex: number,
): Promise<void> {
  const resolved = resolveExpansion(ctx, currentTxid);
  if (!resolved) return;
  const { client, nodes, node } = resolved;
  if (nodes.size >= ctx.getMaxNodes()) {
    ctx.dispatch({ type: 'SET_ERROR', txid: `${currentTxid}:out`, error: 'Maximum nodes reached' });
    return;
  }

  const loadKey = `${currentTxid}:out`;
  ctx.dispatch({ type: 'SET_LOADING', txid: loadKey, loading: true });

  try {
    let outspends: MempoolOutspend[] = [];
    let outspendsFailed = false;
    try {
      outspends = await client.getTxOutspends(currentTxid);
    } catch {
      outspendsFailed = true;
    }

    // Try outspends first (fast path). An unknown spender (or a spent output without a
    // spender txid) is missing evidence, so the address fallback gets a chance at it.
    const total = outspends.length;
    // A short array leaves the remaining outputs unknown.
    const anyUnknown =
      outspends.length < node.tx.vout.length || outspends.some((os) => isSpenderUnknown(os));
    const needsFallback = outspendsFailed || total === 0 || anyUnknown;

    if (!needsFallback) {
      for (let offset = 0; offset < total; offset++) {
        const oi = (outputIndex + offset) % total;
        const os = outspends[oi];
        if (!os?.spent || !os.txid) continue;
        if (ctx.getNodes().has(os.txid)) continue;

        const childTx = await client.getTransaction(os.txid);
        ctx.dispatch({
          type: 'ADD_NODE',
          node: {
            txid: os.txid,
            tx: childTx,
            depth: node.depth + 1,
            parentEdge: { fromTxid: currentTxid, outputIndex: oi },
          },
        });
        return;
      }

      // Outspends worked but no expandable output found
      const allUnspent = outspends.every((os) => !os.spent);
      ctx.dispatch({
        type: 'SET_ERROR',
        txid: loadKey,
        error: allUnspent ? 'Output not yet spent' : 'All spent outputs already in graph',
      });
      return;
    }

    // Unknown spenders: take a known spender first, so evidence that exists is not skipped
    if (!outspendsFailed) {
      for (let offset = 0; offset < total; offset++) {
        const oi = (outputIndex + offset) % total;
        const os = outspends[oi];
        if (!os?.spent || !os.txid || os.unknown) continue;
        if (ctx.getNodes().has(os.txid)) continue;
        const childTx = await client.getTransaction(os.txid);
        ctx.dispatch({
          type: 'ADD_NODE',
          node: {
            txid: os.txid,
            tx: childTx,
            depth: node.depth + 1,
            parentEdge: { fromTxid: currentTxid, outputIndex: oi },
          },
        });
        return;
      }
    }

    // Fallback: use address-based lookup
    if (client.getAddressTxs) {
      const result = await findChildViaAddress(
        client,
        node.tx,
        currentTxid,
        outputIndex,
        ctx.getNodes(),
      );
      if (result) {
        ctx.dispatch({
          type: 'ADD_NODE',
          node: {
            txid: result.childTx.txid,
            tx: result.childTx,
            depth: node.depth + 1,
            parentEdge: { fromTxid: currentTxid, outputIndex: result.outputIdx },
          },
        });
        return;
      }
    }

    // Neither outspends nor address fallback found a child. With unknown spenders nothing
    // proves the output is unspent, so the message says so and expansion can be retried.
    ctx.dispatch({
      type: 'SET_ERROR',
      txid: loadKey,
      error: outspendsFailed
        ? 'Spender unknown: spend status could not be loaded'
        : anyUnknown
          ? 'Spender unknown'
          : 'Output not yet spent',
    });
  } catch (err) {
    ctx.dispatch({
      type: 'SET_ERROR',
      txid: loadKey,
      error: err instanceof Error ? err.message : 'Failed to fetch',
    });
  } finally {
    ctx.dispatch({ type: 'SET_LOADING', txid: loadKey, loading: false });
  }
}
