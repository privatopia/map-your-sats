import { z } from 'zod';

/**
 * Lightning ledgers imported from files (Phoenix CSV, LND `lncli` JSON, Core Lightning
 * `bkpr` CSV), one per Lightning black box: an `own-account` counterparty. Entries keep
 * what accounting needs. Preimages, routes and peer node IDs are never kept; parsers drop
 * them at the file boundary and unknown fields are not saved.
 */
export const LIGHTNING_ENTRY_KINDS = [
  'payment',
  'receipt',
  'channel-open',
  'channel-close',
  'swap-in',
  'swap-out',
  'fee',
  // On-chain moves into and out of the node's own wallet, which belongs to the account (Core
  // Lightning `deposit` and `withdrawal`). Not a swap: no service is involved.
  'deposit',
  'withdrawal',
] as const;
export type LightningEntryKind = (typeof LIGHTNING_ENTRY_KINDS)[number];

export interface LightningEntry {
  /** Stable within its ledger, derived from the source row so a re-import finds it again. */
  id: string;
  /** ISO 8601 timestamp with offset. */
  time: string;
  /** Signed change of the account balance in millisatoshis, fees excluded: positive in,
   * negative out. */
  msat: number;
  /** Fee the account paid for this entry, in millisatoshis, zero or positive. */
  feeMsat: number;
  kind: LightningEntryKind;
  /** Payment hash, lowercase hex. Used to find duplicates and payments between own ledgers. */
  paymentHash?: string;
  /** On-chain transaction the entry names (channel open or close, swap in or out, deposit or
   * withdrawal). */
  txid?: string;
  /** Description or label from the source file. */
  note?: string;
  /** Importer that produced the entry, such as `phoenix-csv`. */
  source?: string;
}

export interface LightningLedger {
  /** The `own-account` counterparty (Lightning black box) this ledger belongs to. */
  counterpartyId: string;
  entries: LightningEntry[];
}

export interface LightningRecords {
  ledgers: LightningLedger[];
}

export const MAX_LIGHTNING_LEDGERS = 100;
/** Entries across all ledgers of a workspace. */
export const MAX_LIGHTNING_ENTRIES = 50_000;

const hex64 = z
  .string()
  .regex(/^[0-9a-f]{64}$/i)
  .transform((value) => value.toLowerCase());
const uuid = z.uuid().transform((value) => value.toLowerCase());
const msat = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);

export const lightningEntrySchema = z.object({
  id: z.string().trim().min(1).max(200),
  time: z.iso.datetime({ offset: true }),
  msat,
  feeMsat: msat.min(0),
  kind: z.enum(LIGHTNING_ENTRY_KINDS),
  paymentHash: hex64.optional(),
  txid: hex64.optional(),
  note: z.string().trim().min(1).max(1000).optional(),
  source: z.string().trim().min(1).max(60).optional(),
});

export const lightningRecordsSchema: z.ZodType<LightningRecords> = z.object({
  ledgers: z
    .array(
      z.object({
        counterpartyId: uuid,
        entries: z.array(lightningEntrySchema).max(MAX_LIGHTNING_ENTRIES),
      }),
    )
    .max(MAX_LIGHTNING_LEDGERS),
});

/** Count raw ledgers and entries before schema allocation, like the other workspace budgets. */
export function assertLightningBudget(data: unknown): void {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  const ledgers = (data as { ledgers?: unknown }).ledgers;
  if (!Array.isArray(ledgers)) return;
  if (ledgers.length > MAX_LIGHTNING_LEDGERS)
    throw new Error(`Workspace supports at most ${MAX_LIGHTNING_LEDGERS} Lightning ledgers.`);
  let entries = 0;
  for (const ledger of ledgers) {
    if (!ledger || typeof ledger !== 'object') continue;
    const list = (ledger as { entries?: unknown }).entries;
    if (Array.isArray(list)) entries += list.length;
    if (entries > MAX_LIGHTNING_ENTRIES)
      throw new Error(
        `Workspace supports at most ${MAX_LIGHTNING_ENTRIES.toLocaleString('en-US')} Lightning entries.`,
      );
  }
}

/** Cross-record rules: one ledger per account, unique entry IDs within a ledger, and every
 * ledger names an account of this workspace. */
export function validateLightningRecords(
  records: LightningRecords,
  counterpartyIds: ReadonlySet<string>,
): LightningRecords {
  const accounts = new Set<string>();
  for (const ledger of records.ledgers) {
    if (accounts.has(ledger.counterpartyId))
      throw new Error('An account has at most one Lightning ledger.');
    accounts.add(ledger.counterpartyId);
    if (!counterpartyIds.has(ledger.counterpartyId))
      throw new Error('A Lightning ledger names an account that is not part of this workspace.');
    const ids = new Set<string>();
    for (const entry of ledger.entries) {
      if (ids.has(entry.id)) throw new Error('A Lightning ledger contains a duplicate entry.');
      ids.add(entry.id);
    }
  }
  return records;
}
