import { z } from 'zod';
import {
  connectionScansSchema,
  type ConnectionScanRecords,
} from './ConnectionScan/connectionScans';
import {
  latestConnectionScanRecords,
  validateConnectionScanRecords,
} from './ConnectionScan/records';
import {
  parseGraphNodeIds,
  parseHiddenNodeIds,
  viewSchema,
  type GraphFilters,
  type GraphPanelsState,
  type TradesViewState,
  type WalletPresentation,
} from './view';

import { assertWorkspaceBudget, WorkspaceValidationError } from './budgets';
import { validateTransactionAddresses, indexPreviousOutputs } from '../ChainData/index';
import {
  parseWorkspaceTags,
  annotationsSchema,
  type Annotation,
  type WorkspaceTag,
} from './Annotations/annotations';
import type { PriceCache } from './Trades/prices/priceCache';
import { tradeRecordsSchema, validateTradeRecords, type TradeRecords } from './Trades/tradeRecords';
import { parseOwnWalletDecisions, type OwnWalletDecision } from './Annotations/ownWallets';
import { validateBridges, type BridgeLink } from './Annotations/bridges';
import {
  deepSearchRecordsSchema,
  validateDeepSearchRecords,
  type DeepSearchRecords,
} from './Provenance/possibleOwnWalletsDeepSearchRecords';

import { addressToScriptHash, type Network } from '../Bitcoin/index';
import { inspectWalletKey, verifyDerivedAddresses } from './Wallets/walletDerivation';
import { verifyMultisigAddresses } from './Wallets/multisig';
import { canonicalEntityReference } from './entityReferences';
const text = z.string().max(10000);
const timestamp = z.iso.datetime({ offset: true });
import { chainDataSchema, type ChainDataDocument } from './chainData';
import {
  assertKeyOrigin,
  validateAddressSets,
  validateLiquidWallets,
  validateMultisigWallets,
  walletsSchema,
  type AddressSetWallet,
  type LiquidWallet,
  type MultisigWallet,
  type Wallet,
  type WalletReviewRecords,
} from './Wallets/wallets';
import {
  lightningRecordsSchema,
  validateLightningRecords,
  type LightningRecords,
} from './Lightning/lightningRecords';
import { liquidNetworkFor } from '../Liquid/network';
import { publicChainConsentSchema, type PublicChainConsent } from '../ChainData/esplora/consent';

import { analysisSchema, type AnalysisFinding } from './Analysis/finding';
import {
  counterpartiesSchema,
  validateCounterparties,
  type CounterpartyRecords,
} from './Counterparties/counterpartyRecords';

/** Decrypted workspace schema version, independent of the encrypted envelope version. */
export const CURRENT_WORKSPACE_VERSION = 11 as const;

/** Canonical live and decrypted document. Runtime services belong to the unlocked session. */
export interface WorkspaceDocument {
  /** Decrypted data schema version, independent of the encrypted envelope format. */
  version: typeof CURRENT_WORKSPACE_VERSION;
  id: string;
  name: string;
  description?: string;
  network: Network;
  createdAt: string;
  chainData: ChainDataDocument;
  wallets: {
    definitions: Wallet[];
    /** Review decisions keyed by `walletId|reason|subject`. */
    reviews?: WalletReviewRecords;
    /** Watch-only Liquid wallets (version 10). Their descriptors hold the blinding key. */
    liquid?: LiquidWallet[];
    /** Multisig wallets (version 11). IDs share one space with all other wallets. */
    multisig?: MultisigWallet[];
    /** Address-list wallets (version 11). IDs share one space with all other wallets. */
    addressSets?: AddressSetWallet[];
  };
  annotations: {
    entities: Record<string, Annotation>;
    tags?: WorkspaceTag[];
    /** Confirmed or rejected possible own wallets, keyed by their smallest address. */
    ownWallets?: OwnWalletDecision[];
    /** Confirmed links from outflows to the inflows their value returned through; since
     * version 11 also round trips through another asset and Lightning sides. */
    bridges?: BridgeLink[];
  };
  analysis: { findings: AnalysisFinding[] };
  /** Explicit human identities and scoped relationships, independent of wallet lifetime. */
  counterparties?: CounterpartyRecords;
  /** Buys, sells, venue accounts and payment accounts (version 9). Fiat values of purchases
   * and sales recorded on a transaction are trades linked to it. Outside payments (version
   * 11) live here too. */
  trades?: TradeRecords;
  /** Lightning ledgers imported from files, one per own account (version 10); since version
   * 11 also the small-payment setting, answers per entry and transfers between own accounts. */
  lightning?: LightningRecords;
  /** Compact scan records and retained path evidence, encrypted with this workspace. */
  connectionScans?: ConnectionScanRecords;
  /** Possible own wallets deep search: kept transactions, last run and checkpoint. Not
   * workspace evidence; separate from `chainData` and bounded on its own. */
  deepSearch?: DeepSearchRecords;
  /** Hosted build only (version 10): the visitor's consent to ask a public block explorer for
   * this workspace's Bitcoin and Liquid networks. Absent means offline. Only
   * `currentPublicChainConsent` decides whether it allows requests; other builds ignore it. */
  publicChainAccess?: PublicChainConsent;
  demo: boolean;
  view: {
    /** Automatically fetched input parents show only these outputs until explicitly opened. */
    inputContext?: Record<string, number[]>;
    showAddresses: boolean;
    graphNodeIds?: string[];
    hiddenNodeIds?: string[];
    entityVisibility?: 'visible' | 'hidden' | 'all' | 'graph';
    flowAmountThreshold?: number;
    selectionId?: string;
    filters?: GraphFilters;
    workbench?: 'graph' | 'analysis' | 'trace' | 'wallet' | 'transactions' | 'trades';
    panels?: GraphPanelsState;
    prefetchDepth?: 0 | 1 | 2;
    selectedWallet?: string;
    wallet?: Record<string, WalletPresentation>;
    automaticWalletRefresh?: boolean;
    walletRefreshIntervalSeconds?: number;
    /** Cached historical price series, refreshed on demand. Disposable public data. */
    prices?: PriceCache;
    trades?: TradesViewState;
  };
}

/** The live workspace data is the document, never a second flattened model. */
export type Workspace = WorkspaceDocument;

const workspaceSchema: z.ZodType<Workspace> = z.object({
  version: z.literal(CURRENT_WORKSPACE_VERSION),
  id: z.string().uuid(),
  name: z.string().min(1).max(100),
  description: text.optional(),
  network: z.enum(['mainnet', 'testnet4']),
  createdAt: timestamp,
  demo: z.boolean(),
  connectionScans: connectionScansSchema.optional(),
  deepSearch: deepSearchRecordsSchema.optional(),
  publicChainAccess: publicChainConsentSchema.optional(),
  view: viewSchema,
  chainData: chainDataSchema,
  wallets: walletsSchema,
  annotations: annotationsSchema,
  analysis: analysisSchema,
  counterparties: counterpartiesSchema.optional(),
  trades: tradeRecordsSchema.optional(),
  lightning: lightningRecordsSchema.optional(),
});
export function validateWorkspace(data: unknown, verifyDerivation = true): Workspace {
  assertWorkspaceBudget(data, true);
  const parsed = workspaceSchema.parse(data);
  if (parsed.view.graphNodeIds !== undefined)
    parsed.view.graphNodeIds = parseGraphNodeIds(parsed.view.graphNodeIds, parsed.network);
  if (parsed.view.hiddenNodeIds !== undefined)
    parsed.view.hiddenNodeIds = parseHiddenNodeIds(parsed.view.hiddenNodeIds, parsed.network);
  if (parsed.annotations.tags !== undefined)
    parsed.annotations.tags = parseWorkspaceTags(parsed.annotations.tags, parsed.network);
  if (parsed.annotations.ownWallets !== undefined)
    parsed.annotations.ownWallets = parseOwnWalletDecisions(
      parsed.annotations.ownWallets,
      parsed.network,
    );
  if (parsed.annotations.bridges !== undefined)
    parsed.annotations.bridges = validateBridges(parsed.network, parsed.annotations.bridges);
  if (parsed.trades) parsed.trades = validateTradeRecords(parsed.trades);
  if (parsed.counterparties) parsed.counterparties = validateCounterparties(parsed);
  else validateCounterparties(parsed);
  if (
    parsed.annotations.bridges?.some(
      (bridge) =>
        bridge.viaCounterpartyId &&
        !parsed.counterparties?.definitions.some((party) => party.id === bridge.viaCounterpartyId),
    )
  )
    throw new Error('A link names an account that is not part of this workspace.');
  if (parsed.lightning)
    parsed.lightning = validateLightningRecords(
      parsed.lightning,
      new Set(parsed.counterparties?.definitions.map((party) => party.id)),
    );
  validateLiquid(parsed);
  // Multisig addresses must derive from their keys, as single-key wallets' below.
  if (verifyDerivation)
    for (const wallet of parsed.wallets.multisig ?? [])
      verifyMultisigAddresses(wallet, parsed.network, wallet.addresses);
  for (const finding of parsed.analysis.findings) {
    if (!finding.subjects) continue;
    const subjects = finding.subjects.map((id) => canonicalEntityReference(id, parsed.network));
    if (new Set(subjects).size !== subjects.length)
      throw new Error('Analysis finding contains duplicate subjects.');
    finding.subjects = subjects;
  }
  if (
    Object.entries(parsed.chainData.transactions).some(
      ([id, transaction]) => id !== transaction.txid,
    )
  )
    throw new Error('Workspace has invalid transaction records.');
  if (
    new Set(parsed.chainData.contextTransactionIds ?? []).size !==
    (parsed.chainData.contextTransactionIds?.length ?? 0)
  )
    throw new Error('Automatic context contains duplicate transaction references.');
  if (parsed.chainData.contextTransactionIds?.some((id) => !parsed.chainData.transactions[id]))
    throw new Error('Automatic context must reference a loaded transaction.');
  for (const [id, outputs] of Object.entries(parsed.view.inputContext ?? {})) {
    const transaction = parsed.chainData.transactions[id];
    if (!transaction) throw new Error('Input context must reference a loaded transaction.');
    if (new Set(outputs).size !== outputs.length)
      throw new Error('Input context contains duplicate output indexes.');
    if (outputs.some((index) => index >= transaction.vout.length))
      throw new Error('Input context references an output outside its transaction.');
  }
  for (const transaction of Object.values(parsed.chainData.transactions))
    validateTransactionAddresses(transaction, parsed.network);
  if (
    [
      ...indexPreviousOutputs({
        network: parsed.network,
        transactions: parsed.chainData.transactions,
      }).values(),
    ].some((resolution) => resolution.status === 'conflict')
  )
    throw new Error('Workspace contains conflicting previous-output observations.');
  if (parsed.deepSearch) validateDeepSearchRecords(parsed.deepSearch, parsed.network);
  if (parsed.connectionScans) {
    for (const transaction of Object.values(parsed.connectionScans.evidence))
      validateTransactionAddresses(transaction, parsed.network);
    validateConnectionScanRecords(
      parsed.connectionScans,
      parsed.network,
      parsed.chainData.transactions,
    );
    parsed.connectionScans = latestConnectionScanRecords(
      parsed.connectionScans,
      parsed.chainData.transactions,
    );
  }
  const walletIds = new Set<string>();
  for (const wallet of parsed.wallets.definitions) {
    if (walletIds.has(wallet.id))
      throw new WorkspaceValidationError(
        'wallet-identity',
        'Workspace contains duplicate wallet IDs.',
      );
    walletIds.add(wallet.id);
    // Master and unhardened keys only on wallets marked `nonStandardKey` (decision D1).
    const key = inspectWalletKey(wallet, parsed.network);
    if (wallet.origin) assertKeyOrigin(wallet.origin, wallet.key, parsed.network);
    if (key.suggestedScriptType && key.suggestedScriptType !== wallet.scriptType)
      throw new WorkspaceValidationError(
        'wallet-identity',
        'Wallet script type does not match its public key encoding.',
      );
    if (wallet.changeScriptType === wallet.scriptType)
      throw new WorkspaceValidationError(
        'wallet-identity',
        'Wallet change script type must differ from its receive script type.',
      );
    const slots = new Set<string>();
    for (const address of wallet.addresses) {
      const slot = `${address.branch}/${address.index}`;
      if (slots.has(slot))
        throw new WorkspaceValidationError(
          'wallet-address',
          'Wallet contains duplicate receive/change derivation indexes.',
        );
      slots.add(slot);
      if (address.path !== `account/${slot}`)
        throw new WorkspaceValidationError(
          'wallet-address',
          'Wallet address path does not match its branch and index.',
        );
      if (addressToScriptHash(address.address, parsed.network) !== address.scripthash)
        throw new WorkspaceValidationError(
          'wallet-address',
          'Wallet address does not match its script hash.',
        );
    }
    if (verifyDerivation)
      verifyDerivedAddresses(wallet.key, parsed.network, wallet, wallet.addresses);
  }
  for (const address of parsed.chainData.watchedAddresses)
    addressToScriptHash(address, parsed.network);
  for (const address of Object.keys(parsed.chainData.addressHistories ?? {}))
    addressToScriptHash(address, parsed.network);
  for (const [address, observation] of Object.entries(parsed.chainData.addressBalances ?? {})) {
    addressToScriptHash(address, parsed.network);
    if (observation.network !== parsed.network)
      throw new Error('Address balance observation belongs to a different network.');
  }
  for (const [address, observation] of Object.entries(parsed.chainData.addressUtxos ?? {})) {
    addressToScriptHash(address, parsed.network);
    if (observation.network !== parsed.network)
      throw new Error('Address UTXO observation belongs to a different network.');
    if (observation.utxos.some((entry) => entry.txid.length !== 64))
      throw new Error('Address UTXO observation contains an invalid transaction ID.');
  }
  return parsed;
}

/** Liquid wallets and chain data belong to the Liquid network paired with the workspace's
 * Bitcoin network; wallet IDs are unique across single-key, Liquid, multisig and
 * address-list wallets. */
function validateLiquid(workspace: Workspace): void {
  const liquidWallets = workspace.wallets.liquid ?? [];
  const ids = new Set(workspace.wallets.definitions.map((wallet) => wallet.id));
  for (const wallet of [
    ...liquidWallets,
    ...(workspace.wallets.multisig ?? []),
    ...(workspace.wallets.addressSets ?? []),
  ]) {
    if (ids.has(wallet.id))
      throw new WorkspaceValidationError(
        'wallet-identity',
        'Workspace contains duplicate wallet IDs.',
      );
    ids.add(wallet.id);
  }
  validateLiquidWallets(liquidWallets, workspace.network);
  validateMultisigWallets(workspace.wallets.multisig ?? [], workspace.network);
  validateAddressSets(workspace.wallets.addressSets ?? [], workspace.network);
  const liquid = workspace.chainData.liquid;
  if (!liquid) return;
  if (liquid.network !== liquidNetworkFor(workspace.network))
    throw new Error('Liquid chain data belongs to a different network.');
  if (Object.entries(liquid.transactions).some(([id, transaction]) => id !== transaction.txid))
    throw new Error('Workspace has invalid Liquid transaction records.');
}
