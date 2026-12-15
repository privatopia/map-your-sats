// Zeus activity CSV export. Layout read from Zeus's source code, not from a real file:
// ZeusLN/zeus `utils/ActivityCsvUtils.ts` (columns), `utils/CsvUtils.ts` (quoting and the formula
// guard), `views/Tools/ActivityExport.tsx` (which rows go into which file), `models/Invoice.ts`,
// `models/Payment.ts`, `models/CashuInvoice.ts`; see VENDOR.md.
//
// Zeus writes three files; this importer reads each of them:
// - invoices: Amount Paid (sat), Payment Request, Payment Hash, Memo, Note, Creation Date, Expiry
// - payments: Destination, Payment Request, Payment Hash, Amount Paid (sat), Memo, Note,
//   Creation Date
// - on-chain: Transaction Hash, Amount (sat), Total Fees (sat), Note, Timestamp
//
// - Amounts are sats computed as msat / 1000, so they may have up to three decimals.
// - A payment states what reached the payee; Zeus does not export its routing fee.
// - Times are JavaScript's `Date#toString` in the device's zone, offset included. A time without
//   an offset is read in the time zone the user chooses; it is never taken as UTC.
// - The invoice file does not say whether an invoice was paid. Unpaid invoices are in it unless
//   the activity filter hides them; for them the amount column holds the requested amount.
// - Cashu (ecash) invoices have no payment hash and are skipped; Cashu payments without one too.
// - The node's on-chain transactions belong to a Bitcoin wallet, not the Lightning ledger.
// - Destination (the payee's node) and Payment Request (the invoice) are never read.

import { hasHeaders, type CsvRow } from '../../Trades/import/csv';
import {
  LightningImportCollector,
  LightningRowProblem,
  noteOf,
  type LightningImporter,
} from './importer';
import { hashCell, readWalletTable, rowTime, satDecimalMsat, unguard } from './walletCsv';

const INVOICES = [
  'Amount Paid (sat)',
  'Payment Request',
  'Payment Hash',
  'Creation Date',
  'Expiry',
];
const PAYMENTS = [
  'Destination',
  'Payment Request',
  'Payment Hash',
  'Amount Paid (sat)',
  'Creation Date',
];
const ON_CHAIN = ['Transaction Hash', 'Amount (sat)', 'Total Fees (sat)', 'Timestamp'];
const LAYOUTS = [PAYMENTS, INVOICES, ON_CHAIN];

const CASHU = 'Cashu (ecash) row without payment hash: not part of the Lightning node';

function readLightningRow(
  out: LightningImportCollector,
  row: CsvRow,
  file: 'invoice' | 'payment',
  timeZone: string | undefined,
  needs: { timeZone: boolean },
) {
  out.row(row.line, () => {
    const hash = hashCell(row.get('Payment Hash'), 'Payment hash not recognised');
    if (!hash) throw new LightningRowProblem(CASHU, true);
    const msat = satDecimalMsat(row.get('Amount Paid (sat)'));
    if (msat === undefined) throw new LightningRowProblem('Amount not recognised');
    // A failed payment sums no successful part: Zeus writes 0.
    if (msat === 0)
      throw new LightningRowProblem(
        file === 'invoice' ? 'Invoice not paid' : 'Payment did not succeed',
        true,
      );
    const time = rowTime(row.get('Creation Date'), timeZone, needs);
    out.add(row.line, {
      id: `zeus:${file}:${hash}`,
      time,
      msat: file === 'invoice' ? msat : -msat,
      feeMsat: 0,
      kind: file === 'invoice' ? 'receipt' : 'payment',
      paymentHash: hash,
      note: noteOf(unguard(row.get('Memo')), unguard(row.get('Note'))),
    });
  });
}

export const zeusImporter: LightningImporter = {
  id: 'zeus-csv',
  label: 'Zeus (CSV export)',
  hint: 'Zeus exports invoices, payments and on-chain transactions as three files: import the invoices and the payments file. The invoices file does not say whether an invoice was paid, so turn off unpaid invoices in the activity filter before exporting. Payment fees are not in the export.',
  detect: (text) => LAYOUTS.some((layout) => hasHeaders(text, layout)),
  parse(text, options) {
    const out = new LightningImportCollector('zeus-csv');
    const layout = LAYOUTS.find((columns) => hasHeaders(text, columns)) ?? PAYMENTS;
    const table = readWalletTable(text, layout, out, 'Not a Zeus CSV export');
    if (!table) return out.result();
    const needs = { timeZone: false };
    for (const row of table.rows) {
      if (layout === ON_CHAIN)
        out.problem(
          row.line,
          "The node's on-chain wallet: add it as a Bitcoin wallet, not to the Lightning ledger",
          true,
        );
      else
        readLightningRow(
          out,
          row,
          layout === INVOICES ? 'invoice' : 'payment',
          options?.timeZone,
          needs,
        );
    }
    const result = out.result();
    return needs.timeZone ? { ...result, needsTimeZone: true } : result;
  },
};
