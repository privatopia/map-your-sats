import { CURRENT_WORKSPACE_VERSION } from '../../workspace';
import { migrateTransactionPlacement } from './transactionPlacement';
import { migrateFiatRecordsToTrades } from './fiatTrades';

export class WorkspaceSchemaVersionError extends Error {
  readonly code = 'unsupported-workspace-version';

  constructor() {
    super('Unsupported workspace schema version. Open it with a compatible Map Your Sats version.');
    this.name = 'WorkspaceSchemaVersionError';
  }
}

/**
 * Migrate decoded JSON before domain validation, without mutating the original.
 * Versionless and version 1 workspaces predate explicit graph membership.
 * parseWorkspace seeds their membership from validated graph observations once;
 * raw observations must never reach graph construction before validation.
 * This boundary does not persist anything or change the encrypted envelope.
 */
export function migrateWorkspace(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const raw = data as Record<string, unknown>;
  if (raw.version === CURRENT_WORKSPACE_VERSION) return data;
  if (
    Object.prototype.hasOwnProperty.call(raw, 'version') &&
    ![1, 2, 3, 4, 5, 6, 7, 8, 9, 10].includes(raw.version as number)
  )
    throw new WorkspaceSchemaVersionError();
  // Version 10 only adds optional data: Liquid, Lightning, the hosted build's public server
  // consent and `esplora` observations. Version 11 only adds optional data too: multisig and
  // address-list wallets, key origins, outside payments, Lightning answers, transfers and
  // settings, round-trip links and their trades. Each bump makes older builds refuse the
  // newer file instead of dropping that data when they save it.
  if (raw.version === 9 || raw.version === 10)
    return { ...raw, version: CURRENT_WORKSPACE_VERSION };
  // Version 8 moves its per-transaction fiat records into trades; nothing else changed.
  if (raw.version === 8) return migrateFiatRecordsToTrades(raw, CURRENT_WORKSPACE_VERSION);
  // Nested versions 5 to 7 carry the same optional fiat records if one was written into them.
  const nested: Record<string, unknown> =
    raw.version === 5 || raw.version === 6 || raw.version === 7
      ? migrateFiatRecordsToTrades(raw, raw.version)
      : nestWorkspace(raw);
  const chainData = nested.chainData as Record<string, unknown> | undefined;
  const scans = nested.connectionScans as Record<string, unknown> | undefined;
  const { inputContext, ...document } = nested;
  const view = document.view;
  return migrateWalletActivity({
    ...document,
    version: CURRENT_WORKSPACE_VERSION,
    ...(typeof view === 'object' &&
      view !== null &&
      !Array.isArray(view) && {
        view: { ...view, ...(inputContext !== undefined && { inputContext }) },
      }),
    ...(chainData && {
      chainData: {
        ...chainData,
        transactions: migrateTransactionPlacement(chainData.transactions),
      },
    }),
    ...(scans && {
      connectionScans: { ...scans, evidence: migrateTransactionPlacement(scans.evidence) },
    }),
  });
}

/** Convert the v6 activity queue into the v7 summary without mutating decrypted input. */
function migrateWalletActivity(document: Record<string, unknown>): Record<string, unknown> {
  const wallets = document.wallets;
  if (!wallets || typeof wallets !== 'object' || Array.isArray(wallets)) return document;
  const definitions = (wallets as Record<string, unknown>).definitions;
  if (!Array.isArray(definitions)) return document;

  let changed = false;
  const migrated = definitions.map((wallet) => {
    if (!wallet || typeof wallet !== 'object' || Array.isArray(wallet)) return wallet;
    const record = wallet as Record<string, unknown>;
    const activity = record.lastActivity;
    if (!activity || typeof activity !== 'object' || Array.isArray(activity)) return wallet;
    const legacy = activity as Record<string, unknown>;
    if (!Array.isArray(legacy.newTransactionIds) || Object.hasOwn(legacy, 'addedTransactionCount'))
      return wallet;
    changed = true;
    const { newTransactionIds, ...summary } = legacy;
    return {
      ...record,
      lastActivity: { ...summary, addedTransactionCount: newTransactionIds.length },
    };
  });
  return changed
    ? {
        ...document,
        wallets: { ...(wallets as Record<string, unknown>), definitions: migrated },
      }
    : document;
}

function nestWorkspace(raw: Record<string, unknown>) {
  const {
    transactions,
    contextTransactionIds,
    watchedAddresses,
    addressHistories,
    addressBalances,
    addressUtxos,
    wallets,
    walletReviews,
    annotations,
    tags,
    findings,
    ...rest
  } = raw;
  // Preserve absence and partial knowledge. Import time is not observation time.
  return {
    ...rest,
    version: CURRENT_WORKSPACE_VERSION,
    chainData: {
      transactions,
      contextTransactionIds,
      watchedAddresses,
      addressHistories,
      addressBalances,
      addressUtxos,
    },
    wallets: { definitions: wallets, reviews: walletReviews },
    annotations: { entities: annotations, tags },
    analysis: { findings },
  };
}
