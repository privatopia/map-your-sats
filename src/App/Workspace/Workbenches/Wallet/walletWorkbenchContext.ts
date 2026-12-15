import type { Wallet } from '../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import type { WalletPresentation } from '../../../../Core/Workspace/view';
import type { WorkspaceOperation } from '../../useWorkspaceOperation';
import type { WalletDiscovery } from './useWalletActivity';
import type { LiquidWalletsController } from '../../Wallets/useLiquidWallets';
import type { WalletKindsController } from '../../Wallets/useWalletKinds';

import type { WalletUtxoRecord } from '../../../../Core/Workspace/Wallets/walletRecords';

/**
 * Context every wallet surface shares: the loaded workspace, capability flags
 * and the handoffs back to the other workbenches.
 *
 * Panels declare the slice they read from this contract rather than from the
 * workbench component, so composition stays one-directional.
 */
export interface WalletWorkbenchContext {
  active: boolean;
  operation?: WorkspaceOperation;
  /** Disposable presentation using real loaded rows, with all background work inactive. */
  tourPreview?: {
    tab: 'review' | 'sources' | 'transactions' | 'counterparties';
  };
  workspace: Workspace;
  wallet?: Wallet;
  canLoadChainData: boolean;
  busy: boolean;
  chainDataDisabledReason?: string;
  /** Hosted, not connected: Refresh asks for consent instead of staying disabled. */
  chainConsentNeeded?: boolean;
  /** Missing chain data is expected (hosted and not connected, or the demo), not a failure. */
  chainDataOffline?: boolean;
  updateEvidence: (id: string, update: (current: Workspace) => Workspace, undo?: boolean) => void;
  onSelectWallet: (id: string) => void;
  onAddWallet: () => void;
  onEditWallet?: (id: string) => void;
  onExchangeLabels?: (direction: 'import' | 'export') => void;
  onChange: (update: (workspace: Workspace) => Workspace, group?: string) => void;
  onRefresh: () => void;
  onRefreshAddressBalance?: (address: string) => void;
  onPresentationChange?: (
    walletId: string,
    update: (current: WalletPresentation) => WalletPresentation,
  ) => void;
  refresh?: WalletDiscovery['refresh'];
  discovery?: Pick<
    WalletDiscovery,
    | 'gapLimit'
    | 'setGapLimit'
    | 'addressesPerBranch'
    | 'setAddressesPerBranch'
    | 'monitorActivity'
    | 'setMonitorActivity'
    | 'refreshIntervalSeconds'
    | 'setRefreshIntervalSeconds'
  >;
  onShowInGraph: (nodeId: string, utxo?: WalletUtxoRecord) => void;
  /** Opens any address, including one outside imported wallets, in the Transaction view. */
  onShowAddress?: (address: string) => void;
  onIsolateInGraph: (nodeId: string, utxo?: WalletUtxoRecord) => void;
  onShowSelection: (ids: string[], isolate: boolean) => void;
  onInspect: (nodeId: string, utxo?: WalletUtxoRecord) => void;
  /** The workspace's Liquid wallets, listed beside the Bitcoin wallets. */
  liquid?: LiquidWalletsController;
  /** The workspace's multisig and address-list wallets, listed beside the others. */
  walletKinds?: WalletKindsController;
}
