import { isFiatMovement, isBtcCredit } from './tradeKinds';
import {
  fifoYearStatus,
  periodGain,
  section23Limit,
  section23Result,
  uncoveredBooking,
  type FifoYear,
  type TaxSlice,
} from './germanFifo';
import { germanDate } from './lots';
import { linkedFeeBookings } from './pooledFifo';
import { unknownWalletName } from '../Annotations/ownWallets';
import type { ProvenanceResult } from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { counterpartyLabel, type LedgerRow } from './ledger';
import type { FiatAmountSource } from './tradeRecords';
import type { FifoStep, FifoTrace } from './fifoSteps';
import type { LightningPaymentsOutsideFifo } from './lightningPaymentTrades';
import { bitcoinWalletViews } from '../Wallets/walletKinds';

/**
 * Plain-text exports of the ledger. Every file is unencrypted; the UI says so before saving.
 * A payment account is exported by name only: its IBAN digits never leave the workspace.
 */

export interface TradeNames {
  location: (pool: string) => string;
  holder: (row: LedgerRow) => string;
  counterparty: (id: string | undefined) => string;
  paymentAccount: (id: string | undefined) => string;
  account: (id: string | undefined) => string;
}

export function tradeNames(
  workspace: Pick<Workspace, 'annotations' | 'trades' | 'wallets'>,
): TradeNames {
  const wallets = new Map(
    bitcoinWalletViews(workspace.wallets).map((wallet) => [wallet.id, wallet.name]),
  );
  const accounts = new Map(
    (workspace.trades?.venueAccounts ?? []).map((account) => [
      account.id,
      counterpartyLabel(workspace, account.counterpartyId) ?? 'Unnamed account',
    ]),
  );
  const payments = new Map(
    (workspace.trades?.paymentAccounts ?? []).map((account) => [account.id, account.name]),
  );
  const wallet = (id: string) =>
    wallets.get(id) ?? unknownWalletName(workspace.annotations.ownWallets, id) ?? 'Wallet';
  return {
    location: (pool) =>
      pool.startsWith('wallet:') ? wallet(pool.slice(7)) : (accounts.get(pool.slice(8)) ?? pool),
    holder: (row) =>
      row.accountId ? (accounts.get(row.accountId) ?? '') : row.walletIds.map(wallet).join(', '),
    counterparty: (id) => counterpartyLabel(workspace, id) ?? '',
    paymentAccount: (id) => (id ? (payments.get(id) ?? '') : ''),
    account: (id) => (id ? (accounts.get(id) ?? '') : ''),
  };
}

/** Exact decimal BTC from integer sats, without floating point rounding. */
export function satsToBtc(sats: number): string {
  const sign = sats < 0 ? '-' : '';
  const value = Math.abs(Math.round(sats));
  return `${sign}${Math.floor(value / 1e8)}.${String(value % 1e8).padStart(8, '0')}`;
}

const money = (value: number | undefined) => (value === undefined ? '' : value.toFixed(2));

/** RFC 4180 quoting, and a leading apostrophe on text a spreadsheet would run as a formula. */
function cell(value: string | number | undefined): string {
  if (value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const csv = (rows: readonly (readonly (string | number | undefined)[])[]) =>
  `${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;

/** Timestamp with an offset; a calendar date becomes midnight UTC. */
const isoTime = (row: LedgerRow) =>
  row.time === undefined ? '' : new Date(row.time).toISOString().replace('.000Z', 'Z');

const ISSUE_NAMES: Record<LedgerRow['issues'][number], string> = {
  link: 'link',
  kind: 'type',
  sats: 'amount',
  date: 'date',
  fiat: 'fiat amount',
  'transaction-not-loaded': 'transaction not loaded',
};

export const LEDGER_CSV_COLUMNS = [
  'date',
  'type',
  'btc',
  'fiat_amount',
  'fiat_currency',
  'fee',
  'fee_currency',
  'price',
  'premium_percent',
  'premium_fiat',
  'wallet_or_account',
  'counterparty',
  'trade_partner',
  'ramp_kind',
  'kyc_class',
  'payment_account',
  'method',
  'external_ref',
  'txid',
  'evidence_sha256',
  'note',
  'needs_information',
  'credit_basis_eur',
  'trade_id',
  'paired_transfer_id',
  'transfer_match',
  'source',
] as const;

/** A fee recorded in fiat, in its own currency (which may differ from the trade's). */
export function fiatFee(row: LedgerRow) {
  const { feeAmount, feeCurrency } = row.trade;
  return feeAmount === undefined || !feeCurrency || feeCurrency === 'BTC'
    ? undefined
    : { amount: feeAmount, currency: feeCurrency };
}

/** Every column of the ledger table; the payment account by name, never its IBAN digits.
 * `source` names the importer, or how a trade came to count for tax (`manual`, `liquid-swap`,
 * `bank-match`, `tax-confirmed`, `lightning-payment`, `asset-swap`); empty: entered by hand. */
export function exportLedgerCsv(rows: readonly LedgerRow[], names: TradeNames): string {
  return csv([
    LEDGER_CSV_COLUMNS,
    ...rows.map((row) => [
      row.occurredAt ?? '',
      row.kind ?? '',
      row.sats === undefined ? '' : satsToBtc(row.sats),
      money(row.fiatAmount),
      row.fiatAmount === undefined ? '' : row.fiatCurrency,
      row.feeSats !== undefined ? satsToBtc(row.feeSats) : money(fiatFee(row)?.amount),
      row.feeSats !== undefined ? 'BTC' : (fiatFee(row)?.currency ?? ''),
      money(row.price),
      row.premiumPercent === undefined ? '' : row.premiumPercent.toFixed(2),
      money(row.premiumFiat),
      names.holder(row),
      names.counterparty(row.counterpartyId),
      names.counterparty(row.partnerId),
      row.rampKind ?? '',
      row.kycStatus ?? '',
      names.paymentAccount(row.paymentAccountId),
      row.trade.method ?? '',
      row.trade.externalRef ?? '',
      row.trade.txid ?? '',
      (row.trade.evidence ?? []).map((entry) => entry.sha256).join(' '),
      row.trade.note ?? '',
      row.issues.map((issue) => ISSUE_NAMES[issue]).join(' '),
      money(row.trade.creditBasisEur),
      row.id,
      row.transferPeerId,
      row.transferPeerId && (row.trade.pairedTransferId ? 'confirmed' : 'automatic'),
      row.trade.source ?? '',
    ]),
  ]);
}

/**
 * Kassiber's generic transaction import (docs/reference/imports.md, "Generic transaction
 * imports"): `txid` or `id` identifies a row, so `id` carries the trade ID for rows without a
 * transaction. `amount` and `fee` are BTC; `direction` and `kind` describe the wallet or
 * account the row is booked on (Kassiber imports per wallet), so a venue withdrawal is
 * outbound `withdrawal` and a deposit inbound `deposit`, as Kassiber's kinds require.
 */
export const KASSIBER_COLUMNS = [
  'occurred_at',
  'txid',
  'id',
  'direction',
  'asset',
  'amount',
  'fee',
  'fiat_rate',
  'fiat_value',
  'kind',
  'description',
  'counterparty',
] as const;

const exportable = (row: LedgerRow) =>
  !!row.kind &&
  !isFiatMovement(row.kind) &&
  !isBtcCredit(row.kind) &&
  row.time !== undefined &&
  (row.kind === 'fee' || row.sats !== undefined);

/** A fee charged in fiat, as `12.50 EUR`; undefined for a BTC fee or none. */
const fiatFeeText = (row: LedgerRow) => {
  const { feeAmount, feeCurrency } = row.trade;
  return feeAmount !== undefined && feeCurrency && feeCurrency !== 'BTC'
    ? `${money(feeAmount)} ${feeCurrency}`
    : undefined;
};

/**
 * Kassiber generic import: one row per dated trade with a BTC amount. Its columns take a fee in
 * BTC only, so a fee booking charged only in fiat is left out, and fiat fees are not added to
 * `fiat_value`: a trade's description names its own fiat fee and those of the fee bookings tied
 * to it (`linkedFeeBookings` over `allRows`, the whole ledger in `fifoInputRows` order).
 */
export function exportKassiberCsv(
  rows: readonly LedgerRow[],
  names: TradeNames,
  allRows: readonly LedgerRow[] = rows,
): string {
  const linked = linkedFeeBookings(allRows);
  const fiatFees = new Map<string, string[]>();
  for (const row of allRows) {
    const owner = row.kind === 'fee' ? linked.get(row.id) : undefined;
    const text = owner && fiatFeeText(row);
    if (!owner || !text) continue;
    const list = fiatFees.get(owner);
    if (list) list.push(text);
    else fiatFees.set(owner, [text]);
  }
  const feeNote = (row: LedgerRow) => {
    const own = row.kind === 'fee' && linked.has(row.id) ? undefined : fiatFeeText(row);
    const fees = [...(own ? [own] : []), ...(fiatFees.get(row.id) ?? [])];
    return fees.length ? 'Fiat fee not in fiat_value: ' + fees.join('; ') : '';
  };
  return csv([
    KASSIBER_COLUMNS,
    ...rows
      .filter((row) => exportable(row) && (row.kind !== 'fee' || !!row.feeSats))
      .map((row) => [
        isoTime(row),
        row.trade.txid ?? '',
        row.id,
        row.kind === 'buy' || row.kind === 'deposit' ? 'in' : 'out',
        'BTC',
        satsToBtc(row.kind === 'fee' ? 0 : row.sats!),
        row.feeSats !== undefined ? satsToBtc(row.feeSats) : '',
        row.fiatCurrency === 'EUR' ? money(row.price ?? row.marketPrice) : '',
        row.fiatCurrency === 'EUR' ? money(row.fiatAmount) : '',
        // A fee row has no Kassiber kind; its BTC fee is in the fee column.
        row.kind === 'fee' ? '' : row.kind,
        [row.trade.method, row.trade.externalRef, row.trade.note, feeNote(row)]
          .filter(Boolean)
          .join(' · '),
        names.counterparty(row.counterpartyId),
      ]),
  ]);
}

export const DALI_IN_COLUMNS = [
  'Unique ID',
  'Timestamp',
  'Asset',
  'Exchange',
  'Holder',
  'Transaction Type',
  'Spot Price',
  'Crypto In',
  'Crypto Fee',
  'Fiat In No Fee',
  'Fiat In With Fee',
  'Fiat Fee',
  'Notes',
] as const;
export const DALI_OUT_COLUMNS = [
  'Unique ID',
  'Timestamp',
  'Asset',
  'Exchange',
  'Holder',
  'Transaction Type',
  'Spot Price',
  'Crypto Out No Fee',
  'Crypto Fee',
  'Crypto Out With Fee',
  'Fiat Out No Fee',
  'Fiat Fee',
  'Notes',
] as const;
export const DALI_INTRA_COLUMNS = [
  'Unique ID',
  'Timestamp',
  'Asset',
  'From Exchange',
  'From Holder',
  'To Exchange',
  'To Holder',
  'Spot Price',
  'Crypto Sent',
  'Crypto Received',
  'Notes',
] as const;

const UNKNOWN_PRICE = '__unknown';
const DALI_HOLDER = 'me';

/**
 * Column order of dali-rp2's manual CSV plugin as its reader indexes them
 * (src/dali/plugin/input/csv/manual.py: notes at index 12, 12 and 10). The header line is
 * ignored by dali-rp2. Its configuration guide also lists a `fiat_ticker` column before the
 * notes, which the reader does not take, so it is left out to keep the notes in place.
 *
 * The three manual-plugin files of dali-rp2: purchases in, sales and fees out, and movements
 * between a venue account and the wallets intra. Prices default to dali-rp2's unknown marker.
 */
export function exportDaliRp2(
  rows: readonly LedgerRow[],
  names: TradeNames,
  allRows: readonly LedgerRow[] = rows,
): { in: string; out: string; intra: string } {
  const input: (string | number)[][] = [];
  const output: (string | number)[][] = [];
  const intra: (string | number)[][] = [];
  const wallets = (row: LedgerRow) => names.holder({ ...row, accountId: undefined }) || 'Wallets';
  const rowsById = new Map(allRows.map((row) => [row.id, row]));
  const exportedPairs = new Set<string>();
  for (const selected of rows.filter(exportable)) {
    const peer = selected.transferPeerId ? rowsById.get(selected.transferPeerId) : undefined;
    const row = selected.kind === 'deposit' && peer ? peer : selected;
    const deposit = selected.kind === 'deposit' ? selected : peer;
    if (selected.transferPeerId) {
      if (!peer || exportedPairs.has(row.id)) continue;
      exportedPairs.add(row.id);
    }
    const eur = row.fiatCurrency === 'EUR';
    const spot =
      eur && (row.marketPrice ?? row.price) !== undefined
        ? money(row.marketPrice ?? row.price)
        : UNKNOWN_PRICE;
    const note = [row.trade.externalRef, row.trade.note].filter(Boolean).join(' · ');
    const exchange = row.accountId ? names.account(row.accountId) : wallets(row);
    const fee = row.feeSats ?? 0;
    if (row.kind === 'buy')
      input.push([
        row.id,
        isoTime(row),
        'BTC',
        exchange,
        DALI_HOLDER,
        'BUY',
        spot,
        satsToBtc(row.sats!),
        // dali-rp2 takes a crypto fee or a fiat fee on an acquisition, never both.
        fee ? satsToBtc(fee) : '',
        eur ? money(row.fiatAmount) : '',
        eur && row.fiatAmount !== undefined ? money(row.fiatAmount + (row.feeFiat ?? 0)) : '',
        eur && !fee && row.feeFiat !== undefined ? money(row.feeFiat) : '',
        note,
      ]);
    else if (row.kind === 'sell' || row.kind === 'fee')
      output.push([
        row.id,
        isoTime(row),
        'BTC',
        exchange,
        DALI_HOLDER,
        row.kind === 'sell' ? 'SELL' : 'FEE',
        spot,
        satsToBtc(row.kind === 'sell' ? row.sats! : 0),
        satsToBtc(fee),
        satsToBtc((row.kind === 'sell' ? row.sats! : 0) + fee),
        eur ? money(row.fiatAmount) : '',
        eur ? money(row.feeFiat ?? 0) : '',
        note,
      ]);
    else if (row.accountId) {
      const account = names.account(row.accountId);
      const withdrawal = row.kind === 'withdrawal';
      intra.push([
        row.id,
        isoTime(row),
        'BTC',
        withdrawal ? account : wallets(row),
        DALI_HOLDER,
        peer && deposit ? names.account(deposit.accountId) : withdrawal ? wallets(row) : account,
        DALI_HOLDER,
        spot,
        satsToBtc(row.sats! + fee),
        satsToBtc(row.sats!),
        note,
      ]);
    }
  }
  return {
    in: csv([DALI_IN_COLUMNS, ...input]),
    out: csv([DALI_OUT_COLUMNS, ...output]),
    intra: csv([DALI_INTRA_COLUMNS, ...intra]),
  };
}

/**
 * BIP-329 records carrying the exchange `rate` and fair market value `fmv` of purchases and
 * sales linked to a transaction, and the `fmv` of the outputs a purchase received. Only EUR
 * values with a known price are written; the market price is used when known.
 */
export function exportBip329Rates(
  rows: readonly LedgerRow[],
  provenance: Pick<ProvenanceResult, 'transactions' | 'outputs'> | undefined,
): { content: string; recordCount: number } {
  const records: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const txid = row.trade.txid;
    const rate = row.marketPrice ?? row.price;
    if (!txid || row.fiatCurrency !== 'EUR' || rate === undefined || row.sats === undefined)
      continue;
    if (row.kind !== 'buy' && row.kind !== 'sell') continue;
    if (seen.has(txid)) continue;
    seen.add(txid);
    const rounded = Math.round(rate * 100) / 100;
    records.push({
      type: 'tx',
      ref: txid,
      rate: { EUR: rounded },
      fmv: { EUR: Math.round((row.sats / 1e8) * rate * 100) / 100 },
    });
    if (row.kind !== 'buy') continue;
    for (const id of provenance?.transactions.get(txid)?.ownOutputIds ?? []) {
      const value = provenance?.outputs.get(id)?.valueSats;
      if (value === undefined) continue;
      records.push({
        type: 'output',
        ref: id.slice(4),
        fmv: { EUR: Math.round((value / 1e8) * rate * 100) / 100 },
      });
    }
  }
  return {
    content:
      records.map((record) => JSON.stringify(record)).join('\n') + (records.length ? '\n' : ''),
    recordCount: records.length,
  };
}

/** What a FIFO year export states beyond the calculation. */
export interface FifoYearExportOptions {
  /** Bookings whose cost 0 the user accepted (`uncoveredSales` with `acknowledged`). */
  acknowledged?: ReadonlySet<string>;
  /** Names a sale's place (`account:<id>` or `wallet:<id>`, as `TradeNames.location`);
   * without it the place's key is written. */
  location?: (place: string) => string;
  /** The app version that made the export. */
  appVersion?: string;
  /** The price source, by name, for the method block. */
  priceSource?: string;
  /** Lightning payments left out of FIFO per tax year (`lightningPaymentsOutsideFifo`), for the
   * method block's line on them; absent without Lightning ledgers. */
  lightningPayments?: ReadonlyMap<number, LightningPaymentsOutsideFifo>;
}

const eurText = (value: number) =>
  'EUR ' + value.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** One year of Lightning payments left out of FIFO, in words. */
export function lightningOutsideFifoText(year: number, summary?: LightningPaymentsOutsideFifo) {
  if (!summary?.count) return `${year}: none`;
  const parts = [
    summary.ignored ? `${summary.ignored} under the threshold, not answered` : '',
    summary.unanswered ? `${summary.unanswered} not answered` : '',
    summary.unconfirmed
      ? `${summary.unconfirmed} sent to someone else, sale not confirmed yet`
      : '',
  ].filter(Boolean);
  return (
    `${year}: ${summary.count} payments, ${summary.sats.toLocaleString('en')} sats, ` +
    `${eurText(summary.eur)} at market price` +
    (summary.unpriced ? ` (${summary.unpriced} without a price)` : '') +
    `, threshold ${summary.thresholdEur ? 'EUR ' + summary.thresholdEur.toLocaleString('en') : 'off'}` +
    (parts.length ? ` (${parts.join('; ')})` : '')
  );
}

const UNCOVERED_ACCEPTED = 'Cost 0 accepted by user';
const UNCOVERED_AWAITING = 'Cost 0 assumed: awaiting answer';

/** How the figures were calculated, for the method block of the FIFO export of `years`. */
function methodRows(years: readonly number[], options: FifoYearExportOptions): [string, string][] {
  const limits = years
    .map((year) => `EUR ${section23Limit(year).toLocaleString('en')} for ${year}`)
    .join(', ');
  return [
    [
      'Pool',
      'One FIFO pool across all exchanges and wallets (deliberately not per wallet as in BMF letter of 06.03.2025, Rz. 61).',
    ],
    [
      'Trades',
      "Only buys and sells from imported files count, plus purchases entered to answer a 'sold more than bought' question, and trades the user confirmed: Liquid swaps (liquid-swap), outside payments matched to a transaction or Lightning payment (bank-match), purchases and sales typed on a transaction and counted with one click (tax-confirmed), Lightning payments to someone else (lightning-payment) and round trips through another asset (asset-swap). A matched outside payment without its transaction does not count.",
    ],
    [
      'Holding period',
      'One year by German calendar day (Europe/Berlin), §§187(1), 188(2) and (3) BGB with §108 AO: the day of acquisition is not counted; a sale from the day after the first anniversary is held over one year.',
    ],
    [
      'Price source',
      (options.priceSource ? options.priceSource + ': ' : '') +
        "A booking with a recorded time is valued at the price interpolated linearly between the neighbouring price points. A booking with a date only is valued at the average of its German day (Europe/Berlin) when that day has at least 12 price points, otherwise at the price interpolated at the day's midday. After the newest price point its price is carried forward for up to one and a half times the spacing of the last points (at least one and a half days); a later booking has no market price.",
    ],
    [
      'Fees',
      "Fees count only as part of a buy or sale: added to the purchase cost, deducted from the sale proceeds. A fee paid in BTC also disposes of those sats at the trade's rate. A separately booked fee tied to a trade counts like a fee on it; any other fee booking is left out. A BTC fee of a BTC credit counts as withheld from the credited amount.",
    ],
    [
      'Transfers',
      "Deposits and withdrawals between own wallets and accounts are no disposals. A withdrawal's BTC network fee leaves the pool without proceeds and without a disposal.",
    ],
    [
      'Sent to someone else',
      "Withdrawals marked 'sent to someone else' are counted as disposals at market price, gifts included (owner's reporting convention; a gift can produce a gain or a loss).",
    ],
    [
      'Round trips',
      'A round trip through Monero or another coin counts, once confirmed, as a sale at market price when the bitcoin left and a purchase at market price when it came back; the holding period starts again. Gains or losses while holding the other asset are not part of this report. A round trip through ecash or a custodial bitcoin service is no disposal.',
    ],
    ...(options.lightningPayments
      ? [
          [
            'Lightning payments',
            'A Lightning payment explained as sent to someone else counts, once confirmed, as a sale at market price. Payments ignored under the small-payment threshold and payments not answered are not counted (they stay in the balances). Not counted: ' +
              years
                .map((year) => lightningOutsideFifoText(year, options.lightningPayments!.get(year)))
                .join(' | ') +
              '.',
          ] as [string, string],
        ]
      : []),
    [
      'Cost 0',
      'BTC sold beyond the recorded purchases counts at cost 0, held within one year: provisional until the user enters the purchase or accepts cost 0.',
    ],
    [
      'Missing EUR values',
      'A buy, sale or BTC credit without a EUR value is valued at the market price: provisional until the user confirms it or enters the amount.',
    ],
    [
      'Freigrenze',
      `Freigrenze, not a tax-free allowance; per person; covers all private disposals (${limits}: below it no gain is taxable, from it the whole gain).`,
    ],
    ...(options.appVersion ? [['App version', options.appVersion] as [string, string]] : []),
  ];
}

type Cell = string | number | undefined;

const FIFO_YEAR_COLUMNS = [
  'tax_year',
  'sale_id',
  'sale_date_berlin',
  'wallet_or_account',
  'purchase_id',
  'purchase_date_berlin',
  'sats',
  'holding_period',
  'proceeds_eur',
  'cost_eur',
  'gain_eur',
  'review',
  'movement',
  'fee_of',
] as const;

/** Every line has the slice columns; the movement and the trade of a fee close each line. */
const line = (cells: Cell[]): Cell[] => [
  ...cells,
  ...Array<Cell>(FIFO_YEAR_COLUMNS.length - 2 - cells.length).fill(''),
  '',
  '',
];

/** The method block, its lines keyed by `taxYear` (empty for several years). */
const methodLines = (years: readonly number[], options: FifoYearExportOptions, taxYear: Cell) =>
  methodRows(years, options).map(([topic, text]) =>
    line([taxYear, '', '', '', '', '', '', 'Method: ' + topic, '', '', '', text]),
  );

/** One tax year's lines: its slices and left-out bookings, then its summary (period
 * subtotals, the §23 result when `otherGain` is given, and the status). */
function fifoYearLines(
  report: FifoYear,
  otherGain: number | undefined,
  marketPriced: ReadonlySet<string>,
  sources: ReadonlyMap<string, FiatAmountSource>,
  options: FifoYearExportOptions,
): { details: Cell[][]; summary: Cell[][] } {
  const acknowledged = options.acknowledged ?? new Set<string>();
  const status = fifoYearStatus(report, marketPriced, acknowledged);
  const place = (s: TaxSlice) =>
    (s.places ?? []).map(options.location ?? ((key) => key)).join(', ');
  // A booking still valued at the market price has no answer that counts (a credit's answer
  // for another gross amount, for example), so a stored source describes no figure here.
  const sourceNote = (side: string, id: string | undefined) => {
    const source = id && !marketPriced.has(id) ? sources.get(id) : undefined;
    return !source
      ? ''
      : side + (source === 'market-price' ? ' market price confirmed' : ' EUR value entered');
  };
  const sliceReview = (s: FifoYear['slices'][number]) =>
    [
      s.gain === undefined || s.period === 'Unknown' ? 'Unresolved' : '',
      s.assumedZeroCost
        ? acknowledged.has(uncoveredBooking(s.sale))
          ? UNCOVERED_ACCEPTED
          : UNCOVERED_AWAITING
        : '',
      marketPriced.has(s.sale) ||
      (!!s.feeOf && marketPriced.has(s.feeOf)) ||
      (!!s.acquisition && marketPriced.has(s.acquisition))
        ? 'Market price used'
        : '',
      sourceNote('Sale:', s.feeOf ?? s.sale),
      sourceNote('Purchase:', s.acquisition),
    ]
      .filter(Boolean)
      .join('; ');
  const result = otherGain === undefined ? undefined : section23Result(report, otherGain);
  const assessment = result?.taxable;
  const state = status.incomplete
    ? 'Incomplete'
    : status.provisional
      ? 'Provisional'
      : 'Calculated';
  const details: Cell[][] = [
    ...report.slices.map((s) => [
      report.year,
      s.sale,
      s.sold,
      place(s),
      s.acquisition,
      s.acquired,
      s.sats,
      s.period,
      s.proceeds,
      s.cost,
      s.gain,
      sliceReview(s),
      s.movement ?? '',
      s.feeOf ?? '',
    ]),
    ...report.review.map((r) =>
      line([report.year, r.id, r.at && germanDate(r.at), '', '', '', '', '', '', '', '', r.reason]),
    ),
  ];
  const summary: Cell[][] = [
    ...(['Within one year', 'Over one year'] as const).map((period) => {
      const subtotal = periodGain(report, period);
      const periodState =
        subtotal.sats === 0
          ? 'No matched disposals'
          : subtotal.gain === undefined
            ? 'Gain unknown'
            : state;
      return line([
        report.year,
        '',
        '',
        '',
        '',
        '',
        subtotal.sats,
        'Known ' + period.toLowerCase(),
        '',
        '',
        subtotal.gain,
        subtotal.partial ? periodState + ' (partial report)' : periodState,
      ]);
    }),
    ...(assessment === undefined
      ? []
      : [
          line([
            report.year,
            '',
            '',
            '',
            '',
            '',
            '',
            'Other net §23 gains or losses',
            '',
            '',
            otherGain,
          ]),
          line([
            report.year,
            '',
            '',
            '',
            '',
            '',
            '',
            'Gain after Freigrenze, before loss carryovers',
            '',
            '',
            assessment,
            status.provisional ? 'Provisional' : '',
          ]),
          ...(result!.loss < 0
            ? [
                line([
                  report.year,
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  'Net §23 loss',
                  '',
                  '',
                  result!.loss,
                  'Not taxable; can be carried back or forward against §23 gains of other years (§23 Abs. 3 S. 7 and 8, §10d EStG)',
                ]),
              ]
            : []),
        ]),
    line([
      report.year,
      '',
      '',
      '',
      '',
      '',
      '',
      'Status',
      '',
      '',
      '',
      [
        state,
        report.review.length ? `${report.review.length} bookings left out` : '',
        report.unresolvedSats ? `${report.unresolvedSats} sats without a gain` : '',
        status.marketPricedSlices
          ? `${status.marketPricedSlices} slices at a market price awaiting confirmation`
          : '',
        status.awaitingZeroCostSats
          ? `${status.awaitingZeroCostSats} sats at cost 0 awaiting an answer`
          : '',
        status.acceptedZeroCostSats
          ? `${status.acceptedZeroCostSats} sats at cost 0 accepted by user`
          : '',
      ]
        .filter(Boolean)
        .join('; '),
    ]),
  ];
  return { details, summary };
}

/** Includes incomplete slices and omitted records so a partial report stays partial when shared.
 * The review column also names the assumptions behind a figure: cost 0 for BTC without a
 * matching purchase, accepted by the user (`options.acknowledged`) or awaiting an answer, a
 * market price used for a booking without a EUR value (`marketPriced`, the IDs of
 * `computePooledFifo`; a BTC fee follows its trade), and the source of a EUR value the user
 * answered (`sources`, by trade ID). Each slice names its movement and, for a BTC fee, the
 * trade it belongs to. While bookings are left out or sats unresolved the status is
 * `Incomplete`; else while a market price or a cost 0 awaits an answer, `Provisional`. A
 * method block closes the file. */
export function exportFifoYear(
  report: FifoYear,
  otherGain?: number,
  marketPriced: ReadonlySet<string> = new Set(),
  sources: ReadonlyMap<string, FiatAmountSource> = new Map(),
  options: FifoYearExportOptions = {},
) {
  const { details, summary } = fifoYearLines(report, otherGain, marketPriced, sources, options);
  return csv([
    FIFO_YEAR_COLUMNS,
    ...details,
    ...summary,
    ...methodLines([report.year], options, report.year),
  ]);
}

/** Every tax year in one file, with the columns and figures of `exportFifoYear`: the slices
 * and left-out bookings of each year from the earliest, then each year's summary keyed by its
 * `tax_year`, then the method block once, its lines without a year. `otherGain` gives a year's
 * other net §23 gains or losses, as `exportFifoYear` takes them. */
export function exportFifoAllYears(
  reports: readonly FifoYear[],
  otherGain: (year: number) => number | undefined = () => undefined,
  marketPriced: ReadonlySet<string> = new Set(),
  sources: ReadonlyMap<string, FiatAmountSource> = new Map(),
  options: FifoYearExportOptions = {},
) {
  const years = [...reports].sort((a, b) => a.year - b.year);
  const lines = years.map((report) =>
    fifoYearLines(report, otherGain(report.year), marketPriced, sources, options),
  );
  return csv([
    FIFO_YEAR_COLUMNS,
    ...lines.flatMap((year) => year.details),
    ...lines.flatMap((year) => year.summary),
    ...methodLines(
      years.map((report) => report.year),
      options,
      '',
    ),
  ]);
}

/** EUR as a number with cents, so a negative value is not taken for a formula. */
const amount = (value: number | undefined) =>
  value === undefined ? undefined : Math.round(value * 100) / 100;

const MARKET_PRICE_UNCONFIRMED = 'market-price-unconfirmed';

/** German FIFO step by step: one line per acquisition, per lot a disposal used and per lot a
 * network fee used (no disposal), plus one for a network fee's sats no lot was left for, each
 * with the pool after its step and, for a BTC fee, the trade it belongs to. `place` names the
 * account or wallet of a step. A lot valued at an unconfirmed market price is flagged on its
 * line, and on every line of a disposal using it. Cost 0 for BTC without a matching purchase
 * is marked accepted when its booking is in `acknowledged`, else awaiting an answer. */
export function exportFifoSteps(
  trace: Pick<FifoTrace, 'steps' | 'totalsAfter'>,
  steps: readonly FifoStep[] = trace.steps,
  place: (step: FifoStep) => string = () => '',
  acknowledged: ReadonlySet<string> = new Set(),
) {
  const lines: (string | number | undefined)[][] = [];
  for (const step of steps) {
    const pool = trace.totalsAfter(step.index);
    const head = [
      step.index + 1,
      step.day,
      step.at,
      step.movement,
      step.tradeId,
      place(step),
      step.importer,
      step.sats,
      amount(step.eur),
      amount(step.eurPerBtc),
      step.eurSource,
      amount(step.feeEur),
    ];
    const after = [pool.sats, amount(pool.knownCost), pool.knownSats];
    const feeOf = step.feeOf ?? '';
    const unconfirmed = (flag: boolean | undefined) => (flag ? MARKET_PRICE_UNCONFIRMED : '');
    if (step.lot)
      lines.push([
        ...head,
        step.lot.number,
        step.lot.acquiredDay,
        step.lot.sats,
        amount(step.lot.cost),
        '',
        '',
        '',
        '',
        step.lot.taxFreeFrom,
        '',
        ...after,
        unconfirmed(step.lot.marketPriced),
        '',
        feeOf,
      ]);
    for (const slice of step.disposal?.slices ?? [])
      lines.push([
        ...head,
        slice.lot?.number,
        slice.lot?.acquiredDay,
        slice.sats,
        amount(slice.cost),
        amount(slice.proceeds),
        amount(slice.gain),
        slice.heldDays,
        slice.period,
        slice.lot?.taxFreeFrom,
        slice.assumedZeroCost
          ? acknowledged.has(uncoveredBooking(step.id))
            ? UNCOVERED_ACCEPTED
            : UNCOVERED_AWAITING
          : '',
        ...after,
        unconfirmed(slice.lot?.marketPriced),
        unconfirmed(step.disposal?.marketPriced),
        feeOf,
      ]);
    const outflow = step.outflow;
    if (outflow) {
      const review = 'Network fee: leaves the pool, no disposal';
      // A line per lot used, and one for the sats no lot was left for.
      const used = [...outflow.slices, ...(outflow.uncoveredSats > 0 ? [undefined] : [])];
      for (const slice of used)
        lines.push([
          ...head,
          slice?.lot.number,
          slice?.lot.acquiredDay,
          slice?.sats ?? outflow.uncoveredSats,
          amount(slice?.cost),
          '',
          '',
          '',
          'No disposal',
          '',
          slice ? review : review + '; no lot left',
          ...after,
          unconfirmed(slice?.lot.marketPriced),
          '',
          feeOf,
        ]);
    }
  }
  return csv([
    [
      'step',
      'date_berlin',
      'recorded_time',
      'kind',
      'trade_id',
      'wallet_or_account',
      'importer',
      'sats',
      'eur',
      'eur_per_btc',
      'eur_source',
      'fees_eur',
      'lot',
      'lot_acquired_berlin',
      'lot_sats',
      'cost_eur',
      'proceeds_eur',
      'gain_eur',
      'held_days',
      'holding_period',
      'tax_free_from',
      'review',
      'pool_sats_after',
      'pool_known_cost_eur_after',
      'pool_known_cost_sats_after',
      'lot_cost_source',
      'disposal_cost_source',
      'fee_of',
    ],
    ...lines,
  ]);
}
