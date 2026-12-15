import { assertTagBudget } from './Annotations/annotations';
import { assertConnectionScanBudget } from './ConnectionScan/records';
import { assertCounterpartyBudget } from './Counterparties/counterpartyRecords';
import { assertTradeBudget } from './Trades/tradeRecords';
import { assertGraphNodeBudget, assertHiddenNodeBudget } from './view';
import { assertDeepSearchBudget } from './Provenance/possibleOwnWalletsDeepSearchRecords';

import {
  assertLiquidWalletBudget,
  assertMultisigAndAddressSetBudget,
  assertWalletHistoryBudget,
  assertWalletReviewBudget,
  MAX_WORKSPACE_WALLET_ADDRESSES,
} from './Wallets/wallets';
import { assertLightningBudget } from './Lightning/lightningRecords';
import {
  MAX_LIQUID_HISTORIES,
  MAX_LIQUID_HISTORY_ENTRIES,
  MAX_LIQUID_RECORDS,
  MAX_LIQUID_TRANSACTIONS,
} from './chainData';

const MAX_GRAPH_RECORDS = 50_000;
/** Per-map limit for address balance and UTXO observations. Wallet refresh stores only
 * addresses with history, so it stays well below this even at the wallet address limit. */
export const MAX_ADDRESS_OBSERVATIONS = 10_000;

export class WorkspaceValidationError extends Error {
  constructor(
    readonly code:
      | 'graph-limit'
      | 'wallet-address-limit'
      | 'transaction-limit'
      | 'input-context-limit'
      | 'wallet-identity'
      | 'wallet-address',
    message: string,
  ) {
    super(message);
    this.name = 'WorkspaceValidationError';
  }
}

/** Rejects structures that exceed the workspace's in-memory and persisted budgets. */
export function assertWorkspaceBudget(data: unknown, validateScanBytes = false) {
  if (!data || typeof data !== 'object') return;
  const document = data as {
    chainData?: {
      transactions?: unknown;
      contextTransactionIds?: unknown;
      addressHistories?: unknown;
      addressBalances?: unknown;
      addressUtxos?: unknown;
      liquid?: unknown;
    };
    wallets?: {
      definitions?: unknown;
      reviews?: unknown;
      liquid?: unknown;
      multisig?: unknown;
      addressSets?: unknown;
    };
    annotations?: { tags?: unknown };
    view?: { inputContext?: unknown };
    counterparties?: unknown;
    trades?: unknown;
    lightning?: unknown;
  };
  // Budgets run before schema parsing, on the v5 groups, including invalid input.
  const chainData =
    document.chainData &&
    typeof document.chainData === 'object' &&
    !Array.isArray(document.chainData)
      ? document.chainData
      : {};
  // Multisig and address-list wallets (version 11) share the Bitcoin wallet address and
  // history limits with single-key wallets.
  const bitcoinWallets = [
    document.wallets?.definitions,
    document.wallets?.multisig,
    document.wallets?.addressSets,
  ].flatMap((list) => (Array.isArray(list) ? (list as unknown[]) : []));
  const raw = {
    ...chainData,
    wallets: document.wallets?.definitions,
    walletReviews: document.wallets?.reviews,
    tags: document.annotations?.tags,
    inputContext: document.view?.inputContext,
  };
  if (Array.isArray(raw.contextTransactionIds) && raw.contextTransactionIds.length > 10000)
    throw new WorkspaceValidationError(
      'input-context-limit',
      'Workspace exceeds the 10,000 context transaction limit.',
    );
  if (
    raw.inputContext &&
    typeof raw.inputContext === 'object' &&
    !Array.isArray(raw.inputContext)
  ) {
    const scopes = Object.values(raw.inputContext);
    if (scopes.length > 10000)
      throw new WorkspaceValidationError(
        'input-context-limit',
        'Workspace exceeds the 10,000 input-context transaction limit.',
      );
    let outputs = 0;
    for (const scope of scopes) {
      outputs += Array.isArray(scope) ? scope.length : 0;
      if (outputs > MAX_GRAPH_RECORDS)
        throw new WorkspaceValidationError(
          'input-context-limit',
          'Workspace exceeds the 50,000 input-context output limit.',
        );
    }
  }
  if (
    raw.addressHistories &&
    typeof raw.addressHistories === 'object' &&
    !Array.isArray(raw.addressHistories)
  ) {
    const histories = Object.values(raw.addressHistories);
    if (histories.length > 10000)
      throw new WorkspaceValidationError(
        'wallet-address-limit',
        'Workspace exceeds the 10,000 watched address history limit.',
      );
    let entries = 0;
    for (const history of histories) {
      if (!history || typeof history !== 'object') continue;
      entries += Array.isArray((history as { history?: unknown }).history)
        ? (history as { history: unknown[] }).history.length
        : 0;
      if (entries > MAX_GRAPH_RECORDS)
        throw new WorkspaceValidationError(
          'graph-limit',
          'Workspace exceeds the 50,000 address history entry limit.',
        );
    }
  }
  for (const [kind, observations] of [
    ['addressBalances', raw.addressBalances],
    ['addressUtxos', raw.addressUtxos],
  ] as const) {
    if (!observations || typeof observations !== 'object' || Array.isArray(observations)) continue;
    const records = Object.values(observations);
    if (records.length > MAX_ADDRESS_OBSERVATIONS)
      throw new WorkspaceValidationError(
        'wallet-address-limit',
        `Workspace exceeds the 10,000 ${kind} limit.`,
      );
    if (kind !== 'addressUtxos') continue;
    let entries = 0;
    for (const observation of records) {
      if (!observation || typeof observation !== 'object') continue;
      entries += Array.isArray((observation as { utxos?: unknown }).utxos)
        ? (observation as { utxos: unknown[] }).utxos.length
        : 0;
      if (entries > MAX_GRAPH_RECORDS)
        throw new WorkspaceValidationError(
          'graph-limit',
          'Workspace exceeds the 50,000 address UTXO entry limit.',
        );
    }
  }
  assertConnectionScanBudget(
    (data as { connectionScans?: unknown }).connectionScans,
    validateScanBytes,
  );
  assertDeepSearchBudget((data as { deepSearch?: unknown }).deepSearch);
  assertTagBudget(raw.tags);
  assertCounterpartyBudget(document.counterparties);
  assertTradeBudget(document.trades);
  assertLightningBudget(document.lightning);
  assertLiquidWalletBudget(document.wallets?.liquid);
  assertLiquidChainBudget(raw.liquid);
  assertMultisigAndAddressSetBudget(document.wallets?.multisig, document.wallets?.addressSets);
  assertWalletHistoryBudget(bitcoinWallets);
  assertWalletReviewBudget(raw.walletReviews);
  const view = (data as { view?: unknown }).view;
  if (view && typeof view === 'object') {
    assertHiddenNodeBudget((view as { hiddenNodeIds?: unknown }).hiddenNodeIds);
    assertGraphNodeBudget((view as { graphNodeIds?: unknown }).graphNodeIds);
  }
  if (
    raw.transactions &&
    typeof raw.transactions === 'object' &&
    !Array.isArray(raw.transactions)
  ) {
    const transactions = Object.values(raw.transactions);
    if (transactions.length > 10000)
      throw new WorkspaceValidationError(
        'transaction-limit',
        'Workspace exceeds the 10,000 transaction limit.',
      );
    let records = transactions.length;
    for (const item of transactions) {
      if (!item || typeof item !== 'object') continue;
      const tx = item as { vin?: unknown; vout?: unknown };
      records +=
        (Array.isArray(tx.vin) ? tx.vin.length : 0) + (Array.isArray(tx.vout) ? tx.vout.length : 0);
      if (records > MAX_GRAPH_RECORDS)
        throw new WorkspaceValidationError(
          'graph-limit',
          'Workspace exceeds the 50,000 transaction/input/output record limit. Split this investigation into separate workspaces.',
        );
    }
  }
  if (Array.isArray(raw.wallets) && raw.wallets.length > 100)
    throw new WorkspaceValidationError(
      'wallet-identity',
      'Workspace supports at most 100 wallets.',
    );
  let addresses = 0;
  for (const wallet of bitcoinWallets) {
    const list =
      wallet && typeof wallet === 'object'
        ? (wallet as { addresses?: unknown }).addresses
        : undefined;
    if (Array.isArray(list)) addresses += list.length;
    if (addresses > MAX_WORKSPACE_WALLET_ADDRESSES)
      throw new WorkspaceValidationError(
        'wallet-address-limit',
        'Workspace exceeds the 50,000 wallet address limit.',
      );
  }
}

/** Liquid transactions with their inputs and outputs, and Liquid script histories, counted
 * before schema parsing like their Bitcoin counterparts. */
function assertLiquidChainBudget(liquid: unknown): void {
  if (!liquid || typeof liquid !== 'object' || Array.isArray(liquid)) return;
  const { transactions, histories } = liquid as { transactions?: unknown; histories?: unknown };
  if (transactions && typeof transactions === 'object' && !Array.isArray(transactions)) {
    const records = Object.values(transactions);
    if (records.length > MAX_LIQUID_TRANSACTIONS)
      throw new WorkspaceValidationError(
        'transaction-limit',
        `Workspace exceeds the ${MAX_LIQUID_TRANSACTIONS.toLocaleString('en-US')} Liquid transaction limit.`,
      );
    let count = records.length;
    for (const item of records) {
      if (!item || typeof item !== 'object') continue;
      const tx = item as { vin?: unknown; vout?: unknown };
      count +=
        (Array.isArray(tx.vin) ? tx.vin.length : 0) + (Array.isArray(tx.vout) ? tx.vout.length : 0);
      if (count > MAX_LIQUID_RECORDS)
        throw new WorkspaceValidationError(
          'graph-limit',
          `Workspace exceeds the ${MAX_LIQUID_RECORDS.toLocaleString('en-US')} Liquid transaction/input/output record limit.`,
        );
    }
  }
  if (histories && typeof histories === 'object' && !Array.isArray(histories)) {
    const records = Object.values(histories);
    if (records.length > MAX_LIQUID_HISTORIES)
      throw new WorkspaceValidationError(
        'wallet-address-limit',
        `Workspace exceeds the ${MAX_LIQUID_HISTORIES.toLocaleString('en-US')} Liquid history limit.`,
      );
    let entries = 0;
    for (const history of records) {
      if (!history || typeof history !== 'object') continue;
      const list = (history as { history?: unknown }).history;
      entries += Array.isArray(list) ? list.length : 0;
      if (entries > MAX_LIQUID_HISTORY_ENTRIES)
        throw new WorkspaceValidationError(
          'graph-limit',
          `Workspace exceeds the ${MAX_LIQUID_HISTORY_ENTRIES.toLocaleString('en-US')} Liquid history entry limit.`,
        );
    }
  }
}
