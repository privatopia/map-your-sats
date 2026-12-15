import { useLayoutEffect, useMemo, useRef } from 'react';
import { fetchCurrentUtxo } from '../../../../../../Core/ChainData/utxoStatus';
import { useChainDataReads, useTransactionFetch } from '../../../../TransactionFetchProvider';
import type { Workspace } from '../../../../../../Core/Workspace/workspace';
import { useWorkspaceProvenance } from '../../../../useWorkspaceProvenance';
import { usePossibleOwnWallets } from '../../../../usePossibleOwnWallets';
import { blackBoxes } from '../../../../../../Core/Workspace/Trades/blackBoxes';
import { buildTradeLedger } from '../../../../../../Core/Workspace/Trades/ledger';
import { useColorTheme } from '../../../../../useColorTheme';
import { t, useLocale } from '../../../../../i18n';
import { formatLiquidAmount } from '../../../../Wallets/liquidFormat';
import { liquidGraphLane, liquidLanes } from './liquidLanes';
import { usePrivacyMode, usePrivate } from '../../../../../privacyMode';
import { ShownSnapshot } from '../../../../shownSnapshot';
import { createChaingraphFetcher, explorerCacheFor } from './chaingraphFetcher';
import { createProvenanceStyleProvider, provenanceVersion } from './provenanceStyleProvider';
import {
  bitcoinWalletViews,
  hasBitcoinWallets,
} from '../../../../../../Core/Workspace/Wallets/walletViews';

/** Explorer data from the user's own node and styling from the shared provenance snapshot. */
export function useExplorerDataSources(
  // Structural, so the workspace controller can compose the explorer without an import cycle.
  workspaceController: {
    activeWorkspace?: Workspace;
    shownWorkbench?: string;
    /** The node can be asked for chain data: connected, this network served, not a demo. */
    canLoadChainData?: boolean;
  },
) {
  const workspace = workspaceController.activeWorkspace;
  // Flow stays mounted behind other workbenches; its provenance colours keep the last shown
  // snapshot there instead of deriving provenance again for every accepted edit.
  const shown = (workspaceController.shownWorkbench ?? 'graph') === 'graph';
  const provenanceGate = useMemo(() => new ShownSnapshot<Workspace | undefined>(), []);
  const provenanceWorkspace = useMemo(
    () => provenanceGate.pass(workspace, shown),
    [provenanceGate, workspace, shown],
  );
  const network = workspace?.network;
  const transactions = workspace?.chainData.transactions;
  const hasTransactions = !!transactions;
  // The fetcher reads the latest loaded transactions here, so accepted chain data (an import,
  // a refresh) does not replace it and abort the explorer's in-flight loads.
  const latest = useRef<{ network: typeof network; transactions: typeof transactions }>({
    network,
    transactions,
  });
  useLayoutEffect(() => {
    latest.current = { network, transactions };
  }, [network, transactions]);
  const visibleTransaction = useTransactionFetch('visible');
  const backgroundTransaction = useTransactionFetch('background');
  const reads = useChainDataReads();
  // One cache per session and network; the read surface changes identity with the session.
  const cache = useMemo(
    () => (network ? explorerCacheFor(reads, network) : undefined),
    [network, reads],
  );
  // Only a missing backend counts as offline; an operation in progress does not.
  const online = workspaceController.canLoadChainData ?? true;
  const fetcher = useMemo(() => {
    if (!network || !hasTransactions || !cache) return undefined;
    return createChaingraphFetcher({
      network,
      cache,
      online,
      getWorkspace: () => {
        const current = latest.current;
        return current.network && current.transactions
          ? { network: current.network, chainData: { transactions: current.transactions } }
          : undefined;
      },
      reads: reads && {
        transaction: (id, signal, priority) =>
          (priority === 'background' ? backgroundTransaction : visibleTransaction)(
            network,
            id,
            signal,
          ),
        spending: reads.spending,
        addressHistory: reads.addressHistory,
        currentUtxo: (txid, vout, expected, signal) =>
          fetchCurrentUtxo(network, txid, vout, expected, signal),
      },
    });
  }, [network, hasTransactions, cache, reads, visibleTransaction, backgroundTransaction, online]);
  const provenance = useWorkspaceProvenance(provenanceWorkspace, true);
  // Undecided possible own wallets show in the "?" rows of the In and Out bands
  const possible = usePossibleOwnWallets(
    provenanceWorkspace,
    !!provenanceWorkspace && hasBitcoinWallets(provenanceWorkspace.wallets),
  );
  const theme = useColorTheme();
  // Lane names, chip names and edge titles are written in the current language.
  const locale = useLocale();
  // Privacy mode hides the names in edge titles; switching it restyles too.
  const privacy = usePrivacyMode();
  const mask = usePrivate();
  // Node headlines use the labels of the same shown snapshot as the provenance colours.
  const entityAnnotations = provenanceWorkspace?.annotations.entities;
  // Timeline lanes follow the wallets and confirmed unknown wallets of the same snapshot.
  const walletLists = provenanceWorkspace?.wallets;
  const wallets = useMemo(
    () => (walletLists ? bitcoinWalletViews(walletLists) : undefined),
    [walletLists],
  );
  const ownWallets = provenanceWorkspace?.annotations.ownWallets;
  // The user's own accounts outside the chain, one black box lane each
  const boxes = useMemo(
    () =>
      provenanceWorkspace && provenance
        ? blackBoxes(
            provenanceWorkspace,
            buildTradeLedger(provenanceWorkspace, provenance).rows,
            provenance,
          )
        : undefined,
    [provenanceWorkspace, provenance],
  );
  // Liquid wallets, one lane each with their stablecoin balances in its name.
  const liquid = useMemo(
    () => (provenanceWorkspace ? liquidLanes(provenanceWorkspace) : []),
    [provenanceWorkspace],
  );
  const liquidNetwork = provenanceWorkspace?.chainData.liquid?.network;
  const liquidGraphLanes = useMemo(
    () =>
      liquidNetwork
        ? liquid.map((lane) =>
            liquidGraphLane(lane, liquidNetwork, {
              kind: t('Liquid wallet'),
              stable: (amount, ticker, precision) =>
                mask(`${formatLiquidAmount(amount, precision, locale)} ${ticker}`),
            }),
          )
        : [],
    // The language and privacy mode change the names.
    [liquid, liquidNetwork, locale, mask],
  );
  const styleProvider = useMemo(
    () =>
      provenance
        ? createProvenanceStyleProvider(provenance, {
            // Unique per snapshot, labels, language and privacy mode, so switching either restyles.
            version:
              provenanceVersion(provenance, entityAnnotations) * 4 +
              (locale === 'de' ? 1 : 0) +
              (privacy ? 2 : 0),
            theme,
            transactionLabel: (txid) => entityAnnotations?.[`tx:${txid}`]?.label,
            wallets,
            ownWallets,
            possible,
            boxes,
            liquid: liquidGraphLanes,
            mask,
          })
        : undefined,
    [
      provenance,
      theme,
      locale,
      privacy,
      mask,
      entityAnnotations,
      wallets,
      ownWallets,
      possible,
      boxes,
      liquidGraphLanes,
    ],
  );
  // Transactions the explorer has read this session, for adding one to the workspace.
  const cachedTransaction = useMemo(
    () => (cache ? (txid: string) => cache.peek(txid) : undefined),
    [cache],
  );
  return useMemo(
    () => ({ fetcher, styleProvider, cachedTransaction, boxes, liquid }),
    [fetcher, styleProvider, cachedTransaction, boxes, liquid],
  );
}
