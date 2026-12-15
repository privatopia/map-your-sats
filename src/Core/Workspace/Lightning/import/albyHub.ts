// Alby Hub transactions CSV export. Layout read from Alby Hub's source code, not from a real
// file: getAlby/hub `frontend/src/components/transactions-utils.tsx` (`convertToCSV`, the export
// request), `api/models.go` (`Transaction`) and `api/transactions.go`; see VENDOR.md.
//
// - The header is the keys of the first transaction, then one `label_<key>` column per user
//   label, so columns are read by name and may be missing (`metadata`, `boostagram`).
// - Every value is quoted; text starting with `=`, `+`, `-` or `@` gets a leading apostrophe.
// - `type` is incoming or outgoing; amounts are unsigned millisatoshis (`amountMsat`, and the
//   older `amount`), the routing fee separate (`feesPaidMsat`, older `feesPaid`).
// - The export includes failed and pending payments: only `state` settled is read.
// - Times are RFC 3339 with offset; the entry takes the settlement time.
// - The payment hash is kept. Only when a row has no hash but a preimage is the hash computed:
//   its SHA-256. The preimage itself is never kept.
// - Entry IDs are `alby:in:<hash>` or `alby:out:<hash>`, and `alby:<id>` for a row without a
//   hash: `id` is a row number of one hub's database, which another hub reuses.
// - `invoice`, `metadata` (payer data, comments), `boostagram`, `appId` and the label columns
//   are never read.

import type { CsvRow } from '../../Trades/import/csv';
import { hasHeaders } from '../../Trades/import/csv';
import {
  hex32,
  isoTime,
  LightningImportCollector,
  LightningRowProblem,
  noteOf,
  parseInteger,
  satToMsat,
  type LightningImporter,
} from './importer';
import { hashCell, hashOfPreimage, readWalletTable, unguard } from './walletCsv';

const REQUIRED = ['id', 'type', 'state', 'paymentHash', 'createdAt'];

/** Millisatoshis from the first column that has a value: whole msat columns, then whole sats. */
function msatOf(row: CsvRow, msatColumns: string[], satColumn: string, blank?: number): number {
  for (const column of msatColumns) {
    const text = row.get(column);
    if (!text) continue;
    const value = parseInteger(text);
    if (value === undefined || value < 0) throw new LightningRowProblem('Amount not recognised');
    return value;
  }
  const text = row.get(satColumn);
  if (text) {
    const sats = parseInteger(text);
    const value = sats === undefined || sats < 0 ? undefined : satToMsat(sats);
    if (value === undefined) throw new LightningRowProblem('Amount not recognised');
    return value;
  }
  if (blank !== undefined) return blank;
  throw new LightningRowProblem('No amount');
}

export const albyHubImporter: LightningImporter = {
  id: 'alby-hub-csv',
  label: 'Alby Hub (CSV export)',
  detect: (text) => hasHeaders(text, REQUIRED),
  parse(text) {
    const out = new LightningImportCollector('alby-hub-csv');
    const table = readWalletTable(text, REQUIRED, out, 'Not an Alby Hub CSV export');
    if (!table) return out.result();
    for (const row of table.rows)
      out.row(row.line, () => {
        const id = row.get('id');
        if (!id) throw new LightningRowProblem('No payment ID');
        const type = row.get('type').toLowerCase();
        if (type !== 'incoming' && type !== 'outgoing')
          throw new LightningRowProblem('Alby Hub transaction type not supported');
        if (row.get('state').toLowerCase() !== 'settled')
          throw new LightningRowProblem(
            row.get('state').toLowerCase() === 'pending'
              ? 'Not settled yet'
              : type === 'incoming'
                ? 'Invoice not paid'
                : 'Payment did not succeed',
            true,
          );
        const time = isoTime(row.get('settledAt') || row.get('updatedAt') || row.get('createdAt'));
        if (!time) throw new LightningRowProblem('Date not recognised or without time zone');
        const amount = msatOf(row, ['amountMsat', 'amount'], 'amountSat');
        if (amount === 0) throw new LightningRowProblem('No amount');
        const fee = msatOf(row, ['feesPaidMsat', 'feesPaid'], 'feesPaidSat', 0);
        let paymentHash = hashCell(row.get('paymentHash'), 'Payment hash not recognised');
        if (!paymentHash) {
          const preimage = row.get('preimage');
          if (preimage) {
            if (!hex32(preimage)) throw new LightningRowProblem('Preimage not recognised');
            paymentHash = hashOfPreimage(preimage);
          }
        }
        out.add(row.line, {
          // The row ID is the hub's database row number, unique only within one hub: a
          // reinstalled or second hub reuses it, so the payment hash with its direction names
          // the entry where there is one.
          id: paymentHash
            ? `alby:${type === 'incoming' ? 'in' : 'out'}:${paymentHash}`
            : 'alby:' + id,
          time,
          msat: type === 'incoming' ? amount : -amount,
          feeMsat: fee,
          kind: type === 'incoming' ? 'receipt' : 'payment',
          paymentHash,
          note: noteOf(unguard(row.get('description'))),
        });
      });
    return out.result();
  },
};
