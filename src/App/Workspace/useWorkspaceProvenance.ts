import { useMemo } from 'react';
import { smallPaymentThresholdEur } from '../../Core/Workspace/Lightning/lightningRecords';
import {
  computeProvenance,
  type ProvenanceResult,
  type ProvenanceWorkspace,
} from '../../Core/Workspace/Provenance/provenance';
import { bitcoinWalletViews } from '../../Core/Workspace/Wallets/walletKinds';

/** The immutable snapshot parts `computeProvenance` reads. View, selection and camera
 * changes keep these references, so they never trigger a recomputation. Of the wallets it
 * reads only identity and addresses, and of the coin observations only those of wallet
 * addresses, so refresh dates and coin checks of other addresses keep the cached result.
 * Liquid chain data and Liquid wallets are compared as a whole; they change only by a scan
 * or a wallet edit. */
function inputsOf(workspace: ProvenanceWorkspace): readonly unknown[] {
  const observations = workspace.chainData.addressUtxos;
  return [
    workspace.network,
    workspace.chainData.transactions,
    workspace.annotations.entities,
    workspace.annotations.tags,
    workspace.annotations.ownWallets,
    workspace.annotations.bridges,
    workspace.counterparties,
    workspace.chainData.liquid,
    workspace.wallets.liquid,
    workspace.lightning,
    workspace.trades,
    workspace.view?.prices,
    workspace.wallets.definitions.length,
    ...workspace.wallets.definitions.flatMap((wallet) => [
      wallet.id,
      wallet.key,
      wallet.scriptType,
      wallet.addresses,
    ]),
    ...workspace.wallets.definitions.flatMap((wallet) =>
      wallet.addresses.map((address) => observations?.[address.address]),
    ),
    // Multisig and address-list wallets: their records change only by an edit or a scan.
    workspace.wallets.multisig,
    workspace.wallets.addressSets,
    ...bitcoinWalletViews({
      definitions: [],
      multisig: workspace.wallets.multisig,
      addressSets: workspace.wallets.addressSets,
    }).flatMap((wallet) => wallet.addresses.map((address) => observations?.[address.address])),
  ];
}

let cached: { inputs: readonly unknown[]; result: ProvenanceResult } | undefined;

/** Derived provenance for the snapshot, shared by every consumer of the active workspace. */
export function workspaceProvenance(workspace: ProvenanceWorkspace): ProvenanceResult {
  const inputs = inputsOf(workspace);
  if (
    cached &&
    cached.inputs.length === inputs.length &&
    cached.inputs.every((value, index) => Object.is(value, inputs[index]))
  )
    return cached.result;
  const result = computeProvenance(workspace);
  cached = { inputs, result };
  return result;
}

/** Provenance only while a consumer needs it; undefined otherwise. */
export function useWorkspaceProvenance(
  workspace: ProvenanceWorkspace | undefined,
  enabled: boolean,
): ProvenanceResult | undefined {
  const network = workspace?.network;
  const transactions = workspace?.chainData.transactions;
  const addressUtxos = workspace?.chainData.addressUtxos;
  const wallets = workspace?.wallets.definitions;
  const entities = workspace?.annotations.entities;
  const tags = workspace?.annotations.tags;
  const ownWallets = workspace?.annotations.ownWallets;
  const bridges = workspace?.annotations.bridges;
  const counterparties = workspace?.counterparties;
  const liquid = workspace?.chainData.liquid;
  const liquidWallets = workspace?.wallets.liquid;
  const multisig = workspace?.wallets.multisig;
  const addressSets = workspace?.wallets.addressSets;
  const lightning = workspace?.lightning;
  // Trades matter only with ledgers (an exchange trade with a payment hash can be a transfer
  // side), prices only for the small-payment threshold: other edits keep the cached result.
  const trades = lightning?.ledgers.length ? workspace?.trades : undefined;
  const prices = smallPaymentThresholdEur(lightning) ? workspace?.view?.prices : undefined;
  return useMemo(
    () =>
      enabled && network && transactions && wallets && entities
        ? workspaceProvenance({
            network,
            chainData: { transactions, addressUtxos, ...(liquid && { liquid }) },
            wallets: {
              definitions: wallets,
              ...(liquidWallets && { liquid: liquidWallets }),
              ...(multisig && { multisig }),
              ...(addressSets && { addressSets }),
            },
            annotations: { entities, tags, ownWallets, bridges },
            counterparties,
            ...(lightning && { lightning }),
            ...(trades && { trades }),
            ...(prices && { view: { prices } }),
          })
        : undefined,
    [
      enabled,
      network,
      transactions,
      addressUtxos,
      wallets,
      entities,
      tags,
      ownWallets,
      bridges,
      counterparties,
      liquid,
      liquidWallets,
      multisig,
      addressSets,
      lightning,
      trades,
      prices,
    ],
  );
}
