// Shared row-to-draft helpers for the venue importers.

import { isFiatMovement } from '../tradeKinds';
import type { SkippedImportRow, TradeDraft, TradeImportResult } from '../tradeDraft';
import { centsToAmount, fiatCurrency, parseCents, parseSats } from './amounts';

/** Collects drafts and skipped rows for one file. Every row ends up in exactly one list. */
export class ImportCollector {
  private readonly drafts: TradeDraft[] = [];
  private readonly lines: number[] = [];
  private readonly warnings: Record<number, string[]> = {};
  private readonly skipped: SkippedImportRow[] = [];
  constructor(
    readonly source: string,
    private readonly timeZone?: string,
  ) {}

  skip(line: number, reason: string, ignored = false) {
    this.skipped.push(ignored ? { line, reason, ignored } : { line, reason });
  }

  /** Leaves out a row that has no place in a bitcoin ledger, such as an altcoin booking. */
  leaveOut(line: number, leftOut: NonNullable<SkippedImportRow['leftOut']>) {
    const reason =
      'asset' in leftOut
        ? 'Not Bitcoin: ' + leftOut.asset
        : 'Account entry without amount: ' + leftOut.accountEntry;
    this.skipped.push({ line, reason, leftOut });
  }

  /** Adds a draft after checking the invariants of the contract; a broken row is skipped.
   * `warnings` are points the preview shows beside the row without leaving it out. */
  add(line: number, draft: Omit<TradeDraft, 'source'>, warnings: readonly string[] = []) {
    if (isFiatMovement(draft.kind)) {
      if (draft.sats !== 0 || !draft.fiatCurrency || !(draft.fiatAmount && draft.fiatAmount > 0)) {
        this.skip(line, 'Check the fiat amount and currency');
        return;
      }
    } else if (
      !(isFiatFee(draft) && draft.sats === 0) &&
      (!Number.isSafeInteger(draft.sats) || draft.sats <= 0)
    ) {
      this.skip(line, 'No bitcoin amount');
      return;
    }
    if (!draft.occurredAt) {
      this.skip(line, 'Date not recognised');
      return;
    }
    const clean = Object.fromEntries(
      Object.entries({ source: this.source, ...draft }).filter(
        ([, value]) => value !== undefined && value !== '',
      ),
    ) as unknown as TradeDraft;
    if (
      clean.occurredAt.length === 10 &&
      !clean.externalRef &&
      this.timeZone &&
      this.timeZone !== 'UTC'
    )
      clean.dateOnlyTimeZone = this.timeZone;
    const found = [...warnings, ...draftWarnings(clean)];
    if (found.length) this.warnings[this.drafts.length] = found;
    this.drafts.push(clean);
    this.lines.push(line);
  }

  /** Runs `parse` for one row, turning a thrown error into a skipped row. */
  row(line: number, parse: () => void) {
    try {
      parse();
    } catch (error) {
      this.skip(line, error instanceof Error ? error.message : 'Row not recognised');
    }
  }

  result(): TradeImportResult {
    return {
      source: this.source,
      drafts: this.drafts,
      skipped: this.skipped,
      lines: this.lines,
      warnings: this.warnings,
    };
  }
}

/** A fee booking charged in fiat: it may have no BTC amount (`sats` 0), and is saved without one. */
export const isFiatFee = (draft: {
  kind?: TradeDraft['kind'];
  feeAmount?: number;
  feeCurrency?: TradeDraft['feeCurrency'];
}) =>
  draft.kind === 'fee' &&
  !!draft.feeAmount &&
  draft.feeAmount > 0 &&
  !!draft.feeCurrency &&
  draft.feeCurrency !== 'BTC';

/** What a reviewer should check on a draft that is otherwise valid. */
export function draftWarnings(draft: TradeDraft): string[] {
  const warnings: string[] = [];
  if (draft.confirmSettlement)
    warnings.push(
      'Status is missing. Select this row only after confirming settlement in the exchange history.',
    );
  if ((draft.kind === 'buy' || draft.kind === 'sell') && draft.fiatAmount === undefined)
    warnings.push(
      draft.note && /\d [A-Z?]{1,5}\b/.test(draft.note)
        ? 'Currency not supported; the amount is kept in the note'
        : 'No fiat amount',
    );
  return warnings;
}

export const joinNotes = (...notes: (string | undefined)[]) =>
  notes.filter((note) => note && note.trim()).join(' · ') || undefined;

type FiatFields = Pick<TradeDraft, 'fiatAmount' | 'fiatCurrency' | 'note'>;
type FeeFields = Pick<TradeDraft, 'feeAmount' | 'feeCurrency' | 'note'>;

/**
 * Fiat fields for an amount in cents. An unsupported currency keeps the amount in the note
 * instead, so nothing from the export is lost; zero is no amount.
 */
export function fiatFields(cents: number | undefined, code: string): FiatFields {
  if (!cents) return {};
  const currency = fiatCurrency(code);
  if (currency) return { fiatAmount: centsToAmount(cents), fiatCurrency: currency };
  return { note: `${(Math.abs(cents) / 100).toFixed(2)} ${code.trim().toUpperCase() || '?'}` };
}

/** Fee fields from a fee cell in `code`: bitcoin fees become sats, fiat fees two decimals. */
export function feeFields(raw: string, code: string, decimal: '.' | ',' | 'auto' = '.'): FeeFields {
  const upper = code.trim().toUpperCase();
  if (isBitcoin(upper)) {
    const sats = Math.abs(parseSats(raw, decimal) ?? 0);
    return sats ? { feeAmount: sats, feeCurrency: 'BTC' } : {};
  }
  const cents = Math.abs(parseCents(raw, decimal) ?? 0);
  if (!cents) return {};
  const currency = fiatCurrency(upper);
  if (currency) return { feeAmount: cents / 100, feeCurrency: currency };
  return { note: `Fee ${(cents / 100).toFixed(2)} ${upper || '?'}` };
}

/** Merges fiat and fee fields with a row note, keeping every note. */
export function amounts(fiat: FiatFields, fee: FeeFields, note?: string) {
  return { ...fiat, ...fee, note: joinNotes(note, fiat.note, fee.note) };
}

/** Bitcoin as venues name it: BTC, XBT (Kraken), XXBT (Kraken ledger). */
export const isBitcoin = (code: string) =>
  ['BTC', 'XBT', 'XXBT'].includes(code.trim().toUpperCase());

/** True when `value` is a 64-character transaction id. */
export const isTxid = (value: string) => /^[0-9a-f]{64}$/i.test(value);
