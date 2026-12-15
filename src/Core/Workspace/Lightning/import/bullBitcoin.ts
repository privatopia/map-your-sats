// Bull Bitcoin wallet CSV export. Layout read from the wallet's source code, not from a real
// file: SatoshiPortal/bullbitcoin-mobile
// `features/transactions/lib/src/data/csv_transaction_export_formatter.dart`; see VENDOR.md.
//
// Columns: date, type, direction, amount_sats, amount_btc, fee_sats, status, txid, network,
// address, swap_id, preimage, total_swap_fees_sats, send_network, receive_network, send_txid,
// receive_txid.
//
// The wallet holds bitcoin on chain and on Liquid; it sends and receives Lightning payments
// through Boltz swaps. Only those swaps (`lightning_send`, `lightning_receive`) belong in a
// Lightning ledger; on-chain, Liquid, chain-swap and payjoin rows are the wallet's own
// transactions and are skipped. Each completed swap becomes two entries that cancel out:
// - lightning_send: the wallet's lockup (`amount_sats`, transaction `txid`) goes into the account
//   as a swap-in (`bull:<swap>:lockup`); the Lightning payment (`bull:<swap>:payment`) leaves it,
//   `total_swap_fees_sats` as its fee.
// - lightning_receive: the receipt is `bull:<swap>:payment`, the claim `bull:<swap>:swap`. Both
//   legs of a swap share one time; the entry IDs put the leg that funds the other first.
// - lightning_receive: the Lightning payment arrives (what reached the wallet plus the swap
//   fees); the claim (`amount_sats`, transaction `txid`) leaves the account as a swap-out.
// The payment hash exists only for sends: SHA-256 of `preimage`. The preimage is not kept.
// Receipts have no hash. `address` and the swap ID's other columns are never read.

import type { LightningEntry } from '../lightningRecords';
import { hasHeaders } from '../../Trades/import/csv';
import {
  hex32,
  isoTime,
  LightningImportCollector,
  LightningRowProblem,
  type LightningImporter,
} from './importer';
import { hashCell, hashOfPreimage, readWalletTable, satCell } from './walletCsv';

const REQUIRED = [
  'date',
  'type',
  'direction',
  'amount_sats',
  'status',
  'txid',
  'swap_id',
  'preimage',
  'total_swap_fees_sats',
];

const WALLET_ROWS = new Set(['onchain', 'liquid', 'chain_swap', 'payjoin_send', 'payjoin_receive']);

export const bullBitcoinImporter: LightningImporter = {
  id: 'bull-bitcoin-csv',
  label: 'Bull Bitcoin wallet (CSV export)',
  hint: 'Only the Lightning payments, made through swaps, are imported. Add the wallet itself as a Bitcoin and a Liquid wallet for its other transactions. Received Lightning payments have no payment hash in this export.',
  detect: (text) => hasHeaders(text, REQUIRED),
  parse(text) {
    const out = new LightningImportCollector('bull-bitcoin-csv');
    const table = readWalletTable(text, REQUIRED, out, 'Not a Bull Bitcoin wallet CSV export');
    if (!table) return out.result();
    for (const row of table.rows)
      out.row(row.line, () => {
        const type = row.get('type').toLowerCase();
        if (WALLET_ROWS.has(type))
          throw new LightningRowProblem(
            "The wallet's own on-chain or Liquid transaction: add the wallet, not to the Lightning ledger",
            true,
          );
        if (type !== 'lightning_send' && type !== 'lightning_receive')
          throw new LightningRowProblem('Bull Bitcoin transaction type not supported');
        const send = type === 'lightning_send';
        const status = row.get('status').toLowerCase();
        if (status !== 'completed')
          throw new LightningRowProblem(
            status === 'pending' ? 'Not settled yet' : 'Payment did not succeed',
            true,
          );
        if (row.get('direction').toLowerCase() !== (send ? 'outgoing' : 'incoming'))
          throw new LightningRowProblem('The direction does not match the transaction type');
        const swap = row.get('swap_id');
        if (!swap) throw new LightningRowProblem('No payment ID');
        const time = isoTime(row.get('date'));
        if (!time) throw new LightningRowProblem('Date not recognised or without time zone');
        const amount = satCell(row.get('amount_sats'), 'Amount not recognised');
        if (amount === 0) throw new LightningRowProblem('No amount');
        const fees = satCell(row.get('total_swap_fees_sats'), 'Fee not recognised', 0);
        const txid = hashCell(row.get('txid'), 'Transaction ID not recognised');
        let paymentHash: string | undefined;
        if (send && row.get('preimage')) {
          const preimage = row.get('preimage');
          if (!hex32(preimage)) throw new LightningRowProblem('Preimage not recognised');
          paymentHash = hashOfPreimage(preimage);
        }
        if (send && fees >= amount)
          throw new LightningRowProblem('The fees exceed the amount that left the wallet');
        const entries: Omit<LightningEntry, 'source'>[] = send
          ? [
              {
                // Both legs share the time, and ledgers order equal times by entry ID: the
                // lockup sorts before the payment it funds, so the balance never dips below 0.
                id: `bull:${swap}:lockup`,
                time,
                msat: amount * 1000,
                feeMsat: 0,
                kind: 'swap-in',
                txid,
              },
              {
                id: `bull:${swap}:payment`,
                time,
                msat: -(amount - fees) * 1000,
                feeMsat: fees * 1000,
                kind: 'payment',
                paymentHash,
              },
            ]
          : [
              {
                id: `bull:${swap}:payment`,
                time,
                msat: (amount + fees) * 1000,
                feeMsat: fees * 1000,
                kind: 'receipt',
              },
              {
                id: `bull:${swap}:swap`,
                time,
                msat: -amount * 1000,
                feeMsat: 0,
                kind: 'swap-out',
                txid,
              },
            ];
        for (const entry of entries) out.add(row.line, entry);
      });
    return out.result();
  },
};
