import { useState } from 'react';
import type { Wallet } from '../../Core/Workspace/Wallets/wallets';
import { findWalletKind } from '../../Core/Workspace/Wallets/walletViews';
import type { AppState } from '../useAppState';

/** Which workspace dialog is open, and the target a wallet rename applies to. */
export interface WorkspaceDialogState {
  settingsOpen: boolean;
  openSettings: () => void;
  closeSettings: () => void;
  addWalletOpen: boolean;
  openAddWallet: () => void;
  closeAddWallet: () => void;
  /** Rename target, kept with its workspace so a stale one cannot apply elsewhere. */
  renameTarget: { workspaceId: string; walletId: string } | undefined;
  /** The wallet being renamed, of any Bitcoin kind, resolved against the loaded workspace. A
   * multisig or address-list wallet has no single key to show. */
  editingWallet: (Pick<Wallet, 'id' | 'name'> & { key?: string }) | undefined;
  openWalletRename: (workspaceId: string, walletId: string) => void;
  closeWalletRename: () => void;
  /** Closes everything that should not survive a workspace switch or lock. */
  closeAll: () => void;
}

export function useDialogState(w: AppState['activeWorkspace']): WorkspaceDialogState {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addWalletOpen, setAddWalletOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ workspaceId: string; walletId: string }>();
  const editingWallet =
    w?.id === renameTarget?.workspaceId
      ? (w?.wallets.definitions.find((item) => item.id === renameTarget?.walletId) ??
        (w && renameTarget && findWalletKind(w.wallets, renameTarget.walletId)?.wallet))
      : undefined;
  return {
    settingsOpen,
    openSettings: () => setSettingsOpen(true),
    closeSettings: () => setSettingsOpen(false),
    addWalletOpen,
    openAddWallet: () => setAddWalletOpen(true),
    closeAddWallet: () => setAddWalletOpen(false),
    renameTarget,
    editingWallet,
    openWalletRename: (workspaceId, walletId) => setRenameTarget({ workspaceId, walletId }),
    closeWalletRename: () => setRenameTarget(undefined),
    closeAll: () => {
      setSettingsOpen(false);
      setRenameTarget(undefined);
    },
  };
}
