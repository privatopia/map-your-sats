import { isFiatMovement, isBtcCredit } from '../tradeKinds';
// Generic CSV importer for exports no venue importer recognises: the user maps columns to the
// fields the ledger knows, the distinct values of the type column to trade kinds, and the number
// and date formats of the file.

import type { FiatCurrency, TradeDraftKind, TradeImporter } from '../tradeDraft';
import {
  currencyInAmount,
  decimalToUnits,
  fiatCurrency,
  parseCents,
  parseSats,
  plainDecimal,
} from './amounts';
import { detectDelimiter, normalizeHeader, parseCsv, readCsvTable } from './csv';
import { detectDateOrder, parseTimestamp, type DateOrder } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isBitcoin, isTxid } from './drafts';
import { MAX_MONEY_SATS } from '../../../Bitcoin/amount';

/**
 * What a value of the type column means. `buy-sell` and `deposit-withdrawal` take the direction
 * from the sign of the bitcoin amount (Kraken ledgers write "trade" for both sides).
 */
export type KindChoice = TradeDraftKind | 'buy-sell' | 'deposit-withdrawal' | 'ignore';

export const KIND_CHOICES = [
  'buy',
  'sell',
  'withdrawal',
  'deposit',
  'fee',
  'affiliate-credit',
  'rebate-credit',
  'fiat-deposit',
  'fiat-withdrawal',
  'fiat-affiliate',
  'fiat-rebate',
  'buy-sell',
  'deposit-withdrawal',
  'ignore',
] as const satisfies readonly KindChoice[];

export type AmountUnit = 'btc' | 'mbtc' | 'sats';
export const AMOUNT_UNITS = ['btc', 'mbtc', 'sats'] as const satisfies readonly AmountUnit[];
export type DecimalStyle = '.' | ',' | 'auto';

/** How the columns of an unknown export map onto a draft. Column names are header texts. */
export interface ColumnMapping {
  date: string;
  /** Bitcoin amount, in `unit` (BTC unless set). */
  btc: string;
  /** Column naming the kind (buy, sell, ...). Without it, `fixedKind` applies to every row. */
  kind?: string;
  /**
   * What each value of the kind column means, keyed by `valueKey(cell)`. A value without an
   * entry falls back to the keyword guess of `suggestKind`.
   */
  kindValues?: Record<string, KindChoice>;
  /** `'sign'` reads a positive bitcoin amount as a buy and a negative one as a sell. Every row
   * is a buy when neither this nor `kind` is set. */
  fixedKind?: TradeDraftKind | 'sign';
  fiat?: string;
  currency?: string;
  /** Currency of every row without a currency column; EUR when absent. */
  fixedCurrency?: FiatCurrency;
  fee?: string;
  feeCurrency?: string;
  fixedFeeCurrency?: FiatCurrency | 'BTC';
  reference?: string;
  txid?: string;
  address?: string;
  note?: string;
  counterparty?: string;
  paymentAccount?: string;
  /** Own wallet or venue account of each row. */
  account?: string;
  /** Premium over the market price, in percent. */
  premium?: string;
  /** Decimal separator of the amounts; `'auto'` reads both styles. */
  decimal: DecimalStyle;
  /** Unit of the bitcoin amount and of bitcoin fees; BTC when absent. */
  unit?: AmountUnit;
  /**
   * `'outflow'` (the default) reads a negative bitcoin amount as money leaving: it decides
   * `buy-sell` and `deposit-withdrawal`, and a buy or deposit with one is flagged. `'ignore'`
   * reads every amount as positive.
   */
  sign?: 'outflow' | 'ignore';
  /** Order of numeric dates; detected from the file when absent. */
  dateOrder?: DateOrder;
  /** Read `01/03/2025` as January 3 rather than 1 March. Superseded by `dateOrder`. */
  monthFirst?: boolean;
  /** IANA zone of times written without one; UTC when absent. */
  timeZone?: string;
}

/** Mapping fields that hold a column name. */
export type MappedColumnField =
  | 'date'
  | 'kind'
  | 'btc'
  | 'fiat'
  | 'currency'
  | 'fee'
  | 'feeCurrency'
  | 'txid'
  | 'address'
  | 'reference'
  | 'note'
  | 'counterparty'
  | 'paymentAccount'
  | 'account'
  | 'premium';

/** The target fields a column can map to, in the order the mapping screen lists them. */
export const MAPPED_COLUMN_FIELDS: readonly { field: MappedColumnField; label: string }[] = [
  { field: 'date', label: 'Date and time' },
  { field: 'kind', label: 'Type' },
  { field: 'btc', label: 'BTC amount' },
  { field: 'fiat', label: 'Fiat amount' },
  { field: 'currency', label: 'Fiat currency' },
  { field: 'fee', label: 'Fee' },
  { field: 'feeCurrency', label: 'Fee currency' },
  { field: 'txid', label: 'Transaction ID' },
  { field: 'address', label: 'Address' },
  { field: 'reference', label: 'Reference' },
  { field: 'note', label: 'Note' },
  { field: 'counterparty', label: 'Counterparty' },
  { field: 'paymentAccount', label: 'Payment account' },
  { field: 'account', label: 'Wallet or venue account' },
  { field: 'premium', label: 'Premium %' },
];

export const MAPPED_SOURCE = 'csv';
const MAX_DISTINCT_VALUES = 200;

/** The header cells of an unknown export, in file order. */
export function csvHeaders(text: string): string[] {
  const first = parseCsv(text.slice(0, 65_536), detectDelimiter(text))[0];
  return first ? first.cells.map((cell) => cell.trim()).filter(Boolean) : [];
}

/** The key a cell value is mapped under: trimmed, lowercase, single spaces. */
export const valueKey = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

/** Each header with the first non-empty values below it, for the mapping screen. */
export function columnSamples(text: string, count = 3): { header: string; samples: string[] }[] {
  const headers = csvHeaders(text);
  const table = readCsvTable(text, headers.slice(0, 1), detectDelimiter(text));
  return headers.map((header) => ({
    header,
    samples: (table?.rows ?? [])
      .map((row) => row.get(header))
      .filter(Boolean)
      .slice(0, count),
  }));
}

/** The distinct values of `column` by first appearance, with how many rows carry each. Empty
 * cells count under `''`. At most 200 values are listed. */
export function distinctValues(text: string, column: string): { value: string; rows: number }[] {
  const table = readCsvTable(text, [column], detectDelimiter(text));
  const found = new Map<string, { value: string; rows: number }>();
  for (const row of table?.rows ?? []) {
    const value = row.get(column);
    const key = valueKey(value);
    const entry = found.get(key);
    if (entry) entry.rows++;
    else if (found.size < MAX_DISTINCT_VALUES) found.set(key, { value, rows: 1 });
  }
  return [...found.values()];
}

/** Keyword hints in English and German, with common French, Spanish, Italian, Dutch and Polish
 * words. The first match wins, so the more specific words come first. */
const KIND_HINTS: [RegExp, KindChoice][] = [
  [/zins|interest|reward|staking|prämie|bonus|cashback|airdrop|dividend/, 'ignore'],
  [/^verkauf|^sell|sold|^sale|verkocht|vente|venta|vendita|sprzeda/, 'sell'],
  [/gebühr|gebuehr|^fees?\b|frais|comisi|commission|kosten|opłat/, 'fee'],
  [
    /auszahlung|abhebung|withdraw|^send|\bsent\b|ausgang|outgoing|retrait|retiro|prelievo|opname|wypłat/,
    'withdrawal',
  ],
  [
    /einzahlung|deposit|receive|eingang|incoming|gutschrift|dépôt|depot|depósito|deposito|storting|wpłat/,
    'deposit',
  ],
  [/kauf|\bbuy|bought|purchase|achat|compra|acquisto|gekocht|kupno|zakup/, 'buy'],
  [/^trade$|^handel$|^exchange$|^tausch$|^swap$/, 'buy-sell'],
  [
    /transfer|überweisung|ueberweisung|umbuchung|movement|virement|transferencia/,
    'deposit-withdrawal',
  ],
];

/** The kind a cell such as "Kauf", "Verkauf", "Auszahlung" or "Purchase" most likely names. */
export function suggestKind(text: string): KindChoice | undefined {
  const lower = valueKey(text);
  if (!lower) return undefined;
  return KIND_HINTS.find(([pattern]) => pattern.test(lower))?.[1];
}

/** The draft kind a cell names, ignoring sign-dependent and ignore suggestions. */
export function kindFromText(text: string): TradeDraftKind | undefined {
  const choice = suggestKind(text);
  return choice && choice !== 'ignore' && choice !== 'buy-sell' && choice !== 'deposit-withdrawal'
    ? choice
    : undefined;
}

/** Suggested meanings for the distinct values of a type column, for the user to correct. */
export function suggestKindValues(values: readonly string[]): Record<string, KindChoice> {
  const suggestions: Record<string, KindChoice> = {};
  for (const value of values) {
    const choice = suggestKind(value);
    if (choice) suggestions[valueKey(value)] = choice;
  }
  return suggestions;
}

/** A first guess at the mapping from header names, for the user to correct. */
export function suggestMapping(headers: readonly string[], text?: string): ColumnMapping {
  const taken = new Set<string>();
  const find = (...patterns: RegExp[]) => {
    for (const pattern of patterns) {
      const header = headers.find(
        (candidate) => !taken.has(candidate) && pattern.test(normalizeHeader(candidate)),
      );
      if (header) {
        taken.add(header);
        return header;
      }
    }
    return undefined;
  };
  const date = find(/^(date|time|timestamp|datetime|datum|zeit|zeitpunkt)/, /date|time|datum/);
  const txid = find(
    /^(?:bitcoin|btc|blockchain|on[- ]chain) (?:txid|transaction id|transaction hash|tx hash|tx id)$/,
    /^(?:transaction hash|tx hash)$/,
  );
  const kind = find(
    /^(type|side|kind|transaction type|art|typ|transaktionstyp|buchungsart|vorgang|aktion)$/,
    /type|side|typ/,
  );
  const reference = find(
    /^(id|transaction id|txid|tx id|order id|ordertxid|reference|ref|refid|trade id|referenz)$/,
  );
  const feeCurrency = find(/fee (currency|asset|coin)|gebühr(en)?währung/);
  const fee = find(/^(fees?|gebühr|gebühren)( amount| btc| eur)?$/, /fee|gebühr/);
  const btc = find(
    /^(amount )?(btc|sats?|mbtc)$/,
    /btc|bitcoin|sats|quantity|amount asset|menge|anzahl/,
    /^amount$/,
  );
  const premium = find(/premium|aufschlag/);
  const currency = find(/^(currency|fiat currency|währung|fiat|waehrung)$/);
  const counterparty = find(
    /counterpart|gegenpartei|partner|seller|buyer|verkäufer|käufer|händler|merchant/,
  );
  const paymentAccount = find(
    /payment|paid (with|by|via)|bezahlt|zahlungs|zahlart|method|bank|konto|iban/,
  );
  const account = find(/^(account|wallet|venue|exchange|börse|boerse|depot)$/, /wallet|venue/);
  const fiat = find(
    /^(amount )?(eur|usd|chf|gbp)$/,
    /fiat|total|subtotal|cost|value|betrag|summe|preis gesamt/,
  );
  const address = find(/address|destination|adresse/);
  const note = find(/^(note|notes|description|comment|notiz|beschreibung|kommentar|memo)$/);
  const btcSamples = text && btc ? distinctValues(text, btc).map((entry) => entry.value) : [];
  const dateSamples = text && date ? distinctValues(text, date).map((entry) => entry.value) : [];
  const kindValues =
    text && kind ? suggestKindValues(distinctValues(text, kind).map((entry) => entry.value)) : {};
  return {
    date: date ?? '',
    btc: btc ?? '',
    kind,
    ...(kind && Object.keys(kindValues).length ? { kindValues } : {}),
    fixedKind: kind ? undefined : 'buy',
    fiat,
    currency,
    fixedCurrency: 'EUR',
    fee,
    feeCurrency,
    reference,
    txid,
    address,
    note,
    counterparty,
    paymentAccount,
    account,
    premium,
    decimal: 'auto',
    unit: detectUnit([btc ?? '', ...btcSamples]),
    ...(detectDateOrder(dateSamples) && { dateOrder: detectDateOrder(dateSamples) }),
  };
}

/** `mbtc` or `sats` when the header or the amounts say so, else BTC. */
function detectUnit(samples: readonly string[]): AmountUnit {
  if (samples.some((value) => /mbtc/i.test(value))) return 'mbtc';
  if (samples.some((value) => /sats?\b/i.test(value))) return 'sats';
  return 'btc';
}

/** The column field `header` is mapped to, if any. */
export function fieldOfColumn(
  mapping: ColumnMapping,
  header: string,
): MappedColumnField | undefined {
  return MAPPED_COLUMN_FIELDS.find(({ field }) => mapping[field] === header)?.field;
}

/** Maps `header` to `field` (or to nothing), keeping every field on at most one column. */
export function assignColumn(
  mapping: ColumnMapping,
  header: string,
  field: MappedColumnField | undefined,
): ColumnMapping {
  const next: ColumnMapping = { ...mapping };
  const previous = fieldOfColumn(mapping, header);
  if (previous === 'date' || previous === 'btc') next[previous] = '';
  else if (previous) next[previous] = undefined;
  if (!field) return next;
  next[field] = header;
  if (field === 'kind') next.fixedKind = undefined;
  if (field === 'currency') next.fixedCurrency = undefined;
  if (field === 'feeCurrency') next.fixedFeeCurrency = undefined;
  return next;
}

/** Signed sats from a bitcoin amount cell in `unit`. Undefined for an empty cell. */
export function parseBitcoin(
  raw: string,
  unit: AmountUnit = 'btc',
  decimal: DecimalStyle = '.',
): number | undefined {
  if (unit === 'btc') return parseSats(raw, decimal);
  const plain = plainDecimal(raw, decimal);
  if (plain === undefined) return undefined;
  // mBTC: 1 mBTC = 100,000 sats, so five decimals; sats are whole.
  const sats = decimalToUnits(plain, unit === 'mbtc' ? 5 : 0);
  if (sats > BigInt(MAX_MONEY_SATS) || sats < -BigInt(MAX_MONEY_SATS))
    throw new Error('Bitcoin amount exceeds the supply.');
  return Number(sats);
}

/** A premium cell such as "4.5 %" or "-2,1" as a number, or undefined. */
function parsePercent(raw: string, decimal: DecimalStyle): number | undefined {
  const plain = plainDecimal(raw, decimal);
  if (plain === undefined) return undefined;
  const value = Number(plain);
  return Number.isFinite(value) && Math.abs(value) <= 1000 ? value : undefined;
}

/** The fiat currency a cell names, by code or symbol ("€"). */
function currencyOf(cell: string): string {
  return fiatCurrency(cell) ?? currencyInAmount(cell) ?? cell;
}

const DIRECTION: Partial<Record<TradeDraftKind, 'in' | 'out'>> = {
  buy: 'in',
  'affiliate-credit': 'in',
  'rebate-credit': 'in',
  deposit: 'in',
  sell: 'out',
  withdrawal: 'out',
};

const KIND_NAMES: Record<TradeDraftKind, string> = {
  buy: 'buy',
  sell: 'sell',
  withdrawal: 'withdrawal',
  deposit: 'deposit',
  fee: 'fee',
  'affiliate-credit': 'BTC affiliate credit',
  'rebate-credit': 'BTC rebate',
  'fiat-deposit': 'Fiat deposit',
  'fiat-withdrawal': 'Fiat withdrawal',
  'fiat-affiliate': 'Fiat affiliate credit',
  'fiat-rebate': 'Fiat rebate',
};

/** A cell that stands for no amount: blank, or dashes. */
const PLACEHOLDER = /^[\s\-\u2013\u2014]*$/;

/** The date order a mapping reads, from `dateOrder` or the older `monthFirst`. */
export const mappingDateOrder = (mapping: ColumnMapping): DateOrder =>
  mapping.dateOrder ?? (mapping.monthFirst ? 'mdy' : 'dmy');

/** A one-off importer for `mapping`. It never auto-detects. */
export function createMappedImporter(mapping: ColumnMapping): TradeImporter {
  return {
    id: MAPPED_SOURCE,
    label: 'Other CSV (mapped columns)',
    detect: () => false,
    parse(text) {
      const out = new ImportCollector(MAPPED_SOURCE, mapping.timeZone);
      const table = readCsvTable(text, [mapping.date, mapping.btc], detectDelimiter(text));
      if (!table) {
        out.skip(1, 'Mapped columns not found in the header');
        return out.result();
      }
      const column = (name?: string) => (name ? normalizeHeader(name) : '');
      const unit = mapping.unit ?? 'btc';
      const outflowSign = (mapping.sign ?? 'outflow') === 'outflow';
      const timestampOptions = {
        monthFirst: mappingDateOrder(mapping) === 'mdy',
        timeZone: mapping.timeZone,
      };
      for (const row of table.rows)
        out.row(row.line, () => {
          const amountCell = row.get(column(mapping.btc));
          const read = parseBitcoin(amountCell, unit, mapping.decimal);
          // A dash or blank stands for no amount; any other text that is no amount is an error,
          // not a row without BTC.
          const unreadable = read === undefined && !PLACEHOLDER.test(amountCell);
          const parsed = read ?? 0;
          const signed = outflowSign ? parsed : Math.abs(parsed);
          const typeCell = mapping.kind ? row.get(column(mapping.kind)) : '';
          const choice: KindChoice | undefined = mapping.kind
            ? (mapping.kindValues?.[valueKey(typeCell)] ?? suggestKind(typeCell))
            : mapping.fixedKind === 'sign'
              ? 'buy-sell'
              : (mapping.fixedKind ?? 'buy');
          if (choice === 'ignore')
            return out.skip(row.line, `Type "${typeCell.trim()}" is ignored`, true);
          const kind: TradeDraftKind | undefined =
            choice === 'buy-sell'
              ? signed < 0
                ? 'sell'
                : 'buy'
              : choice === 'deposit-withdrawal'
                ? signed < 0
                  ? 'withdrawal'
                  : 'deposit'
                : choice;
          if (!kind)
            return out.skip(
              row.line,
              typeCell.trim() ? `Type "${typeCell.trim()}" is not mapped` : 'No type',
            );
          if (unreadable && !isFiatMovement(kind))
            return out.skip(row.line, 'BTC amount not recognised');
          const warnings: string[] = [];
          if (outflowSign && signed < 0 && DIRECTION[kind] === 'in')
            warnings.push(`Negative amount on a ${KIND_NAMES[kind]}`);
          const currency = mapping.currency
            ? currencyOf(row.get(column(mapping.currency)))
            : (mapping.fixedCurrency ?? 'EUR');
          const feeCurrency =
            (mapping.feeCurrency
              ? currencyOf(row.get(column(mapping.feeCurrency)))
              : mapping.fixedFeeCurrency) || currency;
          const feeCell = mapping.fee ? row.get(column(mapping.fee)) : '';
          const bitcoinFee = isBitcoin(feeCurrency) && unit !== 'btc' && feeCell;
          const feeSats = bitcoinFee
            ? Math.abs(parseBitcoin(feeCell, unit, mapping.decimal) ?? 0)
            : 0;
          const txid = row.get(column(mapping.txid));
          const premiumCell = mapping.premium ? row.get(column(mapping.premium)) : '';
          const premiumPercent = premiumCell
            ? parsePercent(premiumCell, mapping.decimal)
            : undefined;
          if (premiumCell && premiumPercent === undefined) warnings.push('Premium not read');
          const dateCell = row.get(column(mapping.date));
          const occurredAt = parseTimestamp(dateCell, timestampOptions);
          if (!occurredAt && dateCell)
            return out.skip(row.line, `Date "${dateCell}" not recognised`);
          if (
            isFiatMovement(kind) &&
            amountCell &&
            parseBitcoin(amountCell, unit, mapping.decimal) !== 0
          )
            return out.skip(row.line, 'A fiat movement cannot include a BTC amount');
          if (isBtcCredit(kind) && parsed <= 0)
            return out.skip(row.line, 'A BTC credit needs a positive amount');
          // A fee row without BTC is a fiat fee when its fee cell holds one.
          const fiatFee =
            kind === 'fee' && !parsed && feeCell && !isBitcoin(feeCurrency)
              ? feeFields(feeCell, feeCurrency, mapping.decimal)
              : undefined;
          if (!isFiatMovement(kind) && !amountCell && !fiatFee?.feeAmount)
            return out.skip(row.line, 'No BTC amount');
          out.add(
            row.line,
            {
              kind,
              externalRef: row.get(column(mapping.reference)) || undefined,
              occurredAt: occurredAt ?? '',
              sats: isFiatMovement(kind) ? 0 : Math.abs(signed),
              txid: isTxid(txid) ? txid.toLowerCase() : undefined,
              address: row.get(column(mapping.address)) || undefined,
              premiumPercent,
              counterpartyName: row.get(column(mapping.counterparty)) || undefined,
              paymentAccountName: row.get(column(mapping.paymentAccount)) || undefined,
              accountName: row.get(column(mapping.account)) || undefined,
              ...amounts(
                mapping.fiat
                  ? fiatFields(parseCents(row.get(column(mapping.fiat)), mapping.decimal), currency)
                  : {},
                kind === 'fee' && !feeCell
                  ? // A fee row's own BTC amount is the fee, as other importers book it.
                    { feeAmount: Math.abs(signed), feeCurrency: 'BTC' }
                  : bitcoinFee
                    ? feeSats
                      ? { feeAmount: feeSats, feeCurrency: 'BTC' }
                      : {}
                    : mapping.fee
                      ? feeFields(feeCell, feeCurrency, mapping.decimal)
                      : {},
                row.get(column(mapping.note)) || undefined,
              ),
            },
            warnings,
          );
        });
      return out.result();
    },
  };
}
