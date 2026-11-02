// Bitpanda importer written for this project. Column meanings follow the MIT-licensed
// bitpanda-csv reader (https://github.com/veeso/bitpanda-csv @ 6b1a13a8, Copyright (c) 2022
// Christian Visintin); no code was copied from it. See VENDOR.md.
//
// A few lines of account details come first, then: Transaction ID, Timestamp, Transaction Type,
// In/Out, Amount Fiat, Fiat, Amount Asset, Asset, Asset market price, Asset market price currency,
// Asset class, Product ID, Fee, Fee asset, Spread, Spread Currency. Empty cells are written "-".

import type { TradeImporter } from '../tradeDraft';
import { parseCents, parseSats } from './amounts';
import { hasHeaders, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isBitcoin } from './drafts';

const REQUIRED = [
  'transaction id',
  'timestamp',
  'transaction type',
  'in/out',
  'amount fiat',
  'amount asset',
  'asset',
];

const cell = (value: string) => (value === '-' ? '' : value);

export const bitpandaImporter: TradeImporter = {
  id: 'bitpanda',
  label: 'Bitpanda',
  detect: (text) => hasHeaders(text, REQUIRED),
  parse(text) {
    const out = new ImportCollector('bitpanda');
    for (const row of readCsvTable(text, REQUIRED)?.rows ?? [])
      out.row(row.line, () => {
        if (!isBitcoin(row.get('asset'))) return out.skip(row.line, 'Not bitcoin');
        const type = row.get('transaction type').toLowerCase();
        const base = {
          externalRef: row.get('transaction id') || undefined,
          occurredAt: parseTimestamp(row.get('timestamp')) ?? '',
          sats: Math.abs(parseSats(cell(row.get('amount asset'))) ?? 0),
        };
        const fee = feeFields(cell(row.get('fee')), cell(row.get('fee asset')));
        const spread = cell(row.get('spread'));
        const spreadNote = spread
          ? `Spread ${spread} ${cell(row.get('spread currency'))}`.trim()
          : undefined;
        if (type === 'buy' || type === 'sell') {
          out.add(row.line, {
            ...base,
            kind: type,
            ...amounts(
              fiatFields(parseCents(cell(row.get('amount fiat'))), row.get('fiat')),
              fee,
              spreadNote,
            ),
          });
          return;
        }
        if (type === 'withdrawal' || type === 'deposit') {
          out.add(row.line, { ...base, kind: type, ...amounts({}, fee) });
          return;
        }
        if (type === 'transfer')
          return out.skip(row.line, 'Reward or internal transfer, not a trade');
        out.skip(row.line, `Bitpanda ${type || 'entry'} is not a trade`);
      });
    return out.result();
  },
};
