// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
/**
 * Auto-trace algorithms for the transaction graph.
 *
 * Standalone async functions extracted from useGraphExpansion.
 * They accept callback/accessor parameters instead of directly using React state.
 */

import type { MempoolTransaction, MempoolOutspend } from '../api/types';
import type { GraphNode, GraphExpansionFetcher, GraphAction } from './graph-reducer';
import { isSpenderUnknown } from './outspends';
import { analysis } from '../../analysisStubs';

// ─── Types for callers ─────────────────────────────────────────────────

export interface AutoTraceProgress {
  hop: number;
  txid: string;
  /** Stable code (translated by the UI): change reason, "compound", "below-threshold", ... */
  reason: string;
  /** Percentage for "compound" (current probability) and "below-threshold" (the threshold). */
  percent?: number;
}

export interface AutoTraceCallbacks {
  /** Dispatch a graph action (ADD_NODE, SET_ERROR, etc.). */
  dispatch: (action: GraphAction) => void;
  /** Read current graph state without stale closures. */
  getState: () => { nodes: Map<string, GraphNode>; maxNodes: number };
  /** Report progress to the UI. */
  onProgress: (progress: AutoTraceProgress | null) => void;
  /** Signal start/end of tracing. */
  onTracingChange: (tracing: boolean) => void;
}

// ─── Shared hop step ───────────────────────────────────────────────────

/**
 * Why a hop could not advance: unspent output, a spender that could not be determined (missing
 * evidence, not unspent), fetch failure (SET_ERROR sent), or abort.
 */
type HopStop = 'unspent' | 'spender-unknown' | 'fetch-failed' | 'aborted';

/**
 * Follow `currentTxid:outputIndex` one hop forward: find the spending tx via
 * outspends, fetch it, add it to the graph at `depth`, and pause briefly so
 * the UI shows the node appearing. Fetch failures dispatch SET_ERROR.
 */
async function advanceHop(
  client: GraphExpansionFetcher,
  currentTxid: string,
  outputIndex: number,
  depth: number,
  signal: AbortSignal,
  dispatch: (action: GraphAction) => void,
  label: string,
): Promise<{ childTxid: string; childTx: MempoolTransaction } | { stop: HopStop }> {
  let outspends: MempoolOutspend[];
  try {
    outspends = await client.getTxOutspends(currentTxid);
  } catch {
    dispatch({
      type: 'SET_ERROR',
      txid: currentTxid,
      error: `${label}: failed to fetch outspends`,
    });
    return { stop: 'fetch-failed' };
  }
  if (signal.aborted) return { stop: 'aborted' };

  const os = outspends[outputIndex];
  if (!os || isSpenderUnknown(os)) return { stop: 'spender-unknown' };
  if (!os.spent) return { stop: 'unspent' };
  if (!os.txid) return { stop: 'spender-unknown' };
  const childTxid = os.txid;

  // Always fetch the child tx fresh (don't rely on stale graph state)
  let childTx: MempoolTransaction;
  try {
    childTx = await client.getTransaction(childTxid);
  } catch (err) {
    dispatch({
      type: 'SET_ERROR',
      txid: childTxid,
      error: `${label}: ${err instanceof Error ? err.message : 'fetch failed'}`,
    });
    return { stop: 'fetch-failed' };
  }
  if (signal.aborted) return { stop: 'aborted' };

  dispatch({
    type: 'ADD_NODE',
    node: {
      txid: childTxid,
      tx: childTx,
      depth,
      parentEdge: { fromTxid: currentTxid, outputIndex },
    },
  });
  await new Promise((r) => setTimeout(r, 80));
  if (signal.aborted) return { stop: 'aborted' };
  return { childTxid, childTx };
}

// ─── Auto-trace (peel chain following) ─────────────────────────────────

/**
 * Auto-trace forward from a specific output, following the output chosen by
 * analysis.identifyChangeOutput at each hop (peel chain following). With the
 * vendored stub this follows single-spendable-output chains only.
 * Resolves with why the trace stopped (null when aborted).
 */
export async function runAutoTrace(
  client: GraphExpansionFetcher,
  startTxid: string,
  startOutputIndex: number,
  maxHops: number,
  signal: AbortSignal,
  callbacks: AutoTraceCallbacks,
): Promise<string | null> {
  const { dispatch, getState, onProgress, onTracingChange } = callbacks;

  onTracingChange(true);
  onProgress({ hop: 0, txid: startTxid, reason: 'starting' });

  let currentTxid = startTxid;
  let currentOutputIndex = startOutputIndex;
  let currentDepth = getState().nodes.get(startTxid)?.depth ?? 0;
  let addedThisTrace = 0;
  let stopReason: string | null = 'max-hops';

  try {
    for (let hop = 0; hop < maxHops; hop++) {
      if (signal.aborted) {
        stopReason = null;
        break;
      }
      const state = getState();
      if (state.nodes.size + addedThisTrace >= state.maxNodes) {
        dispatch({
          type: 'SET_ERROR',
          txid: currentTxid,
          error: 'Auto-trace stopped: max nodes reached',
        });
        stopReason = 'max-nodes';
        break;
      }

      onProgress({ hop: hop + 1, txid: currentTxid, reason: 'expanding' });

      const step = await advanceHop(
        client,
        currentTxid,
        currentOutputIndex,
        currentDepth + 1,
        signal,
        dispatch,
        'Auto-trace',
      );
      if ('stop' in step) {
        if (step.stop === 'unspent' || step.stop === 'spender-unknown')
          onProgress({ hop: hop + 1, txid: currentTxid, reason: step.stop });
        stopReason = step.stop === 'aborted' ? null : step.stop;
        break;
      }
      const { childTxid, childTx } = step;
      currentDepth++;
      addedThisTrace++;

      // Analyze the freshly fetched tx directly (not from stale state)
      const changeResult = analysis.identifyChangeOutput(childTx);
      onProgress({ hop: hop + 1, txid: childTxid, reason: changeResult.reason });

      if (changeResult.changeOutputIndex === null) {
        // Terminal condition reached
        stopReason = changeResult.reason;
        break;
      }

      // Continue tracing from the change output
      currentTxid = childTxid;
      currentOutputIndex = changeResult.changeOutputIndex;
    }
  } finally {
    onTracingChange(false);
    onProgress(null);
  }
  return signal.aborted ? null : stopReason;
}
