import { useMemo } from 'react';
import {
  findPossibleOwnWallets,
  type PossibleOwnWalletResult,
  type PossibleOwnWalletWorkspace,
} from '../../Core/Workspace/Provenance/possibleOwnWallets';
import {
  deepSearchContext,
  type DeepSearchRecords,
} from '../../Core/Workspace/Provenance/possibleOwnWalletsDeepSearchRecords';

type DeepSearchWorkspace = PossibleOwnWalletWorkspace & { deepSearch?: DeepSearchRecords };

/** The immutable snapshot parts `findPossibleOwnWallets` reads, including the paths the deep
 * search kept. View, selection and camera changes keep these references, so they never
 * trigger a recomputation. */
function inputsOf(workspace: DeepSearchWorkspace): readonly unknown[] {
  return [
    workspace.network,
    workspace.chainData.transactions,
    workspace.wallets.definitions,
    workspace.wallets.multisig,
    workspace.wallets.addressSets,
    workspace.annotations.ownWallets,
    workspace.deepSearch?.transactions,
    workspace.deepSearch?.pathTransactionIds,
    workspace.deepSearch?.lastRun,
  ];
}

let cached: { inputs: readonly unknown[]; result: PossibleOwnWalletResult } | undefined;

/** Possible own wallets for the snapshot, shared by every consumer of the active workspace. */
export function workspacePossibleOwnWallets(
  workspace: DeepSearchWorkspace,
): PossibleOwnWalletResult {
  const inputs = inputsOf(workspace);
  if (
    cached &&
    cached.inputs.length === inputs.length &&
    cached.inputs.every((value, index) => Object.is(value, inputs[index]))
  )
    return cached.result;
  const result = findPossibleOwnWallets(workspace, deepSearchContext(workspace.deepSearch));
  cached = { inputs, result };
  return result;
}

/** Possible own wallets only while a consumer needs them; undefined otherwise. */
export function usePossibleOwnWallets(
  workspace: DeepSearchWorkspace | undefined,
  enabled: boolean,
): PossibleOwnWalletResult | undefined {
  const network = workspace?.network;
  const transactions = workspace?.chainData.transactions;
  const wallets = workspace?.wallets.definitions;
  const multisig = workspace?.wallets.multisig;
  const addressSets = workspace?.wallets.addressSets;
  const ownWallets = workspace?.annotations.ownWallets;
  const kept = workspace?.deepSearch?.transactions;
  const paths = workspace?.deepSearch?.pathTransactionIds;
  const lastRun = workspace?.deepSearch?.lastRun;
  return useMemo(
    () =>
      enabled && network && transactions && wallets
        ? workspacePossibleOwnWallets({
            network,
            chainData: { transactions },
            wallets: { definitions: wallets, multisig, addressSets },
            annotations: { ownWallets },
            deepSearch:
              kept && paths
                ? { version: 1, transactions: kept, pathTransactionIds: paths, lastRun }
                : undefined,
          })
        : undefined,
    [
      enabled,
      network,
      transactions,
      wallets,
      multisig,
      addressSets,
      ownWallets,
      kept,
      paths,
      lastRun,
    ],
  );
}
