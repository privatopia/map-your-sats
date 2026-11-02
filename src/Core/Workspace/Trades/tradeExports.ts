import { unknownWalletName } from '../Annotations/ownWallets';
import type { ProvenanceResult } from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { counterpartyLabel, type LedgerRow } from './ledger';

/**
 * Plain-text exports of the ledger. Every file is unencrypted; the UI says so before saving.
 * A payment account is exported by name only: its IBAN digits never leave the workspace.
 */

export interface TradeNames {
  holder: (row: LedgerRow) => string;
  counterparty: (id: string | undefined) => string;
  paymentAccount: (id: string | undefined) => string;
  account: (id: string | undefined) => string;
}

export function tradeNames(
  workspace: Pick<Workspace, 'annotations' | 'trades' | 'wallets'>,
): TradeNames {
  const wallets = new Map(workspace.wallets.definitions.map((wallet) => [wallet.id, wallet.name]));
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
  account: 'account',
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
] as const;

/** Every column of the ledger table; the payment account by name, never its IBAN digits. */
export function exportLedgerCsv(rows: readonly LedgerRow[], names: TradeNames): string {
  return csv([
    LEDGER_CSV_COLUMNS,
    ...rows.map((row) => [
      row.occurredAt ?? '',
      row.kind ?? '',
      row.sats === undefined ? '' : satsToBtc(row.sats),
      money(row.fiatAmount),
      row.fiatAmount === undefined ? '' : row.fiatCurrency,
      row.feeSats !== undefined ? satsToBtc(row.feeSats) : money(row.feeFiat),
      row.feeSats !== undefined ? 'BTC' : row.feeFiat !== undefined ? row.fiatCurrency : '',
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
  !!row.kind && row.time !== undefined && (row.kind === 'fee' || row.sats !== undefined);

/** Kassiber generic import: one row per dated trade with a BTC amount. */
export function exportKassiberCsv(rows: readonly LedgerRow[], names: TradeNames): string {
  return csv([
    KASSIBER_COLUMNS,
    ...rows.filter(exportable).map((row) => [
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
      [row.trade.method, row.trade.externalRef, row.trade.note].filter(Boolean).join(' · '),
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
): { in: string; out: string; intra: string } {
  const input: (string | number)[][] = [];
  const output: (string | number)[][] = [];
  const intra: (string | number)[][] = [];
  const wallets = (row: LedgerRow) => names.holder({ ...row, accountId: undefined }) || 'Wallets';
  for (const row of rows.filter(exportable)) {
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
        withdrawal ? wallets(row) : account,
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
