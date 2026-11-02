// Bitstamp importer written for this project. The column layout and the meaning of Value
// (excluding the fee) follow the Apache-2.0 gocryptoadmin reader
// (https://github.com/mariotoffia/gocryptoadmin @ f545d200, txlog/bitstamp/bst.go); no code was
// copied from it. See VENDOR.md.
//
// Type, Datetime, Account, Amount, Value, Rate, Fee, Sub Type. Amounts carry their unit
// ("0.50000000 BTC", "3827.22 EUR"). Datetime ("Dec. 19, 2017, 02:10 PM") is UTC.
// Bitstamp's newer export with separate currency columns is not covered.

import type { TradeImporter } from '../tradeDraft';
import { parseCents, parseSats } from './amounts';
import { hasHeaders, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isBitcoin } from './drafts';

const REQUIRED = ['type', 'datetime', 'account', 'amount', 'value', 'rate', 'fee', 'sub type'];

const unit = (value: string) => /([A-Za-z]+)\s*$/.exec(value)?.[1] ?? '';

export const bitstampImporter: TradeImporter = {
  id: 'bitstamp',
  label: 'Bitstamp',
  detect: (text) => hasHeaders(text, REQUIRED),
  parse(text) {
    const out = new ImportCollector('bitstamp');
    for (const row of readCsvTable(text, REQUIRED)?.rows ?? [])
      out.row(row.line, () => {
        const amount = row.get('amount');
        if (!isBitcoin(unit(amount))) return out.skip(row.line, 'Not bitcoin');
        const type = row.get('type').toLowerCase();
        const side = row.get('sub type').toLowerCase();
        const base = {
          occurredAt: parseTimestamp(row.get('datetime')) ?? '',
          sats: Math.abs(parseSats(amount) ?? 0),
        };
        const feeCell = row.get('fee');
        const fee = feeFields(feeCell, unit(feeCell));
        if (type === 'market' || type === 'limit' || type === 'instant') {
          if (side !== 'buy' && side !== 'sell') return out.skip(row.line, 'Not a buy or sell');
          const value = row.get('value');
          out.add(row.line, {
            ...base,
            kind: side,
            ...amounts(fiatFields(parseCents(value), unit(value)), fee),
          });
          return;
        }
        if (type === 'deposit' || type === 'withdrawal') {
          out.add(row.line, { ...base, kind: type, ...amounts({}, fee) });
          return;
        }
        out.skip(row.line, `Bitstamp ${type || 'entry'} is not a trade`);
      });
    return out.result();
  },
};
