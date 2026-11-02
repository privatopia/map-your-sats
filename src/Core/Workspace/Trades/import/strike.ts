// Strike importer adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker)
// @ f7c63dfa, src/app/api/transactions/import/parsers/strike.ts.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// Two statement layouts:
// - A (older): Transaction ID, Time (UTC), Status, Transaction Type, Amount EUR, Fee EUR,
//   Amount BTC, Fee BTC, Description, Exchange Rate, Transaction Hash
// - B (newer): Reference, Date & Time (UTC), Transaction Type, Amount EUR, Fee EUR, Amount BTC,
//   Fee BTC, BTC Price, Cost Basis (EUR), Destination, Description, Transaction Hash, Note
// The fiat columns are named after the account currency (Amount USD, Fee GBP, ...).

import type { TradeImporter } from '../tradeDraft';
import { parseCents, parseSats, satsTimesPrice } from './amounts';
import { headerCandidates, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isTxid } from './drafts';

const REQUIRED = ['transaction type', 'amount btc', 'fee btc'];

/** The account currency from an "Amount EUR" style header. */
function strikeCurrency(headers: string[]): string | undefined {
  for (const header of headers) {
    const match = /^amount ([a-z]{3})$/.exec(header);
    if (match && match[1] !== 'btc') return match[1].toUpperCase();
  }
  return undefined;
}

export const strikeImporter: TradeImporter = {
  id: 'strike',
  label: 'Strike',
  detect: (text) =>
    headerCandidates(text).some(
      (cells) => REQUIRED.every((name) => cells.includes(name)) && !!strikeCurrency(cells),
    ),
  parse(text) {
    const out = new ImportCollector('strike');
    const table = readCsvTable(text, REQUIRED);
    const currency = strikeCurrency(table?.headers ?? []) ?? '';
    const amountColumn = `amount ${currency.toLowerCase()}`;
    const feeColumn = `fee ${currency.toLowerCase()}`;
    for (const row of table?.rows ?? [])
      out.row(row.line, () => {
        if (row.get('status').toLowerCase() === 'reversed')
          return out.skip(row.line, 'Reversed transaction');
        const type = row.get('transaction type').toLowerCase();
        const description = row.get('description').toLowerCase();
        const sats = parseSats(row.get('amount btc')) ?? 0;
        const cents = parseCents(row.get(amountColumn)) ?? 0;
        const price = parseCents(row.get('exchange rate', 'btc price'));
        const occurredAt = parseTimestamp(row.get('time (utc)', 'date & time (utc)')) ?? '';
        const externalRef = row.get('transaction id', 'reference') || undefined;
        const hash = row.get('transaction hash');
        const note = row.get('note') || undefined;
        const base = { externalRef, occurredAt, sats: Math.abs(sats) };

        if (type === 'deposit' || type === 'withdrawal')
          if (!sats) return out.skip(row.line, `Fiat ${type}`);
        if ((type === 'send' || type === 'withdrawal') && sats < 0) {
          out.add(row.line, {
            ...base,
            kind: 'withdrawal',
            txid: isTxid(hash) ? hash.toLowerCase() : undefined,
            address: row.get('destination') || undefined,
            ...amounts({}, feeFields(row.get('fee btc'), 'BTC'), note),
          });
          return;
        }
        if ((type === 'receive' || type === 'deposit') && sats > 0) {
          out.add(row.line, {
            ...base,
            kind: 'deposit',
            txid: isTxid(hash) ? hash.toLowerCase() : undefined,
            note: hash ? note : (note ?? 'Lightning'),
          });
          return;
        }
        if (cents < 0 && !sats && description.includes('initiated target order'))
          return out.skip(row.line, 'Target order placed; the executed order is imported');
        if (cents > 0 && (description.includes('cancelled') || description.includes('expired')))
          return out.skip(row.line, 'Target order refund');
        if (sats > 0 && !cents && description.includes('executed target order')) {
          out.add(row.line, {
            ...base,
            kind: 'buy',
            ...amounts(
              fiatFields(price ? satsTimesPrice(sats, price) : 0, currency),
              {},
              'Target order',
            ),
          });
          return;
        }
        if ((cents < 0 && sats > 0) || (cents > 0 && sats < 0)) {
          out.add(row.line, {
            ...base,
            kind: sats > 0 ? 'buy' : 'sell',
            ...amounts(fiatFields(cents, currency), feeFields(row.get(feeColumn), currency), note),
          });
          return;
        }
        out.skip(row.line, `Strike ${type || 'entry'} is not a trade`);
      });
    return out.result();
  },
};
