import { workspacePriceSeries, type PriceCache } from '../Trades/prices/priceCache';
import { priceAt, type PriceSeries } from '../Trades/prices/priceSeries';
import type { Workspace } from '../workspace';
import {
  DEFAULT_SMALL_PAYMENT_THRESHOLD_EUR,
  SMALL_PAYMENT_THRESHOLDS_EUR,
  lightningEntryKey,
  smallPaymentThresholdEur,
  type LightningEntry,
  type LightningEntryKind,
  type LightningEntryRef,
  type LightningLedger,
  type LightningRecords,
  type SmallPaymentThresholdEur,
} from './lightningRecords';

/**
 * "Ignore Lightning payments under EUR x" (plan section 3, version 11). An ignored entry:
 *
 * - asks nothing (it is not on the worklist of payments to explain);
 * - counts in full in every balance: the ledger and the box balance do not change;
 * - adds no source and no class (a receipt) and reaches no recipient (a payment);
 * - stays outside FIFO, as every Lightning payment does today.
 *
 * The EUR value is the entry's amount (fee excluded) at the market price of the entry's time,
 * from the workspace's EUR price series. An entry without a price is never small. Only
 * receipts and payments can be small; channel opens, swaps and the rest never are. An entry the
 * user answered, a side of a transfer between own accounts and a side of a link are never
 * ignored: the answer, the transfer or the link decides.
 *
 * Guard: when the ignored receipts exceed `SMALL_RECEIPT_GUARD_SHARE` of everything that
 * entered the account (the positive ledger entries up to that time), the account and every
 * withdrawal from that point on carry the pseudo-source "small unclassified receipts", so many
 * small payments cannot hide a large source.
 */

/** Share of what entered an account above which ignored receipts are flagged (decision D5). */
export const SMALL_RECEIPT_GUARD_SHARE = 0.05;

const SMALL_KINDS: ReadonlySet<LightningEntryKind> = new Set(['payment', 'receipt']);

export interface SmallPaymentRule {
  /** EUR; 0 is off. */
  thresholdEur: number;
  /** The workspace's EUR price series, if any. */
  series?: Pick<PriceSeries, 'points'>;
}

type RuleWorkspace = {
  lightning?: Pick<LightningRecords, 'settings'>;
  view?: { prices?: PriceCache };
};

/** The threshold in force and the EUR prices to apply it with. */
export function smallPaymentRule(workspace: RuleWorkspace): SmallPaymentRule {
  const thresholdEur = smallPaymentThresholdEur(
    workspace.lightning as LightningRecords | undefined,
  );
  if (!thresholdEur) return { thresholdEur: 0 };
  const series = workspace.view ? workspacePriceSeries({ view: workspace.view }, 'EUR') : undefined;
  return series ? { thresholdEur, series } : { thresholdEur };
}

/** The entry's amount in EUR cents at the price of its time; undefined without a price. */
export function lightningEntryEurCents(
  entry: Pick<LightningEntry, 'msat' | 'time'>,
  series: Pick<PriceSeries, 'points'> | undefined,
): number | undefined {
  const price = priceAt(series, entry.time);
  if (!price) return undefined;
  // msat / 1e11 BTC at `cents` per BTC.
  return (Math.abs(entry.msat) * price.cents) / 1e11;
}

/**
 * The one threshold rule (also used by the tax method line, `Trades/lightningPaymentTrades.ts`):
 * an amount of `msat` (fee excluded) is small when its EUR value at `centsPerBtc` is strictly
 * under `thresholdEur`. Without a price, a zero amount or with the threshold off it is not.
 */
export function underSmallPaymentThreshold(
  msat: number,
  centsPerBtc: number | undefined,
  thresholdEur: number,
): boolean {
  if (!(thresholdEur > 0) || centsPerBtc === undefined || !(centsPerBtc > 0) || !msat) return false;
  // msat / 1e11 BTC at `centsPerBtc`, against the threshold in cents.
  return Math.abs(msat) * centsPerBtc < thresholdEur * 100 * 1e11;
}

/** Below the threshold at the price of the entry's time. Kinds other than receipts and
 * payments, zero entries and entries without a price are never small. */
export function isSmallLightningEntry(
  entry: Pick<LightningEntry, 'kind' | 'msat' | 'time'>,
  rule: SmallPaymentRule,
): boolean {
  if (!rule.thresholdEur || !rule.series || !SMALL_KINDS.has(entry.kind)) return false;
  return underSmallPaymentThreshold(
    entry.msat,
    priceAt(rule.series, entry.time)?.cents,
    rule.thresholdEur,
  );
}

export interface SmallPaymentSummary {
  counterpartyId: string;
  /** Ignored entries, receipts and payments together. */
  count: number;
  receipts: number;
  payments: number;
  /** Ignored receipts, in sats (msat rounded half away from zero). */
  inSats: number;
  /** Ignored payments, fee excluded, in sats. */
  outSats: number;
  /** Everything that entered the account by the ledger, in sats. */
  enteredSats: number;
  /** The ignored receipts exceed `SMALL_RECEIPT_GUARD_SHARE` of what entered, at the end of
   * the ledger. */
  guard: boolean;
}

const msatToSats = (msat: number) => Math.sign(msat) * Math.round(Math.abs(msat) / 1000);

/** Times (ms) at which an account's guard changes, and the state from each on. */
export interface SmallReceiptGuard {
  times: readonly number[];
  states: readonly boolean[];
}

/**
 * The guard of one ledger: after each entry in time order, whether the ignored receipts so far
 * exceed the share of everything that entered so far. `ignored` says which entries are ignored.
 */
export function smallReceiptGuard(
  entries: readonly LightningEntry[],
  ignored: (entry: LightningEntry) => boolean,
): SmallReceiptGuard | undefined {
  const placed = entries
    .map((entry) => ({ entry, time: Date.parse(entry.time) }))
    .filter(({ time }) => Number.isFinite(time))
    .sort((a, b) => a.time - b.time || a.entry.id.localeCompare(b.entry.id));
  let entered = 0;
  let small = 0;
  const times: number[] = [];
  const states: boolean[] = [];
  let state = false;
  let any = false;
  for (const { entry, time } of placed) {
    if (entry.msat <= 0) continue;
    entered += entry.msat;
    if (entry.msat > 0 && ignored(entry)) {
      small += entry.msat;
      any = true;
    }
    const next = small > entered * SMALL_RECEIPT_GUARD_SHARE;
    if (times.length && times.at(-1) === time) states[states.length - 1] = next;
    else if (next !== state || !times.length) {
      times.push(time);
      states.push(next);
    }
    state = next;
  }
  return any ? { times, states } : undefined;
}

/** The guard's state at `time` (ms); undefined time means now (the last state). */
export function guardAt(guard: SmallReceiptGuard | undefined, time: number | undefined): boolean {
  if (!guard?.times.length) return false;
  if (time === undefined) return guard.states.at(-1)!;
  let low = 0;
  let high = guard.times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (guard.times[middle] <= time) low = middle + 1;
    else high = middle;
  }
  return low > 0 && guard.states[low - 1];
}

/** Counts and sats of one ledger's ignored entries, and the guard at its end. */
export function summarizeSmallPayments(
  ledger: LightningLedger,
  ignored: (entry: LightningEntry) => boolean,
): SmallPaymentSummary {
  const summary: SmallPaymentSummary = {
    counterpartyId: ledger.counterpartyId,
    count: 0,
    receipts: 0,
    payments: 0,
    inSats: 0,
    outSats: 0,
    enteredSats: 0,
    guard: false,
  };
  let inMsat = 0;
  let outMsat = 0;
  let enteredMsat = 0;
  for (const entry of ledger.entries) {
    if (entry.msat > 0) enteredMsat += entry.msat;
    if (!ignored(entry)) continue;
    summary.count++;
    if (entry.msat > 0) {
      summary.receipts++;
      inMsat += entry.msat;
    } else {
      summary.payments++;
      outMsat -= entry.msat;
    }
  }
  summary.inSats = msatToSats(inMsat);
  summary.outSats = msatToSats(outMsat);
  summary.enteredSats = msatToSats(enteredMsat);
  summary.guard = inMsat > 0 && inMsat > enteredMsat * SMALL_RECEIPT_GUARD_SHARE;
  return summary;
}

/** Entries a later step must not ignore, by `lightningEntryKey`. */
export type AnsweredEntries = ReadonlySet<string>;

/** Ignored entries of every ledger, by `lightningEntryKey`: small and not `answered`. */
export function ignoredLightningEntries(
  records: LightningRecords | undefined,
  rule: SmallPaymentRule,
  answered: AnsweredEntries,
): Set<string> {
  const ignored = new Set<string>();
  if (!records || !rule.thresholdEur || !rule.series) return ignored;
  for (const ledger of records.ledgers)
    for (const entry of ledger.entries) {
      const key = lightningEntryKey({ counterpartyId: ledger.counterpartyId, entryId: entry.id });
      if (!answered.has(key) && isSmallLightningEntry(entry, rule)) ignored.add(key);
    }
  return ignored;
}

// ---- Edits ---------------------------------------------------------------------------------

/** Set "Ignore Lightning payments under" (0: off by choice). One undoable edit. */
export function setSmallPaymentThreshold(
  workspace: Workspace,
  value: SmallPaymentThresholdEur,
): Workspace {
  if (!SMALL_PAYMENT_THRESHOLDS_EUR.includes(value))
    throw new Error('Choose off, 1, 10, 100 or 1000 EUR.');
  if (workspace.lightning?.settings?.ignoreBelowEur === value) return workspace;
  return {
    ...workspace,
    lightning: {
      ...workspace.lightning,
      ledgers: workspace.lightning?.ledgers ?? [],
      settings: { ...workspace.lightning?.settings, ignoreBelowEur: value },
    },
  };
}

/**
 * Decision T3: the edit that adds a workspace's first Lightning ledger also writes the default
 * threshold (EUR 100) when none was chosen. A workspace that already had a ledger, or whose
 * user chose a value (off included), is left as it is.
 */
export function withFirstLedgerThreshold<T extends Pick<Workspace, 'lightning'>>(
  before: Pick<Workspace, 'lightning'>,
  after: T,
): T {
  if (before.lightning?.ledgers.length || before.lightning?.settings?.ignoreBelowEur !== undefined)
    return after;
  if (!after.lightning?.ledgers.length) return after;
  return {
    ...after,
    lightning: {
      ...after.lightning,
      settings: {
        ...after.lightning.settings,
        ignoreBelowEur: DEFAULT_SMALL_PAYMENT_THRESHOLD_EUR,
      },
    },
  };
}

/** Whether `ref` is an ignored entry of `ignored`. */
export const isIgnoredEntry = (ignored: ReadonlySet<string>, ref: LightningEntryRef) =>
  ignored.has(lightningEntryKey(ref));
