import { CopyButton } from '../Controls/CopyButton';
import { Private } from '../Controls/Display/Private';
import { Modal } from '../Dialogs/Modal';
import { WorkspaceDetailsDialog } from './Dialogs/WorkspaceDetailsDialog';
import { WalletDialog } from './Wallets/Dialogs/WalletDialog';
import { WalletNameDialog } from './Wallets/Dialogs/WalletNameDialog';
import type { WorkspaceController } from './useWorkspace';
import { short } from '../../Core/Formatting';
import { parseExtendedPublicKey } from '../../Core/Bitcoin';
import { createWalletKeyIndex } from '../../Core/Workspace/Wallets/walletBulkImport';
import {
  deriveUncheckedWalletAddresses,
  sameWalletDerivation,
} from '../../Core/Workspace/Wallets/walletDerivation';
import { MAX_WORKSPACE_WALLET_ADDRESSES, type Wallet } from '../../Core/Workspace/Wallets/wallets';
import {
  bitcoinWalletAddressCount,
  renameBitcoinWallet,
} from '../../Core/Workspace/Wallets/walletKinds';
import { BUILD_MODE } from '../../buildMode';
import { chainConsentFor } from '../ChainConsent/chainConsent';
import type { Workspace } from '../../Core/Workspace/workspace';
import { LabelExchangeDialog } from './Annotations/LabelExchangeDialog';
import { ImportedNotesOffer, ImportedNotesReview } from './Annotations/ImportedNotesReview';

type Props = { workspace: WorkspaceController };

export function WorkspaceSettingsDialog({ workspace }: Props) {
  const { activeWorkspace } = workspace;
  if (!activeWorkspace || !workspace.dialogs.settingsOpen) return null;
  return (
    <WorkspaceDetailsDialog
      key={activeWorkspace.id}
      workspace={activeWorkspace}
      onClose={() => workspace.dialogs.closeSettings()}
      onSave={(name, description) =>
        workspace.edit(
          (current) =>
            current.name === name && current.description === description
              ? current
              : { ...current, name, description },
          true,
          'workspace-details',
        )
      }
    />
  );
}

export function WorkspaceLabelExchange({ workspace }: Props) {
  const { labelsInput, importLabelFile } = workspace.annotations;
  return (
    <>
      <input
        ref={labelsInput}
        type="file"
        accept=".jsonl,.json,.txt"
        hidden
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) await importLabelFile(file);
        }}
      />
      <LabelExchangeDialog workspace={workspace} />
      <ImportedNotesReview notes={workspace.annotations.importedNotes} />
      <ImportedNotesOffer notes={workspace.annotations.importedNotes} />
    </>
  );
}

export function EntityRemovalDialog({ workspace }: Props) {
  const { entityRemoval } = workspace;
  const { pending, plan: removalPlan } = entityRemoval;
  if (!pending || !removalPlan) return null;
  const title =
    workspace.activeWorkspace?.annotations.entities[removalPlan.nodeId]?.label ||
    (removalPlan.kind === 'transaction'
      ? short(removalPlan.nodeId.slice(3))
      : removalPlan.nodeId.slice(5));
  return (
    <Modal
      title={removalPlan.kind === 'transaction' ? 'Remove transaction?' : 'Stop watching address?'}
      onClose={() => entityRemoval.cancel()}
    >
      <p>
        <Private>{title}</Private>
      </p>
      <div className="selection-facts">
        <span>{removalPlan.kind === 'transaction' ? 'Transaction ID' : 'Address'}</span>
        <code className="mono wrap" style={{ userSelect: 'all', display: 'block' }}>
          <Private>{removalPlan.nodeId.slice(removalPlan.kind === 'transaction' ? 3 : 5)}</Private>
        </code>
        <CopyButton
          value={removalPlan.nodeId.slice(removalPlan.kind === 'transaction' ? 3 : 5)}
          label={
            removalPlan.kind === 'transaction'
              ? 'Copy transaction ID to remove'
              : 'Copy address to stop watching'
          }
        />
      </div>
      <p>
        {removalPlan.kind === 'transaction'
          ? 'Remove the cached transaction and its transaction/output annotations and tag memberships from this workspace. Unused input context is removed too; shared, independently added or annotated context is retained. Outputs referenced by retained transactions may remain as placeholders.'
          : 'Stop watching this address and clear its annotation and tag memberships. Loaded transaction data remains in the workspace.'}
      </p>
      <p>
        This removes {removalPlan.annotationCount} annotated{' '}
        {removalPlan.annotationCount === 1 ? 'entity' : 'entities'} and{' '}
        {removalPlan.tagMembershipCount} tag{' '}
        {removalPlan.tagMembershipCount === 1 ? 'membership' : 'memberships'} and{' '}
        {removalPlan.counterpartyLinkCount} counterparty associations. Tag and counterparty
        definitions remain. Undo can restore this change during the current session.
      </p>
      <div className="button-row">
        <button onClick={() => entityRemoval.cancel()}>Keep in workspace</button>
        <button
          className="danger"
          onClick={() => entityRemoval.confirm(pending.workspaceId, pending.nodeId)}
        >
          {removalPlan.kind === 'transaction' ? 'Remove transaction' : 'Stop watching address'}
        </button>
      </div>
    </Modal>
  );
}

export function WalletDialogs({ workspace }: Props) {
  const { activeWorkspace } = workspace;
  const { editingWallet } = workspace.dialogs;
  const { gapLimit } = workspace.wallet.discovery;
  // Without chain access no scan derives addresses, so derive the first ones on import. On the
  // hosted site that holds until the workspace is connected to a public server.
  const chainAccess =
    BUILD_MODE.chainAccess === 'self-hosted-backend' ||
    (BUILD_MODE.chainAccess === 'public-esplora' && !!chainConsentFor(activeWorkspace));
  const prepare = (wallet: Wallet, network: Workspace['network']): Wallet =>
    !chainAccess && !wallet.addresses.length
      ? { ...wallet, addresses: deriveUncheckedWalletAddresses(wallet, network, gapLimit) }
      : wallet;
  return (
    <>
      {activeWorkspace && editingWallet && !workspace.lockingWorkspace && (
        <WalletNameDialog
          key={`${activeWorkspace.id}:${editingWallet.id}`}
          wallet={editingWallet}
          onChange={(name) =>
            workspace.edit(
              (current) =>
                current.id === workspace.dialogs.renameTarget?.workspaceId
                  ? renameBitcoinWallet(current, editingWallet.id, name)
                  : current,
              true,
              `wallet-name:${editingWallet.id}`,
            )
          }
          onClose={() => workspace.dialogs.closeWalletRename()}
        />
      )}
      {workspace.dialogs.addWalletOpen && activeWorkspace && (
        <WalletDialog
          network={activeWorkspace.network}
          existingWallets={activeWorkspace.wallets.definitions}
          addressesPerBranch={workspace.wallet.discovery.addressesPerBranch}
          canDetect={workspace.canLoadChainData}
          onAddMany={(added) => {
            const workspaceId = activeWorkspace.id;
            // Recheck against the latest definitions; the dialog's view may be stale.
            const fresh = (current: Workspace) => {
              const known = createWalletKeyIndex(current.wallets.definitions, current.network);
              return added
                .filter((wallet) => {
                  try {
                    const { bip32Key } = parseExtendedPublicKey(wallet.key, current.network);
                    return !known.find(bip32Key, wallet);
                  } catch {
                    return false;
                  }
                })
                .slice(0, Math.max(0, 100 - current.wallets.definitions.length))
                .map((wallet) => prepare(wallet, current.network));
            };
            const first = fresh(activeWorkspace)[0];
            workspace.edit((current) => {
              const wallets = current.id === workspaceId ? fresh(current) : [];
              if (!wallets.length) return current;
              return {
                ...current,
                wallets: {
                  ...current.wallets,
                  definitions: [...current.wallets.definitions, ...wallets],
                },
              };
            });
            if (!first) return;
            workspace.selection.setSelectedWallet(first.id);
            workspace.selection.setSelectedId(undefined);
            workspace.switchWorkbench('wallet', { focus: 'workbench' });
            workspace.askChainConsent();
          }}
          onAdd={(newWallet) => {
            if (
              activeWorkspace.wallets.definitions.some((wallet) =>
                sameWalletDerivation(wallet, newWallet),
              )
            ) {
              workspace.setError('That wallet is already in this workspace.');
              return;
            }
            workspace.edit((current) => ({
              ...current,
              wallets: {
                ...current.wallets,
                definitions: [...current.wallets.definitions, prepare(newWallet, current.network)],
              },
            }));
            workspace.selection.setSelectedWallet(newWallet.id);
            workspace.selection.setSelectedId(undefined);
            workspace.graph.panels.setPanels((current) => ({
              ...current,
              right: { ...current.right, tab: 'inspect' },
              mobile: 'right',
            }));
            workspace.switchWorkbench('wallet', { focus: 'workbench' });
            workspace.askChainConsent();
          }}
          liquid={activeWorkspace.demo ? undefined : workspace.wallet.liquid}
          kinds={activeWorkspace.demo ? undefined : workspace.wallet.kinds}
          knownListAddresses={
            new Set(
              (activeWorkspace.wallets.addressSets ?? []).flatMap((set) =>
                set.addresses.map((entry) => entry.scripthash),
              ),
            )
          }
          addressCapacity={Math.max(
            0,
            MAX_WORKSPACE_WALLET_ADDRESSES - bitcoinWalletAddressCount(activeWorkspace.wallets),
          )}
          onKindAdded={() => {
            workspace.switchWorkbench('wallet', { focus: 'workbench' });
            workspace.askChainConsent();
          }}
          onLiquidAdded={() => {
            workspace.switchWorkbench('wallet', { focus: 'workbench' });
            workspace.askChainConsent();
          }}
          onClose={() => workspace.dialogs.closeAddWallet()}
        />
      )}
    </>
  );
}
