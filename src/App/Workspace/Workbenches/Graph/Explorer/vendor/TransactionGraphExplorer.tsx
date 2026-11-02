// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
//
// Public entry of the vendored explorer. It owns the graph state (useGraphExpansion) and seeds the
// roots; all chain data comes from `fetcher` and all provenance styling from `styleProvider`.
import { useEffect, useRef, useState } from 'react';
import { GraphExplorer } from './components/viz/GraphExplorer';
import { useGraphExpansion } from './hooks/useGraphExpansion';
import { looksLikeAddress, type ExplorerNetwork } from './lib/network';
import { useTranslation } from './lib/i18n';
import type { GraphExpansionFetcher, GraphStyleProvider, GraphTx } from '../explorerContract';
import './explorer.css';

export interface TransactionGraphExplorerProps {
  /** Supplies every transaction and outspend the explorer shows. Keep it referentially stable. */
  fetcher: GraphExpansionFetcher;
  /**
   * Optional provenance styling for edges, nodes, badges, default node labels and the legend.
   * Bump `version` to re-render after its data changes.
   */
  styleProvider?: GraphStyleProvider;
  /** Network of the txids and addresses; used to check addresses typed into Find connection. */
  network: ExplorerNetwork;
  /**
   * Transactions to start from. One txid seeds a single root, several seed a multi-root graph.
   * When every new root is already in the graph, the graph is kept and a single root is opened
   * instead of rebuilding.
   */
  rootTxids: readonly string[];
  /** Bump to apply `rootTxids` again, for example to focus a root the user navigated away from. */
  rootRequest?: number;
  /** Called when the user opens a transaction node. */
  onSelectTx?: (txid: string) => void;
  /** Extra class on the explorer's root element. It fills its container's height. */
  className?: string;
}

type RootLoad = { key: string; status: 'loading' | 'ready' | 'failed' };

/**
 * Interactive, expandable transaction graph. Starts from `rootTxids` and fetches nothing else
 * until the user expands an input or output.
 */
export function TransactionGraphExplorer({
  fetcher,
  styleProvider,
  network,
  rootTxids,
  rootRequest,
  onSelectTx,
  className,
}: TransactionGraphExplorerProps) {
  const { t } = useTranslation();
  const graph = useGraphExpansion(fetcher);
  const { setRoot, setMultiRoot, expandNode } = graph;
  const rootKey = rootTxids.join(',');
  const [load, setLoad] = useState<RootLoad>({ key: '', status: 'loading' });
  // Read inside the effect only, so growing the graph does not re-apply the roots.
  const nodesRef = useRef(graph.nodes);
  useEffect(() => {
    nodesRef.current = graph.nodes;
  }, [graph.nodes]);
  const applied = useRef<{ key: string; request?: number }>({ key: '' });

  useEffect(() => {
    const txids = rootKey ? [...new Set(rootKey.split(','))] : [];
    if (txids.length === 0) return;
    const previous = applied.current;
    applied.current = { key: rootKey, request: rootRequest };
    // A new fetcher alone (fresher data) keeps the graph and its open node as they are.
    const requested =
      previous.key !== rootKey || (rootRequest !== undefined && previous.request !== rootRequest);
    const nodes = nodesRef.current;
    if (txids.every((txid) => nodes.has(txid))) {
      if (requested && txids.length === 1) void expandNode(txids[0]!);
      return;
    }
    const ac = new AbortController();
    Promise.all(txids.map((txid) => fetcher.getTransaction(txid, ac.signal))).then(
      (txs: GraphTx[]) => {
        if (ac.signal.aborted) return;
        if (txs.length === 1) setRoot(txs[0]!);
        else setMultiRoot(new Map(txs.map((tx) => [tx.txid, tx])));
        setLoad({ key: rootKey, status: 'ready' });
      },
      () => {
        if (!ac.signal.aborted) setLoad({ key: rootKey, status: 'failed' });
      },
    );
    return () => ac.abort();
  }, [fetcher, rootKey, rootRequest, setRoot, setMultiRoot, expandNode]);

  const rootsInGraph = !!rootKey && rootKey.split(',').every((txid) => graph.nodes.has(txid));
  const status = load.key === rootKey ? load.status : rootsInGraph ? 'ready' : 'loading';
  const isAddress = (address: string) => looksLikeAddress(address, network);

  if (!rootKey) return null;
  if (status === 'failed')
    return (
      <div className={`cgx-explorer cgx-explorer--message${className ? ` ${className}` : ''}`}>
        <p className="cgx-warn" role="alert">
          {t('graphExplorer.rootFailed', {
            defaultValue: 'The starting transactions could not be loaded, so the graph is empty.',
          })}
        </p>
      </div>
    );
  if (status === 'loading' || graph.nodes.size === 0)
    return (
      <div className={`cgx-explorer cgx-explorer--message${className ? ` ${className}` : ''}`}>
        <p className="cgx-muted" role="status">
          {t('graphExplorer.fetching', { defaultValue: 'Fetching transactions...' })}
        </p>
      </div>
    );

  return (
    <GraphExplorer
      graph={graph}
      styleProvider={styleProvider}
      isAddress={isAddress}
      onSelectTx={onSelectTx}
      onSetAsRoot={(txid) => {
        const node = graph.nodes.get(txid);
        if (node) setRoot(node.tx);
      }}
      className={className}
    />
  );
}
