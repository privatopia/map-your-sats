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
  /** A v10 ledger awaits review or an import with new entries before automatic hash matching. */
  deferHashTransfers?: true;
  /** The `own-account` counterparty (Lightning black box) this ledger belongs to. */
  counterpartyId: string;
  entries: LightningEntry[];
}

/** One ledger entry: the account's ledger and the entry's `id` in it. */
export interface LightningEntryRef {
  counterpartyId: string;
  entryId: string;
}

/**
 * "Ignore Lightning payments under" in EUR at the market price of the entry's time (version
 * 11). `0` is "off" as the user chose it. Absent: not chosen, which means off; a workspace's
 * first ledger import writes `DEFAULT_SMALL_PAYMENT_THRESHOLD_EUR` (decision T3: EUR 100 for
 * new use, off for existing workspaces until the user chooses).
 */
export const SMALL_PAYMENT_THRESHOLDS_EUR = [0, 1, 10, 100, 1000] as const;
export type SmallPaymentThresholdEur = (typeof SMALL_PAYMENT_THRESHOLDS_EUR)[number];
export const DEFAULT_SMALL_PAYMENT_THRESHOLD_EUR: SmallPaymentThresholdEur = 100;

export interface LightningSettings {
  ignoreBelowEur?: SmallPaymentThresholdEur;
}

/** The threshold in force: the user's choice, otherwise off (0). */
export const smallPaymentThresholdEur = (records: LightningRecords | undefined): number =>
  records?.settings?.ignoreBelowEur ?? 0;

/**
 * The user's answer for one Lightning entry (version 11). A receipt names its sender; a
 * payment names its recipient, says it went to someone else, or both. No record: not answered.
 */
export interface LightningExplanation extends LightningEntryRef {
  /** Receipts only: the counterparty that paid. */
  senderId?: string;
  /** Payments only: the counterparty that was paid. */
  recipientId?: string;
  /** Payments only. True: sent to someone else, for tax a disposal at market price (a
   * `lightning-payment` sale suggestion). False: still the user's. */
  sentToSomeoneElse?: boolean;
}

/** One side of a transfer between own accounts: a ledger entry, or an exchange trade with a
 * payment hash (a Strike or River Lightning withdrawal). */
export type LightningTransferSide = LightningEntryRef | { tradeId: string };

export const isTradeTransferSide = (side: LightningTransferSide): side is { tradeId: string } =>
  'tradeId' in side;

export const LIGHTNING_TRANSFER_BASES = ['payment-hash', 'amount-time', 'manual'] as const;
export type LightningTransferBasis = (typeof LIGHTNING_TRANSFER_BASES)[number];

/**
 * A stored decision about a payment between two own accounts (version 11). Matches by the
 * same payment hash are derived and saved only when the user rejects them (`payment-hash`
 * with `rejected`); `amount-time` and `manual` transfers are saved when confirmed or rejected.
 */
export interface LightningTransfer {
  id: string;
  /** The paying side. */
  from: LightningTransferSide;
  /** The receiving side. */
  to: LightningTransferSide;
  basis: LightningTransferBasis;
  status: 'confirmed' | 'rejected';
}

export interface LightningRecords {
  ledgers: LightningLedger[];
  /** Version 11. */
  settings?: LightningSettings;
  /** Version 11: answers per entry, at most one per entry. */
  explanations?: LightningExplanation[];
  /** Version 11: confirmed and rejected transfers between own accounts. */
  transfers?: LightningTransfer[];
}

export const MAX_LIGHTNING_LEDGERS = 100;
/** Entries across all ledgers of a workspace. */
export const MAX_LIGHTNING_ENTRIES = 50_000;
/** Explanations: at most one per entry. */
export const MAX_LIGHTNING_EXPLANATIONS = MAX_LIGHTNING_ENTRIES;
export const MAX_LIGHTNING_TRANSFERS = 50_000;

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

const entryId = z.string().trim().min(1).max(200);
const entryRefShape = { counterpartyId: uuid, entryId };

export const lightningExplanationSchema = z
  .object({
    ...entryRefShape,
    senderId: uuid.optional(),
    recipientId: uuid.optional(),
    sentToSomeoneElse: z.boolean().optional(),
  })
  .refine(
    (answer) =>
      answer.senderId !== undefined
        ? answer.recipientId === undefined && answer.sentToSomeoneElse === undefined
        : answer.recipientId !== undefined || answer.sentToSomeoneElse !== undefined,
    'An explanation names the sender of a receipt or answers for a payment.',
  );

const transferSideSchema = z.union([z.object(entryRefShape), z.object({ tradeId: uuid })]);

export const lightningTransferSchema = z
  .object({
    id: uuid,
    from: transferSideSchema,
    to: transferSideSchema,
    basis: z.enum(LIGHTNING_TRANSFER_BASES),
    status: z.enum(['confirmed', 'rejected']),
  })
  .refine(
    (transfer) => transfer.basis !== 'payment-hash' || transfer.status === 'rejected',
    'A payment-hash match is saved only when rejected.',
  );

export const lightningRecordsSchema: z.ZodType<LightningRecords> = z.object({
  ledgers: z
    .array(
      z.object({
        counterpartyId: uuid,
        deferHashTransfers: z.literal(true).optional(),
        entries: z.array(lightningEntrySchema).max(MAX_LIGHTNING_ENTRIES),
      }),
    )
    .max(MAX_LIGHTNING_LEDGERS),
  settings: z
    .object({
      ignoreBelowEur: z
        .union(SMALL_PAYMENT_THRESHOLDS_EUR.map((value) => z.literal(value)))
        .optional(),
    })
    .optional(),
  explanations: z.array(lightningExplanationSchema).max(MAX_LIGHTNING_EXPLANATIONS).optional(),
  transfers: z.array(lightningTransferSchema).max(MAX_LIGHTNING_TRANSFERS).optional(),
});

/** Identity of a ledger entry across ledgers. */
export const lightningEntryKey = (ref: LightningEntryRef) => `${ref.counterpartyId}|${ref.entryId}`;

/** A payment marked as retained or a named own account rules out an external trade. */
export function ownLightningAnswer(
  answer: LightningExplanation | undefined,
  incoming: boolean,
  own: ReadonlySet<string>,
) {
  const party = incoming ? answer?.senderId : answer?.recipientId;
  return (
    (!incoming && answer?.sentToSomeoneElse === false) || (!!party && own.has(party.toLowerCase()))
  );
}

/** Whether an answer fits its entry: a sender for a receipt, a recipient or "someone else" for a
 * payment. */
export const explanationFitsEntry = (
  answer: Pick<LightningExplanation, 'senderId'>,
  entry: Pick<LightningEntry, 'msat'>,
) => (answer.senderId !== undefined ? entry.msat > 0 : entry.msat < 0);

/** Whether a transfer's ledger side fits its entry: the paying side (`from`) pays, the receiving
 * side (`to`) receives. */
export const transferSideFitsEntry = (role: 'from' | 'to', entry: Pick<LightningEntry, 'msat'>) =>
  role === 'from' ? entry.msat < 0 : entry.msat > 0;

const transferSideKey = (side: LightningTransferSide) =>
  isTradeTransferSide(side) ? `trade|${side.tradeId}` : `entry|${lightningEntryKey(side)}`;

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
  const { explanations, transfers } = data as { explanations?: unknown; transfers?: unknown };
  if (Array.isArray(explanations) && explanations.length > MAX_LIGHTNING_EXPLANATIONS)
    throw new Error(
      `Workspace supports at most ${MAX_LIGHTNING_EXPLANATIONS.toLocaleString('en-US')} Lightning explanations.`,
    );
  if (Array.isArray(transfers) && transfers.length > MAX_LIGHTNING_TRANSFERS)
    throw new Error(
      `Workspace supports at most ${MAX_LIGHTNING_TRANSFERS.toLocaleString('en-US')} Lightning transfers.`,
    );
}

/**
 * Cross-record rules: one ledger per account, unique entry IDs within a ledger, and every
 * ledger names an account of this workspace.
 *
 * Explanations and transfers (version 11) refer to entries, accounts and trades that may be
 * gone, after a ledger or account was removed: such references are kept and ignored by their
 * readers. Where the entry is present, its direction must fit: a sender for a receipt, a
 * recipient or "someone else" for a payment, a transfer from a payment to a receipt. One
 * explanation per entry; a side belongs to at most one confirmed transfer; a pair of sides is
 * decided once; both sides of a transfer differ, and two entry sides are on different accounts.
 */
export function validateLightningRecords(
  records: LightningRecords,
  counterpartyIds: ReadonlySet<string>,
): LightningRecords {
  const accounts = new Set<string>();
  const entries = new Map<string, LightningEntry>();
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
      entries.set(
        lightningEntryKey({ counterpartyId: ledger.counterpartyId, entryId: entry.id }),
        entry,
      );
    }
  }
  const explained = new Set<string>();
  for (const answer of records.explanations ?? []) {
    const key = lightningEntryKey(answer);
    if (explained.has(key)) throw new Error('A Lightning entry has at most one explanation.');
    explained.add(key);
    const entry = entries.get(key);
    if (entry && !explanationFitsEntry(answer, entry))
      throw new Error('A Lightning explanation does not fit the direction of its entry.');
  }
  const transferIds = new Set<string>();
  const confirmedSides = new Set<string>();
  const pairs = new Set<string>();
  for (const transfer of records.transfers ?? []) {
    if (transferIds.has(transfer.id)) throw new Error('Lightning transfers have duplicate IDs.');
    transferIds.add(transfer.id);
    const from = transferSideKey(transfer.from);
    const to = transferSideKey(transfer.to);
    if (from === to) throw new Error('A transfer needs two different sides.');
    if (
      !isTradeTransferSide(transfer.from) &&
      !isTradeTransferSide(transfer.to) &&
      transfer.from.counterpartyId === transfer.to.counterpartyId
    )
      throw new Error('A transfer between own accounts needs two accounts.');
    const pair = `${from}>${to}`;
    if (pairs.has(pair)) throw new Error('A transfer between the same two sides is saved once.');
    pairs.add(pair);
    const fromEntry = isTradeTransferSide(transfer.from) ? undefined : entries.get(from.slice(6));
    const toEntry = isTradeTransferSide(transfer.to) ? undefined : entries.get(to.slice(6));
    if (
      (fromEntry && !transferSideFitsEntry('from', fromEntry)) ||
      (toEntry && !transferSideFitsEntry('to', toEntry))
    )
      throw new Error('A transfer goes from a payment to a receipt.');
    if (transfer.status !== 'confirmed') continue;
    for (const side of [from, to]) {
      if (confirmedSides.has(side))
        throw new Error('A Lightning entry or trade belongs to at most one confirmed transfer.');
      confirmedSides.add(side);
    }
  }
  return records;
}
