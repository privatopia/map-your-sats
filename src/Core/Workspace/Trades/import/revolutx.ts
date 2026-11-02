// Revolut X importer adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker)
// @ f7c63dfa, src/app/api/transactions/import/parsers/revolutx.ts.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// Symbol, Type, Quantity, Price, Value, Fees, Date. The export follows the app language: amounts
// may use a decimal comma, spaces as thousands separators and a currency symbol, and month names
// are localised (English and Polish are read). Times have no zone and are read as UTC.

import type { TradeImporter } from '../tradeDraft';
import { currencyInAmount, parseCents, parseSats, satsTimesPrice } from './amounts';
import { readCsvTable, headerCandidates } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector } from './drafts';

const REQUIRED = ['symbol', 'type', 'quantity', 'price', 'value', 'fees', 'date'];

export const revolutXImporter: TradeImporter = {
  id: 'revolutx',
  label: 'Revolut X',
  detect: (text) =>
    headerCandidates(text, 1).some(
      (cells) => cells.length === REQUIRED.length && REQUIRED.every((name) => cells.includes(name)),
    ),
  parse(text) {
    const out = new ImportCollector('revolutx');
    for (const row of readCsvTable(text, REQUIRED)?.rows ?? [])
      out.row(row.line, () => {
        if (row.get('symbol').toUpperCase() !== 'BTC')
          return out.skip(row.line, 'Not bitcoin (fiat top-up or another coin)');
        const type = row.get('type').toLowerCase();
        const kind = /kupno|buy|purchase/.test(type)
          ? 'buy'
          : /sprzeda|sell|sale/.test(type)
            ? 'sell'
            : undefined;
        if (!kind) return out.skip(row.line, 'Not a buy or sell');
        const priceCell = row.get('price');
        const valueCell = row.get('value');
        const feeCell = row.get('fees');
        const currency = currencyInAmount(priceCell || valueCell) ?? 'USD';
        const sats = Math.abs(parseSats(row.get('quantity'), 'auto') ?? 0);
        const value = Math.abs(parseCents(valueCell, 'auto') ?? 0);
        const price = Math.abs(parseCents(priceCell, 'auto') ?? 0);
        out.add(row.line, {
          kind,
          occurredAt: parseTimestamp(row.get('date')) ?? '',
          sats,
          ...amounts(
            fiatFields(value || (price ? satsTimesPrice(sats, price) : 0), currency),
            feeFields(feeCell, currencyInAmount(feeCell) ?? currency, 'auto'),
          ),
        });
      });
    return out.result();
  },
};
