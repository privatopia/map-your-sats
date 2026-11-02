import { useMemo } from 'react';
import {
  findPossibleOwnWallets,
  type PossibleOwnWalletResult,
  type PossibleOwnWalletWorkspace,
} from '../../Core/Workspace/Provenance/possibleOwnWallets';

/** The immutable snapshot parts `findPossibleOwnWallets` reads. View, selection and camera
 * changes keep these references, so they never trigger a recomputation. */
function inputsOf(workspace: PossibleOwnWalletWorkspace): readonly unknown[] {
  return [
    workspace.network,
    workspace.chainData.transactions,
    workspace.wallets.definitions,
    workspace.annotations.ownWallets,
  ];
}

let cached: { inputs: readonly unknown[]; result: PossibleOwnWalletResult } | undefined;

/** Possible own wallets for the snapshot, shared by every consumer of the active workspace. */
export function workspacePossibleOwnWallets(
  workspace: PossibleOwnWalletWorkspace,
): PossibleOwnWalletResult {
  const inputs = inputsOf(workspace);
  if (
    cached &&
    cached.inputs.length === inputs.length &&
    cached.inputs.every((value, index) => Object.is(value, inputs[index]))
  )
    return cached.result;
  const result = findPossibleOwnWallets(workspace);
  cached = { inputs, result };
  return result;
}

/** Possible own wallets only while a consumer needs them; undefined otherwise. */
export function usePossibleOwnWallets(
  workspace: PossibleOwnWalletWorkspace | undefined,
  enabled: boolean,
): PossibleOwnWalletResult | undefined {
  const network = workspace?.network;
  const transactions = workspace?.chainData.transactions;
  const wallets = workspace?.wallets.definitions;
  const ownWallets = workspace?.annotations.ownWallets;
  return useMemo(
    () =>
      enabled && network && transactions && wallets
        ? workspacePossibleOwnWallets({
            network,
            chainData: { transactions },
            wallets: { definitions: wallets },
            annotations: { ownWallets },
          })
        : undefined,
    [enabled, network, transactions, wallets, ownWallets],
  );
}
