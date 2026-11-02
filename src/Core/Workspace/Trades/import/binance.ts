// Binance importer adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker)
// @ f7c63dfa, src/app/api/transactions/import/parsers/binance.ts.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// Two export layouts:
// - order history: Date(UTC), OrderNo, Pair, Type, Side, ..., Executed, Average Price,
//   Trading total, Status, with units written into the cells ("0.00297BTC", "1116.22PLN")
// - trade history: Date(UTC), Pair, Base Asset, Quote Asset, Type, Price, Amount, Total, Fee,
//   Fee Coin

import type { TradeImporter } from '../tradeDraft';
import { parseCents, parseSats } from './amounts';
import { hasHeaders, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isBitcoin } from './drafts';

const ORDER_HEADERS = ['date(utc)', 'orderno', 'pair', 'side', 'executed', 'trading total'];
const TRADE_HEADERS = ['date(utc)', 'pair', 'base asset', 'quote asset', 'amount', 'total'];

/** Letters trailing an amount cell ("0.1PLN" is PLN). */
const unit = (cell: string) => /([A-Za-z]+)\s*$/.exec(cell)?.[1]?.toUpperCase() ?? '';

export const binanceImporter: TradeImporter = {
  id: 'binance',
  label: 'Binance',
  detect: (text) => hasHeaders(text, ORDER_HEADERS) || hasHeaders(text, TRADE_HEADERS),
  parse(text) {
    const out = new ImportCollector('binance');
    const trades = readCsvTable(text, TRADE_HEADERS);
    if (trades) {
      for (const row of trades.rows)
        out.row(row.line, () => {
          if (!isBitcoin(row.get('base asset'))) return out.skip(row.line, 'Not a bitcoin pair');
          const side = row.get('type', 'side').toLowerCase();
          if (side !== 'buy' && side !== 'sell') return out.skip(row.line, 'Not a buy or sell');
          const quote = row.get('quote asset').toUpperCase();
          out.add(row.line, {
            kind: side,
            occurredAt: parseTimestamp(row.get('date(utc)')) ?? '',
            sats: Math.abs(parseSats(row.get('amount')) ?? 0),
            ...amounts(
              fiatFields(parseCents(row.get('total')), quote),
              feeFields(row.get('fee'), row.get('fee coin') || quote),
            ),
          });
        });
      return out.result();
    }
    for (const row of readCsvTable(text, ORDER_HEADERS)?.rows ?? [])
      out.row(row.line, () => {
        const status = row.get('status').toUpperCase();
        if (status && status !== 'FILLED')
          return out.skip(row.line, `Order ${status.toLowerCase()}`);
        const pair = row.get('pair').toUpperCase();
        if (!pair.startsWith('BTC')) return out.skip(row.line, 'Not a bitcoin pair');
        const quote = pair.slice(3);
        const side = row.get('side').toLowerCase();
        if (side !== 'buy' && side !== 'sell') return out.skip(row.line, 'Not a buy or sell');
        const fee = row.get('fee');
        out.add(row.line, {
          kind: side,
          externalRef: row.get('orderno') || undefined,
          occurredAt: parseTimestamp(row.get('date(utc)')) ?? '',
          sats: Math.abs(parseSats(row.get('executed')) ?? 0),
          ...amounts(
            fiatFields(
              parseCents(row.get('trading total')),
              unit(row.get('trading total')) || quote,
            ),
            fee ? feeFields(fee, unit(fee) || quote) : {},
          ),
        });
      });
    return out.result();
  },
};
