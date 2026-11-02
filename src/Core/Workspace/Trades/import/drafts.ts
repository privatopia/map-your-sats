// Shared row-to-draft helpers for the venue importers.

import type { TradeDraft, TradeImportResult } from '../tradeDraft';
import { centsToAmount, fiatCurrency, parseCents, parseSats } from './amounts';

/** Collects drafts and skipped rows for one file. Every row ends up in exactly one list. */
export class ImportCollector {
  private readonly drafts: TradeDraft[] = [];
  private readonly skipped: { line: number; reason: string }[] = [];
  constructor(readonly source: string) {}

  skip(line: number, reason: string) {
    this.skipped.push({ line, reason });
  }

  /** Adds a draft after checking the invariants of the contract; a broken row is skipped. */
  add(line: number, draft: Omit<TradeDraft, 'source'>) {
    if (!Number.isSafeInteger(draft.sats) || draft.sats <= 0) {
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
    this.drafts.push(clean);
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
    return { source: this.source, drafts: this.drafts, skipped: this.skipped };
  }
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
