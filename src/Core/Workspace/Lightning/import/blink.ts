// Blink wallet CSV export (custodial accounts from the server, self-custodial accounts written on
// the device in the same layout). Layout read from Blink's source code, not from a real file:
// GaloyMoney/blink `core/api/src/services/ledger/csv-wallet-export.ts` and `translate.ts`,
// blinkbitcoin/blink-mobile `app/self-custodial/mappers/transaction-csv.ts`; see VENDOR.md.
//
// Columns: id, walletId, type, credit, debit, fee, currency, timestamp, pendingConfirmation,
// journalId, lnMemo, usd, feeUsd, recipientWalletId, username, memoFromPayer, paymentHash, pubkey,
// feeKnownInAdvance, address, txHash, displayAmount, displayFee, displayCurrency.
//
// - `paymentHash` and `txHash` hold the same ledger value: the payment hash on Lightning rows, the
//   transaction ID on on-chain rows. The row type decides which one an entry keeps.
// - `credit` and `debit` are unsigned, in sats for `currency=BTC` and in US cents for the dollar
//   wallet (`USD`). A dollar-wallet row changes no bitcoin balance: its entry has no amount and
//   keeps the payment hash, so only a hash can match it; the dollar amount goes into the note.
// - The fee is inside the debit: a payment's principal is `debit - fee`.
// - `timestamp` is JavaScript's `Date#toString`, with the server's or the device's offset.
// - `walletId`, `username`, `recipientWalletId`, `memoFromPayer`, `pubkey` (the payee's node) and
//   `address` are never read.

import type { LightningEntryKind } from '../lightningRecords';
import { hasHeaders, type CsvRow } from '../../Trades/import/csv';
import {
  hex32,
  LightningImportCollector,
  LightningRowProblem,
  noteOf,
  type LightningImporter,
} from './importer';
import { hashCell, readWalletTable, rowTime, satCell } from './walletCsv';

const REQUIRED = [
  'id',
  'walletId',
  'type',
  'credit',
  'debit',
  'fee',
  'currency',
  'timestamp',
  'paymentHash',
  'txHash',
];

/** Lightning rows and payments inside Blink: the hash column is a payment hash (or blank). */
const LIGHTNING = new Set([
  'invoice',
  'payment',
  'fee_reimbursement',
  'ln_on_us',
  'on_us',
  'spark_transfer',
]);
/** On-chain rows: the hash column is the transaction ID. */
const ON_CHAIN = new Set(['onchain_receipt', 'onchain_payment']);
/** Moves inside Blink with neither: to a Blink on-chain address, or between the account's
 * bitcoin and dollar wallets. */
const INTERNAL = new Set([
  'onchain_on_us',
  'self_trade',
  'ln_self_trade',
  'onchain_self_trade',
  'conversion',
]);
const BETWEEN_WALLETS = new Set([
  'self_trade',
  'ln_self_trade',
  'onchain_self_trade',
  'conversion',
]);
/** Types that only go one way. */
const CREDIT_ONLY = new Set(['invoice', 'onchain_receipt', 'fee_reimbursement']);
const DEBIT_ONLY = new Set(['payment', 'onchain_payment']);

/** A dollar amount in cents, written as a whole or decimal number. */
function centsCell(text: string): number {
  if (!text) return 0;
  if (!/^\d{1,15}(?:\.\d{1,6})?$/.test(text))
    throw new LightningRowProblem('Amount not recognised');
  return Number(text);
}

interface Refund {
  /** The refund's file line. */
  line: number;
  sats: number;
  used: boolean;
}

export const blinkImporter: LightningImporter = {
  id: 'blink-csv',
  label: 'Blink (CSV export)',
  hint: 'Dollar-wallet (Stablesats) rows are stated in US cents. They change no bitcoin balance and are imported without an amount, with their payment hash.',
  detect: (text) => hasHeaders(text, REQUIRED),
  parse(text, options) {
    const out = new LightningImportCollector('blink-csv');
    const table = readWalletTable(text, REQUIRED, out, 'Not a Blink CSV export');
    if (!table) return out.result();
    const needs = { timeZone: false };
    const type = (row: CsvRow) => row.get('type').toLowerCase();
    const currency = (row: CsvRow) => row.get('currency').toUpperCase();

    // A refund of an unused fee reserve repeats its payment's hash; it lowers that payment's fee.
    const refunds = new Map<string, Refund>();
    for (const row of table.rows) {
      if (type(row) !== 'fee_reimbursement' || currency(row) !== 'BTC') continue;
      const hash = hex32(row.get('paymentHash'));
      const sats = /^\d{1,16}$/.test(row.get('credit')) ? Number(row.get('credit')) : 0;
      if (hash && sats > 0 && !refunds.has(hash))
        refunds.set(hash, { line: row.line, sats, used: false });
    }

    const read = (row: CsvRow) =>
      out.row(row.line, () => {
        const id = row.get('id');
        if (!id) throw new LightningRowProblem('No payment ID');
        if (row.get('pendingConfirmation').toLowerCase() === 'true')
          throw new LightningRowProblem('Not settled yet', true);
        const kind = type(row);
        if (!LIGHTNING.has(kind) && !ON_CHAIN.has(kind) && !INTERNAL.has(kind))
          throw new LightningRowProblem('Blink transaction type not supported');
        const wallet = currency(row);
        if (wallet !== 'BTC' && wallet !== 'USD')
          throw new LightningRowProblem('Currency not supported');
        const time = rowTime(row.get('timestamp'), options?.timeZone, needs);
        const dollars = wallet === 'USD';
        const credit = dollars
          ? centsCell(row.get('credit'))
          : satCell(row.get('credit'), 'Amount not recognised', 0);
        const debit = dollars
          ? centsCell(row.get('debit'))
          : satCell(row.get('debit'), 'Amount not recognised', 0);
        if (credit > 0 === debit > 0)
          throw new LightningRowProblem(credit > 0 ? 'Amount not recognised' : 'No amount');
        const incoming = credit > 0;
        if ((incoming && DEBIT_ONLY.has(kind)) || (!incoming && CREDIT_ONLY.has(kind)))
          throw new LightningRowProblem('The direction does not match the transaction type');
        // The one column holds a payment hash or a transaction ID, by type.
        const value = row.get('paymentHash') || row.get('txHash');
        const paymentHash = LIGHTNING.has(kind)
          ? hashCell(value, 'Payment hash not recognised')
          : undefined;
        const txid = ON_CHAIN.has(kind)
          ? hashCell(value, 'Transaction ID not recognised')
          : undefined;
        const entryKind: LightningEntryKind =
          kind === 'onchain_receipt'
            ? 'deposit'
            : kind === 'onchain_payment'
              ? 'withdrawal'
              : incoming
                ? 'receipt'
                : 'payment';
        const between = BETWEEN_WALLETS.has(kind)
          ? 'Between the bitcoin and dollar wallets of this account'
          : undefined;

        if (dollars) {
          const cents = incoming ? credit : debit;
          out.add(row.line, {
            id: 'blink:' + id,
            time,
            msat: 0,
            feeMsat: 0,
            kind: entryKind,
            paymentHash,
            txid,
            note: noteOf(
              `Dollar wallet: ${incoming ? '' : '-'}${(cents / 100).toFixed(2)} USD`,
              between,
              row.get('lnMemo'),
            ),
          });
          return;
        }

        if (kind === 'fee_reimbursement') {
          const refund = paymentHash ? refunds.get(paymentHash) : undefined;
          if (refund?.used && refund.line === row.line)
            throw new LightningRowProblem('Fee refund: counted in the fee of its payment', true);
          // No payment of this file to lower: the refund is a receipt of its own, without the
          // hash, which belongs to the payment.
          out.add(row.line, {
            id: 'blink:' + id,
            time,
            msat: credit * 1000,
            feeMsat: 0,
            kind: 'receipt',
            note: noteOf('Fee refund', row.get('lnMemo')),
          });
          return;
        }

        const fee = satCell(row.get('fee'), 'Fee not recognised', 0);
        if (!incoming && fee > debit)
          throw new LightningRowProblem('The fees exceed the amount that left the wallet');
        const refund = !incoming && paymentHash ? refunds.get(paymentHash) : undefined;
        if (refund && !refund.used && refund.sats <= fee) {
          const before = out.result().entries.length;
          // The refunded part of the reserve never left the account.
          out.add(row.line, {
            id: 'blink:' + id,
            time,
            msat: -(debit - fee) * 1000,
            feeMsat: (fee - refund.sats) * 1000,
            kind: entryKind,
            paymentHash,
            txid,
            note: noteOf(row.get('lnMemo'), between),
          });
          refund.used = out.result().entries.length > before;
          return;
        }
        out.add(row.line, {
          id: 'blink:' + id,
          time,
          // A payment in states what arrived; with a fee, the principal is that plus the fee.
          msat: incoming ? (credit + fee) * 1000 : -(debit - fee) * 1000,
          feeMsat: fee * 1000,
          kind: entryKind,
          paymentHash,
          txid,
          note: noteOf(row.get('lnMemo'), between),
        });
      });

    // Payments first, so each refund knows whether a payment took it.
    for (const row of table.rows) if (type(row) !== 'fee_reimbursement') read(row);
    for (const row of table.rows) if (type(row) === 'fee_reimbursement') read(row);
    const result = out.result();
    return needs.timeZone ? { ...result, needsTimeZone: true } : result;
  },
};
