// 21bitcoin importer adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker)
// @ f7c63dfa, src/app/api/transactions/import/parsers/bitcoin21.ts.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// id, exchange_name, depot_name, transaction_date, buy_asset, buy_amount, sell_asset,
// sell_amount, fee_asset, fee_amount, transaction_type, note, linked_transaction
// Dates are DD.MM.YYYY HH:MM:SS without a zone and are read as UTC.

import type { TradeImporter } from '../tradeDraft';
import { parseCents, parseSats } from './amounts';
import { hasHeaders, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isBitcoin } from './drafts';

const REQUIRED = [
  'transaction_date',
  'buy_asset',
  'buy_amount',
  'sell_asset',
  'sell_amount',
  'transaction_type',
];

export const bitcoin21Importer: TradeImporter = {
  id: '21bitcoin',
  label: '21bitcoin',
  detect: (text) =>
    hasHeaders(text, REQUIRED) &&
    (hasHeaders(text, ['depot_name']) || hasHeaders(text, ['linked_transaction'])),
  parse(text) {
    const out = new ImportCollector('21bitcoin');
    for (const row of readCsvTable(text, REQUIRED)?.rows ?? [])
      out.row(row.line, () => {
        const type = row.get('transaction_type').toLowerCase();
        const buyAsset = row.get('buy_asset').toUpperCase();
        const sellAsset = row.get('sell_asset').toUpperCase();
        const occurredAt = parseTimestamp(row.get('transaction_date')) ?? '';
        const externalRef = row.get('id') || undefined;
        const note = row.get('note') || undefined;
        const fee = feeFields(row.get('fee_amount'), row.get('fee_asset'));
        if (type === 'trade') {
          const buying = isBitcoin(buyAsset);
          if (!buying && !isBitcoin(sellAsset)) return out.skip(row.line, 'Not a bitcoin trade');
          out.add(row.line, {
            kind: buying ? 'buy' : 'sell',
            externalRef,
            occurredAt,
            sats: Math.abs(parseSats(row.get(buying ? 'buy_amount' : 'sell_amount')) ?? 0),
            ...amounts(
              fiatFields(
                parseCents(row.get(buying ? 'sell_amount' : 'buy_amount')),
                buying ? sellAsset : buyAsset,
              ),
              fee,
              note,
            ),
          });
          return;
        }
        if (type === 'deposit' || type === 'withdrawal') {
          const deposit = type === 'deposit';
          if (!isBitcoin(deposit ? buyAsset : sellAsset)) return out.skip(row.line, `Fiat ${type}`);
          out.add(row.line, {
            kind: type,
            externalRef,
            occurredAt,
            sats: Math.abs(parseSats(row.get(deposit ? 'buy_amount' : 'sell_amount')) ?? 0),
            ...amounts({}, fee, note),
          });
          return;
        }
        out.skip(row.line, `21bitcoin ${type || 'entry'} is not a trade`);
      });
    return out.result();
  },
};
