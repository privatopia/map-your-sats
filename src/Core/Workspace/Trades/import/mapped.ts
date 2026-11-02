// Generic CSV importer for exports no venue importer recognises: the user maps columns.

import type { FiatCurrency, TradeDraftKind, TradeImporter } from '../tradeDraft';
import { parseCents, parseSats } from './amounts';
import { detectDelimiter, normalizeHeader, parseCsv, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isTxid } from './drafts';

/** How the columns of an unknown export map onto a draft. Column names are header texts. */
export interface ColumnMapping {
  date: string;
  /** Bitcoin amount, in BTC. */
  btc: string;
  /** Column naming the kind (buy, sell, ...). Without it, `fixedKind` applies to every row. */
  kind?: string;
  /** `'sign'` reads a positive bitcoin amount as a buy and a negative one as a sell. */
  fixedKind?: TradeDraftKind | 'sign';
  fiat?: string;
  currency?: string;
  fixedCurrency?: FiatCurrency;
  fee?: string;
  feeCurrency?: string;
  fixedFeeCurrency?: FiatCurrency | 'BTC';
  reference?: string;
  txid?: string;
  address?: string;
  note?: string;
  /** Decimal separator of the amounts; `'auto'` reads both styles. */
  decimal: '.' | ',' | 'auto';
  /** Read `01/03/2025` as January 3 rather than 1 March. */
  monthFirst?: boolean;
}

export const MAPPED_SOURCE = 'csv';

/** The header cells of an unknown export, in file order. */
export function csvHeaders(text: string): string[] {
  const first = parseCsv(text.slice(0, 65_536), detectDelimiter(text))[0];
  return first ? first.cells.map((cell) => cell.trim()).filter(Boolean) : [];
}

const KIND_WORDS: [RegExp, TradeDraftKind][] = [
  [/withdraw|send|sent|auszahlung|retrait/, 'withdrawal'],
  [/deposit|receive|einzahlung|dépôt|depot/, 'deposit'],
  [/\bbuy|bought|purchase|kauf|achat|kupno/, 'buy'],
  [/\bsell|sold|sale|verkauf|vente|sprzeda/, 'sell'],
  [/\bfee|gebühr|frais/, 'fee'],
];

/** The draft kind a cell such as "Buy", "Verkauf" or "Withdrawal" names. */
export function kindFromText(text: string): TradeDraftKind | undefined {
  const lower = text.trim().toLowerCase();
  if (lower.startsWith('verkauf')) return 'sell';
  return KIND_WORDS.find(([pattern]) => pattern.test(lower))?.[1];
}

/** A first guess at the mapping from header names, for the user to correct. */
export function suggestMapping(headers: readonly string[]): ColumnMapping {
  const find = (...patterns: RegExp[]) =>
    patterns
      .map((pattern) => headers.find((header) => pattern.test(normalizeHeader(header))))
      .find(Boolean);
  const kind = find(/^(type|side|kind|transaction type|art|typ)$/, /type|side/);
  return {
    date: find(/^(date|time|timestamp|datetime|datum)/, /date|time/) ?? '',
    btc: find(/^(amount )?btc$/, /btc|bitcoin|quantity|amount asset|menge/, /^amount$/) ?? '',
    kind,
    fixedKind: kind ? undefined : 'buy',
    fiat: find(/^(amount )?(eur|usd|chf|gbp)$/, /fiat|total|subtotal|cost|value|betrag/),
    currency: find(/^(currency|fiat currency|währung|fiat)$/),
    fixedCurrency: 'EUR',
    fee: find(/^fees?( amount)?$/, /fee|gebühr/),
    feeCurrency: find(/fee (currency|asset|coin)/),
    reference: find(/^(id|transaction id|order id|reference|ref|refid|trade id)$/),
    txid: find(/txid|transaction hash|tx hash/),
    address: find(/address|destination|adresse/),
    note: find(/^(note|notes|description|comment)$/),
    decimal: 'auto',
  };
}

/** A one-off importer for `mapping`. It never auto-detects. */
export function createMappedImporter(mapping: ColumnMapping): TradeImporter {
  return {
    id: MAPPED_SOURCE,
    label: 'Other CSV (mapped columns)',
    detect: () => false,
    parse(text) {
      const out = new ImportCollector(MAPPED_SOURCE);
      const table = readCsvTable(text, [mapping.date, mapping.btc], detectDelimiter(text));
      if (!table) {
        out.skip(1, 'Mapped columns not found in the header');
        return out.result();
      }
      const column = (name?: string) => (name ? normalizeHeader(name) : '');
      for (const row of table.rows)
        out.row(row.line, () => {
          const signed = parseSats(row.get(column(mapping.btc)), mapping.decimal) ?? 0;
          const kind = mapping.kind
            ? kindFromText(row.get(column(mapping.kind)))
            : mapping.fixedKind === 'sign'
              ? signed < 0
                ? 'sell'
                : 'buy'
              : mapping.fixedKind;
          if (!kind) return out.skip(row.line, 'Type not recognised');
          const currency = mapping.currency
            ? row.get(column(mapping.currency))
            : (mapping.fixedCurrency ?? '');
          const feeCurrency =
            (mapping.feeCurrency
              ? row.get(column(mapping.feeCurrency))
              : mapping.fixedFeeCurrency) || currency;
          const txid = row.get(column(mapping.txid));
          out.add(row.line, {
            kind,
            externalRef: row.get(column(mapping.reference)) || undefined,
            occurredAt:
              parseTimestamp(row.get(column(mapping.date)), { monthFirst: mapping.monthFirst }) ??
              '',
            sats: Math.abs(signed),
            txid: isTxid(txid) ? txid.toLowerCase() : undefined,
            address: row.get(column(mapping.address)) || undefined,
            ...amounts(
              mapping.fiat
                ? fiatFields(parseCents(row.get(column(mapping.fiat)), mapping.decimal), currency)
                : {},
              mapping.fee
                ? feeFields(row.get(column(mapping.fee)), feeCurrency, mapping.decimal)
                : {},
              row.get(column(mapping.note)) || undefined,
            ),
          });
        });
      return out.result();
    },
  };
}
