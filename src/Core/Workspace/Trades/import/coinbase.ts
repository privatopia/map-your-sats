// Coinbase Advanced fills importer adapted from BTC-Tracker
// (https://github.com/wilqq-the/BTC-Tracker) @ f7c63dfa,
// src/app/api/transactions/import/parsers/coinbase.ts.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// The transaction history importer below is written for this project from the layout of the
// Coinbase app's "Transaction history" CSV.

import type { TradeDraftKind, TradeImporter } from '../tradeDraft';
import { parseCents, parseSats, satsTimesPrice } from './amounts';
import { hasHeaders, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isBitcoin } from './drafts';

const FILL_HEADERS = ['trade id', 'product', 'side', 'created at', 'size'];

/**
 * Coinbase Advanced (formerly Pro) fills. `total` includes the fee, so the fiat amount is
 * size times price, and `total` is used only when no price is given.
 */
export const coinbaseFillsImporter: TradeImporter = {
  id: 'coinbase-fills',
  venueName: 'Coinbase',
  label: 'Coinbase Advanced (fills)',
  detect: (text) => hasHeaders(text, FILL_HEADERS),
  parse(text) {
    const out = new ImportCollector('coinbase-fills');
    for (const row of readCsvTable(text, FILL_HEADERS)?.rows ?? [])
      out.row(row.line, () => {
        const [base, quote = ''] = row.get('product').toUpperCase().split('-');
        if (!isBitcoin(base)) return out.skip(row.line, 'Not a bitcoin product');
        const side = row.get('side').toLowerCase();
        if (side !== 'buy' && side !== 'sell') return out.skip(row.line, 'Not a buy or sell');
        const sats = Math.abs(parseSats(row.get('size')) ?? 0);
        const price = parseCents(row.get('price'));
        const fee = feeFields(row.get('fee'), row.get('price/fee/total unit') || quote);
        const total = Math.abs(parseCents(row.get('total')) ?? 0);
        const feeCents = Math.round((fee.feeAmount ?? 0) * 100);
        const fiat = price
          ? satsTimesPrice(sats, price)
          : side === 'buy'
            ? total - feeCents
            : total + feeCents;
        out.add(row.line, {
          kind: side,
          externalRef: row.get('trade id') || undefined,
          occurredAt: parseTimestamp(row.get('created at')) ?? '',
          sats,
          ...amounts(fiatFields(fiat, quote), fee),
        });
      });
    return out.result();
  },
};

const HISTORY_HEADERS = ['timestamp', 'transaction type', 'asset', 'quantity transacted'];
const ADDRESS =
  /\b(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34}|tb1[02-9ac-hj-np-z]{11,87})\b/;

function historyKind(type: string): TradeDraftKind | undefined {
  if (/\bbuy\b/.test(type)) return 'buy';
  if (/\bsell\b/.test(type)) return 'sell';
  if (/\bsend\b|withdraw/.test(type)) return 'withdrawal';
  if (/\breceive\b|deposit/.test(type)) return 'deposit';
  return undefined;
}

/**
 * The Coinbase app's transaction history: a few lines of account details, then Timestamp,
 * Transaction Type, Asset, Quantity Transacted, (Spot) Price Currency, (Spot) Price at
 * Transaction, Subtotal, Total (inclusive of fees and/or spread), Fees and/or Spread, Notes.
 * Newer exports start with an ID column and write amounts with currency symbols.
 */
export const coinbaseHistoryImporter: TradeImporter = {
  id: 'coinbase-history',
  venueName: 'Coinbase',
  label: 'Coinbase (transaction history)',
  detect: (text) => hasHeaders(text, HISTORY_HEADERS),
  parse(text) {
    const out = new ImportCollector('coinbase-history');
    for (const row of readCsvTable(text, HISTORY_HEADERS)?.rows ?? [])
      out.row(row.line, () => {
        if (!isBitcoin(row.get('asset'))) return out.skip(row.line, 'Not bitcoin');
        const type = row.get('transaction type').toLowerCase();
        const kind = historyKind(type);
        if (!kind) return out.skip(row.line, `Coinbase ${type || 'entry'} is not a trade`);
        const currency = row.get('price currency', 'spot price currency').toUpperCase();
        const note = row.get('notes') || undefined;
        const trade = kind === 'buy' || kind === 'sell';
        out.add(row.line, {
          kind,
          externalRef: row.get('id') || undefined,
          occurredAt: parseTimestamp(row.get('timestamp')) ?? '',
          sats: Math.abs(parseSats(row.get('quantity transacted')) ?? 0),
          address: kind === 'withdrawal' ? note?.match(ADDRESS)?.[1] : undefined,
          ...(trade
            ? amounts(
                fiatFields(parseCents(row.get('subtotal')), currency),
                feeFields(row.get('fees and/or spread', 'fees'), currency),
                note,
              )
            : { note }),
        });
      });
    return out.result();
  },
};
