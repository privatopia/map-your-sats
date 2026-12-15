// The rows a bank file offers for ticking. A row lives only in memory while the user picks the
// payments that were bitcoin trades; only ticked rows become `FiatPayment`s, and the statement's
// account number, balances and every unticked row are dropped with the parse result.
//
// A row never carries an IBAN, BIC or balance: parsers do not read those columns, and the free
// text and the reference of a row have IBAN- and BIC-shaped groups removed.

import {
  isFiatPaymentAmount,
  isFiatPaymentDate,
  MAX_FIAT_PAYMENT_NOTE,
  MAX_FIAT_PAYMENT_PLATFORM,
  MAX_FIAT_PAYMENT_REF,
  normalizeBankReference,
  withoutAccountData,
  type FiatCurrency,
  type FiatPayment,
  type FiatPaymentDirection,
  type FiatPaymentSource,
} from '../fiatPayments';

/** One booked payment from a statement, offered for ticking. */
export interface BankRow {
  /** 1-based line (CSV) or entry number (CAMT) in the file, also the row's key in the preview. */
  line: number;
  date: string;
  amount: number;
  currency: FiatCurrency;
  direction: FiatPaymentDirection;
  /** The statement's own reference, if it has one. */
  externalRef?: string;
  /** Counterparty and purpose as the statement words them, for the preview only. It is saved
   * only if the user keeps it as the note. */
  description?: string;
  /** Points the preview shows beside the row. */
  warnings?: string[];
}

export interface SkippedBankRow {
  line: number;
  reason: string;
}

export interface BankImportResult {
  source: Exclude<FiatPaymentSource, 'manual'>;
  /** The format that read the file, such as `revolut` or `camt.053.001.08`. */
  format: string;
  rows: BankRow[];
  skipped: SkippedBankRow[];
  /** Notes about the whole file, such as an unchecked format version. */
  notices: string[];
}

/** Collects rows and skipped lines for one file. Every data line ends up in one list. */
export class BankRowCollector {
  readonly rows: BankRow[] = [];
  readonly skipped: SkippedBankRow[] = [];
  readonly notices: string[] = [];

  skip(line: number, reason: string) {
    this.skipped.push({ line, reason });
  }

  /** Adds a row after checking date and amount; a row that fails is skipped instead. */
  add(row: BankRow) {
    if (!isFiatPaymentDate(row.date)) return this.skip(row.line, 'Date not recognised');
    if (!isFiatPaymentAmount(row.amount)) return this.skip(row.line, 'Amount not recognised');
    const description = row.description ? withoutAccountData(row.description) : '';
    // A reference is statement text too: a mapped column or a bank's reference element may
    // carry account data, and only a reference without it is kept.
    const reference = normalizeBankReference(row.externalRef ?? '');
    const externalRef =
      reference && withoutAccountData(reference) === reference
        ? reference.slice(0, MAX_FIAT_PAYMENT_REF)
        : undefined;
    this.rows.push({
      line: row.line,
      date: row.date,
      amount: row.amount,
      currency: row.currency,
      direction: row.direction,
      ...(externalRef && { externalRef }),
      ...(description && { description: description.slice(0, MAX_FIAT_PAYMENT_NOTE) }),
      ...(row.warnings?.length && { warnings: row.warnings }),
    });
  }

  /** Runs `read` for one line and records a thrown error as the skip reason. */
  row(line: number, read: () => void) {
    try {
      read();
    } catch (error) {
      this.skip(line, error instanceof Error ? error.message : 'Row not readable');
    }
  }

  result(source: BankImportResult['source'], format: string): BankImportResult {
    return { source, format, rows: this.rows, skipped: this.skipped, notices: this.notices };
  }
}

/** What the user chose for one ticked row. Fields left out stay unset on the payment. */
export interface BankRowPick {
  line: number;
  /** The note to keep. The row's description is kept only when passed here. */
  note?: string;
  platform?: string;
  counterpartyId?: string;
}

/**
 * The payments to save from the ticked rows of `result`: one open payment per pick, in file
 * order. Unticked rows are not returned, and nothing else of the file is carried along.
 */
export function paymentsFromTickedRows(
  result: Pick<BankImportResult, 'rows' | 'source'>,
  picks: readonly BankRowPick[],
  createId: () => string = () => crypto.randomUUID(),
): FiatPayment[] {
  const chosen = new Map(picks.map((pick) => [pick.line, pick]));
  const payments: FiatPayment[] = [];
  for (const row of result.rows) {
    const pick = chosen.get(row.line);
    if (!pick) continue;
    const note =
      pick.note === undefined ? '' : withoutAccountData(pick.note).slice(0, MAX_FIAT_PAYMENT_NOTE);
    const platform = pick.platform?.trim().slice(0, MAX_FIAT_PAYMENT_PLATFORM);
    payments.push({
      id: createId(),
      date: row.date,
      amount: row.amount,
      currency: row.currency,
      direction: row.direction,
      ...(platform && { platform }),
      ...(pick.counterpartyId && { counterpartyId: pick.counterpartyId }),
      ...(note && { note }),
      source: result.source,
      ...(row.externalRef && { externalRef: row.externalRef }),
      status: 'open',
    });
  }
  return payments;
}

/** A signed amount in cents as the positive two-decimal amount and direction of a row:
 * negative is money that left the account (paid), positive money that came in (received). */
export function signedCents(cents: number): { amount: number; direction: FiatPaymentDirection } {
  return { amount: Math.abs(cents) / 100, direction: cents < 0 ? 'paid' : 'received' };
}
