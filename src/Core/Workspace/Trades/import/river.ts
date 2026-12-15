// River importer adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker)
// @ f7c63dfa, src/app/api/transactions/import/parsers/river.ts.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// Date, Sent Amount, Sent Currency, Received Amount, Received Currency, Fee Amount,
// Fee Currency, Tag. The tag says Buy, Sell or Interest; an empty tag is a bitcoin deposit
// (received) or withdrawal (sent). Interest paid in bitcoin is a BTC credit, booked like an
// affiliate credit. Dates have no zone and are read as UTC.
// Optional columns read on deposits and withdrawals (names as in Kassiber's River importer,
// https://github.com/bitcoinaustria/kassiber @ deeafb90, crates/wallets/src/file_import/river.rs):
// `Payment Hash` of a Lightning row, matched with an own Lightning ledger
// (`Lightning/transfers.ts`), and `Transaction ID` when it is a chain transaction id (64 hex
// digits) on a row without a payment hash, kept as the reported txid. Neither column was checked
// against a file from River itself.

import type { TradeImporter } from '../tradeDraft';
import { parseCents, parseSats } from './amounts';
import { hasHeaders, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isBitcoin, isTxid } from './drafts';

const REQUIRED = [
  'date',
  'sent amount',
  'sent currency',
  'received amount',
  'received currency',
  'tag',
];

export const riverImporter: TradeImporter = {
  id: 'river',
  label: 'River',
  detect: (text) => hasHeaders(text, REQUIRED),
  parse(text) {
    const out = new ImportCollector('river');
    for (const row of readCsvTable(text, REQUIRED)?.rows ?? [])
      out.row(row.line, () => {
        const tag = row.get('tag').toLowerCase();
        const sent = row.get('sent currency');
        const received = row.get('received currency');
        const occurredAt = parseTimestamp(row.get('date')) ?? '';
        const fee = feeFields(row.get('fee amount'), row.get('fee currency') || sent);
        // A Lightning row's payment hash; otherwise a chain transaction id, if the row has one.
        const hash = row.get('payment hash');
        const paymentHash = isTxid(hash) ? hash.toLowerCase() : undefined;
        const id = row.get('transaction id');
        const txid = !paymentHash && isTxid(id) ? id.toLowerCase() : undefined;
        const transfer = { ...(paymentHash && { paymentHash }), ...(txid && { txid }) };
        if (tag === 'interest') {
          if (!isBitcoin(received)) return out.skip(row.line, 'Interest payment, not a trade');
          // Bitcoin credited as interest: acquired at its value on receipt, like other credits.
          if (fee.feeAmount)
            return out.skip(
              row.line,
              'Check whether the credited amount includes the separate fee before recording this credit',
            );
          out.add(row.line, {
            kind: 'affiliate-credit',
            occurredAt,
            sats: Math.abs(parseSats(row.get('received amount')) ?? 0),
            note: 'Interest',
          });
          return;
        }
        if (tag === 'buy' && isBitcoin(received)) {
          out.add(row.line, {
            kind: 'buy',
            occurredAt,
            sats: Math.abs(parseSats(row.get('received amount')) ?? 0),
            ...amounts(fiatFields(parseCents(row.get('sent amount')), sent), fee),
          });
          return;
        }
        if (tag === 'sell' && isBitcoin(sent)) {
          out.add(row.line, {
            kind: 'sell',
            occurredAt,
            sats: Math.abs(parseSats(row.get('sent amount')) ?? 0),
            ...amounts(fiatFields(parseCents(row.get('received amount')), received), fee),
          });
          return;
        }
        if (!tag && isBitcoin(received) && !parseCents(row.get('sent amount'))) {
          out.add(row.line, {
            kind: 'deposit',
            occurredAt,
            sats: Math.abs(parseSats(row.get('received amount')) ?? 0),
            ...transfer,
          });
          return;
        }
        if (!tag && isBitcoin(sent) && !parseCents(row.get('received amount'))) {
          out.add(row.line, {
            kind: 'withdrawal',
            occurredAt,
            sats: Math.abs(parseSats(row.get('sent amount')) ?? 0),
            ...transfer,
            ...amounts({}, fee),
          });
          return;
        }
        out.skip(
          row.line,
          isBitcoin(sent) || isBitcoin(received) ? 'Row not recognised' : 'No bitcoin in this row',
        );
      });
    return out.result();
  },
};
