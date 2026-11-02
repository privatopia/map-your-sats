// Cash App importer adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker)
// @ f7c63dfa, src/app/api/transactions/import/parsers/cashapp.ts.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// Transaction ID, Date, Transaction Type, Currency, Amount, Fee, Net Amount, Asset Type,
// Asset Price, Asset Amount. "Amount" is what was spent on or received for bitcoin; the fee is
// listed separately. Dates carry a US zone abbreviation ("2025-12-30 23:22:22 PST").

import type { TradeDraftKind, TradeImporter } from '../tradeDraft';
import { parseCents, parseSats, satsTimesPrice } from './amounts';
import { hasHeaders, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector } from './drafts';

const REQUIRED = ['transaction type', 'asset type', 'asset price', 'asset amount'];

function cashAppKind(type: string): TradeDraftKind | undefined {
  if (type.includes('buy')) return 'buy';
  if (type.includes('sale') || type.includes('sell')) return 'sell';
  if (type.includes('withdrawal')) return 'withdrawal';
  if (type.includes('deposit')) return 'deposit';
  return undefined;
}

export const cashAppImporter: TradeImporter = {
  id: 'cashapp',
  label: 'Cash App',
  detect: (text) => hasHeaders(text, REQUIRED),
  parse(text) {
    const out = new ImportCollector('cashapp');
    for (const row of readCsvTable(text, REQUIRED)?.rows ?? [])
      out.row(row.line, () => {
        const asset = row.get('asset type').toUpperCase();
        if (asset && asset !== 'BTC') return out.skip(row.line, 'Not bitcoin');
        const type = row.get('transaction type').toLowerCase();
        const kind = cashAppKind(type);
        if (!kind) return out.skip(row.line, `Cash App ${type || 'entry'} is not a trade`);
        const currency = row.get('currency') || 'USD';
        const sats = Math.abs(parseSats(row.get('asset amount')) ?? 0);
        const lightning = type.includes('lightning') ? 'Lightning' : undefined;
        const base = {
          kind,
          externalRef: row.get('transaction id') || undefined,
          occurredAt: parseTimestamp(row.get('date')) ?? '',
          sats,
        };
        if (kind === 'withdrawal' || kind === 'deposit') {
          out.add(row.line, { ...base, note: lightning });
          return;
        }
        const price = parseCents(row.get('asset price'));
        const cents = parseCents(row.get('amount')) || (price ? satsTimesPrice(sats, price) : 0);
        out.add(row.line, {
          ...base,
          ...amounts(fiatFields(cents, currency), feeFields(row.get('fee'), currency)),
        });
      });
    return out.result();
  },
};
