// Phoenix wallet CSV export. Field meanings follow Kassiber's written import specification
// (https://github.com/bitcoinaustria/kassiber, docs/reference/imports.md, section "Phoenix",
// MIT License, Copyright (c) 2026 Bitcoin Austria); see VENDOR.md. No code was copied.
//
// Columns: date, id, type, amount_msat, amount_fiat, fee_credit_msat, mining_fee_sat,
// mining_fee_fiat, service_fee_msat, service_fee_fiat, payment_hash, tx_id, confirmed_at,
// destination, description. Only date, id, type and amount_msat are required.
//
// `amount_msat` is signed. A payment out states what left the wallet, fees included; a payment
// in states what arrived after its fees. The fees are `mining_fee_sat * 1000 + service_fee_msat`.
// A ledger entry keeps the principal in `msat` and the fees in `feeMsat`, so for every row the
// balance change `msat - feeMsat` equals `amount_msat`. `fee_credit_msat` is not read: credit
// received is part of the received amount, and credit spent is part of a purchase's fees.
// `destination` is not kept: an invoice or a Lightning address names the payee's node.

import type { LightningEntryKind } from '../lightningRecords';
import { hasHeaders, readCsvTable, type CsvTable } from '../../Trades/import/csv';
import {
  hex32,
  isoTime,
  LIGHTNING_CSV_LIMITS,
  LightningImportCollector,
  LightningRowProblem,
  MAX_LIGHTNING_IMPORT_BYTES,
  noteOf,
  parseInteger,
  satToMsat,
  TOO_MANY_ROWS,
  type LightningImporter,
} from './importer';

const REQUIRED = ['date', 'id', 'type', 'amount_msat'];

/** Payments out: the amount is the debit with its fees. */
const OUT: Record<string, LightningEntryKind> = {
  lightning_sent: 'payment',
  swap_out: 'swap-out',
  legacy_swap_out: 'swap-out',
  channel_close: 'channel-close',
};
/** Payments in: the amount is what arrived after the fees. */
const IN: Record<string, LightningEntryKind> = {
  lightning_received: 'receipt',
  legacy_pay_to_open: 'receipt',
  swap_in: 'swap-in',
  legacy_swap_in: 'swap-in',
};
/** Rows that move only fees: the debit is exactly the fees. */
const FEES_ONLY = new Set(['fee_bumping', 'liquidity_purchase']);

/** A fee column: blank is zero; anything else must be a whole non-negative number. */
function feeCell(text: string): number {
  if (!text) return 0;
  const value = parseInteger(text);
  if (value === undefined) throw new LightningRowProblem('Fee not recognised');
  if (value < 0) throw new LightningRowProblem('Phoenix never writes a negative fee');
  return value;
}

/** An optional 32-byte hex column: blank is none, anything else must be valid. */
function hashCell(text: string, problem: string): string | undefined {
  if (!text) return undefined;
  const hash = hex32(text);
  if (!hash) throw new LightningRowProblem(problem);
  return hash;
}

export const phoenixImporter: LightningImporter = {
  id: 'phoenix-csv',
  label: 'Phoenix (CSV export)',
  detect: (text) => hasHeaders(text, REQUIRED),
  parse(text) {
    const out = new LightningImportCollector('phoenix-csv');
    if (text.length > MAX_LIGHTNING_IMPORT_BYTES) {
      out.problem(0, 'The file is too large');
      return out.result();
    }
    let table: CsvTable | undefined;
    try {
      table = readCsvTable(text, REQUIRED, ',', LIGHTNING_CSV_LIMITS);
    } catch {
      out.problem(0, TOO_MANY_ROWS);
      return out.result();
    }
    if (!table) {
      out.problem(0, 'Not a Phoenix CSV export');
      return out.result();
    }
    for (const row of table.rows)
      out.row(row.line, () => {
        const id = row.get('id');
        if (!id) throw new LightningRowProblem('No payment ID');
        const time = isoTime(row.get('date'));
        if (!time) throw new LightningRowProblem('Date not recognised or without time zone');
        const amount = parseInteger(row.get('amount_msat'));
        if (amount === undefined) throw new LightningRowProblem('Amount not recognised');
        const mining = satToMsat(feeCell(row.get('mining_fee_sat')));
        const fee =
          mining === undefined ? undefined : mining + feeCell(row.get('service_fee_msat'));
        if (fee === undefined || !Number.isSafeInteger(fee))
          throw new LightningRowProblem('Fee not recognised');
        const type = row.get('type').toLowerCase();
        let kind: LightningEntryKind;
        let msat: number;
        if (Object.hasOwn(OUT, type)) {
          if (amount >= 0)
            throw new LightningRowProblem('A payment out must have a negative amount');
          if (fee > -amount)
            throw new LightningRowProblem('The fees exceed the amount that left the wallet');
          kind = OUT[type];
          msat = amount + fee;
        } else if (Object.hasOwn(IN, type)) {
          if (amount < 0) throw new LightningRowProblem('A payment in must not be negative');
          if (amount + fee <= 0) throw new LightningRowProblem('No amount');
          kind = IN[type];
          msat = amount + fee;
        } else if (FEES_ONLY.has(type)) {
          if (fee <= 0 || amount !== -fee)
            throw new LightningRowProblem('The amount must equal the fees for this payment type');
          kind = 'fee';
          msat = 0;
        } else throw new LightningRowProblem('Phoenix payment type not supported');
        out.add(row.line, {
          id: 'phoenix:' + id,
          time,
          msat,
          feeMsat: fee,
          kind,
          paymentHash: hashCell(row.get('payment_hash'), 'Payment hash not recognised'),
          txid: hashCell(row.get('tx_id'), 'Transaction ID not recognised'),
          note: noteOf(row.get('description'), row.get('amount_fiat')),
        });
      });
    return out.result();
  },
};
