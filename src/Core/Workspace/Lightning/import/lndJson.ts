// LND `lncli` JSON output: `listpayments`, `listinvoices`, `listchannels` and `closedchannels`,
// one command per file. Field names and meanings come from LND's own API definition
// (`lnrpc/lightning.proto`: Payment, Invoice, Channel, ChannelCloseSummary); see VENDOR.md.
// `lncli` writes proto field names, 64-bit integers as strings, enums by name and bytes as hex;
// LND's REST interface writes bytes as base64, which is read as well.
//
// Kept: payment hash, amounts, fees, settle times, the invoice memo, funding and closing
// transaction IDs. Never read: preimages, payment requests, routes and HTLC hops, route hints,
// peer public keys and aliases, close addresses.
//
// Channel lists carry no dates. An entry takes the block time of its funding or closing
// transaction from `options.transactionTime`; without it the channel is reported, not dated.
// A closed channel's entry is the balance paid back on chain (settled plus time-locked, or the
// time-locked balance alone after a local force close); the closing fee and anchor amounts are
// not in the output, so they are not booked.
//
// `listinvoices` returns only the last 100 invoices unless `--max_invoices` is raised, and
// `listpayments --max_payments` cuts the list the same way. A file whose first index is above 1,
// or that holds exactly one default page of invoices, is reported as possibly incomplete.

import type { LightningEntryKind } from '../lightningRecords';
import {
  hashBytes,
  hex32,
  isoTime,
  LightningImportCollector,
  LightningRowProblem,
  MAX_LIGHTNING_IMPORT_BYTES,
  noteOf,
  parseInteger,
  satToMsat,
  unixNanosTime,
  unixSecondsTime,
  type LightningImporter,
  type LightningImportOptions,
} from './importer';

type Item = Record<string, unknown>;

const isItem = (value: unknown): value is Item =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** A millisatoshi amount from `<name>_msat`, else `<name>_sat` times 1000. Absent is undefined;
 * present but not a whole number is a problem. */
function msatField(item: Item, msatName: string, satName: string): number | undefined {
  if (item[msatName] !== undefined && item[msatName] !== null && item[msatName] !== '') {
    const msat = parseInteger(item[msatName]);
    if (msat === undefined) throw new LightningRowProblem('Amount not recognised');
    return msat;
  }
  if (item[satName] !== undefined && item[satName] !== null && item[satName] !== '') {
    const sat = parseInteger(item[satName]);
    const msat = sat === undefined ? undefined : satToMsat(sat);
    if (msat === undefined) throw new LightningRowProblem('Amount not recognised');
    return msat;
  }
  return undefined;
}

/** A whole-satoshi field as millisatoshis; absent is zero. */
function satField(item: Item, name: string): number {
  if (item[name] === undefined || item[name] === null || item[name] === '') return 0;
  const sat = parseInteger(item[name]);
  const msat = sat === undefined ? undefined : satToMsat(sat);
  if (msat === undefined || msat < 0) throw new LightningRowProblem('Amount not recognised');
  return msat;
}

/** `txid:vout` of a channel point; the transaction ID lowercase. */
function channelPoint(item: Item): { point: string; txid: string } {
  const match = /^([0-9a-f]{64}):(\d{1,10})$/i.exec(text(item.channel_point));
  if (!match) throw new LightningRowProblem('Channel point not recognised');
  const txid = match[1].toLowerCase();
  return { point: `${txid}:${match[2]}`, txid };
}

function transactionTime(options: LightningImportOptions, txid: string): string {
  const time = isoTime(options.transactionTime?.(txid) ?? '');
  if (!time) throw new LightningRowProblem('Load the channel transaction first to date this entry');
  return time;
}

interface Entry {
  id: string;
  time: string;
  msat: number;
  feeMsat: number;
  kind: LightningEntryKind;
  paymentHash?: string;
  txid?: string;
  note?: string;
}

function readPayment(item: Item): Entry[] {
  const status = text(item.status).toUpperCase();
  if (status !== 'SUCCEEDED') throw new LightningRowProblem('Payment did not succeed', true);
  const paymentHash = hex32(item.payment_hash) ?? hashBytes(item.payment_hash);
  if (!paymentHash) throw new LightningRowProblem('Payment hash not recognised');
  const value = msatField(item, 'value_msat', 'value_sat');
  if (value === undefined || value <= 0) throw new LightningRowProblem('No amount');
  const fee = msatField(item, 'fee_msat', 'fee_sat') ?? 0;
  if (fee < 0) throw new LightningRowProblem('Fee not recognised');
  // Settled when the last successful attempt resolved; otherwise when the payment was made.
  const resolved = (Array.isArray(item.htlcs) ? item.htlcs : [])
    .filter((htlc): htlc is Item => isItem(htlc) && text(htlc.status).toUpperCase() === 'SUCCEEDED')
    .map((htlc) => unixNanosTime(htlc.resolve_time_ns))
    .filter((time): time is string => !!time)
    .sort();
  const time =
    resolved.at(-1) ?? unixNanosTime(item.creation_time_ns) ?? unixSecondsTime(item.creation_date);
  if (!time) throw new LightningRowProblem('Date not recognised');
  return [
    {
      id: 'lnd:payment:' + paymentHash,
      time,
      msat: -value,
      feeMsat: fee,
      kind: 'payment',
      paymentHash,
    },
  ];
}

function readInvoice(item: Item): Entry[] {
  const state = text(item.state).toUpperCase();
  if (state ? state !== 'SETTLED' : item.settled !== true)
    throw new LightningRowProblem('Invoice not paid', true);
  const paymentHash = hashBytes(item.r_hash);
  if (!paymentHash) throw new LightningRowProblem('Payment hash not recognised');
  const paid = msatField(item, 'amt_paid_msat', 'amt_paid_sat');
  if (paid === undefined || paid <= 0) throw new LightningRowProblem('No amount');
  const time = unixSecondsTime(item.settle_date);
  if (!time) throw new LightningRowProblem('Date not recognised');
  return [
    {
      id: 'lnd:invoice:' + paymentHash,
      time,
      msat: paid,
      feeMsat: 0,
      kind: 'receipt',
      paymentHash,
      note: noteOf(text(item.memo)),
    },
  ];
}

/** Funding of a channel: the capacity when this node opened it, and any amount pushed to the
 * other side at opening, which `listchannels` reports. */
function readOpenChannel(item: Item, options: LightningImportOptions): Entry[] {
  const { point, txid } = channelPoint(item);
  const capacity = satField(item, 'capacity');
  const pushed = satField(item, 'push_amount_sat');
  if (typeof item.initiator !== 'boolean')
    throw new LightningRowProblem('Who opened this channel is not stated');
  if (!item.initiator && !pushed)
    throw new LightningRowProblem('Opened by the other side without funds of this node', true);
  const time = transactionTime(options, txid);
  const entries: Entry[] = [];
  if (item.initiator) {
    if (capacity <= 0) throw new LightningRowProblem('No amount');
    entries.push({
      id: 'lnd:channel-open:' + point,
      time,
      msat: capacity,
      feeMsat: 0,
      kind: 'channel-open',
      txid,
    });
  }
  if (pushed)
    entries.push({
      id: 'lnd:push:' + point,
      time,
      msat: item.initiator ? -pushed : pushed,
      feeMsat: 0,
      kind: item.initiator ? 'payment' : 'receipt',
      txid,
    });
  return entries;
}

const NEVER_OPENED = new Set(['FUNDING_CANCELED', 'ABANDONED']);

/** A closed channel: its funding when this node opened it, and the balance paid back on chain. */
function readClosedChannel(item: Item, options: LightningImportOptions): Entry[] {
  const closeType = text(item.close_type).toUpperCase();
  if (NEVER_OPENED.has(closeType))
    throw new LightningRowProblem('The channel was never opened or was abandoned', true);
  const { point, txid: fundingTxid } = channelPoint(item);
  const closingTxid = hex32(item.closing_tx_hash);
  if (!closingTxid) throw new LightningRowProblem('Closing transaction not recognised');
  const initiator = text(item.open_initiator).toUpperCase();
  if (initiator !== 'INITIATOR_LOCAL' && initiator !== 'INITIATOR_REMOTE')
    throw new LightningRowProblem('Who opened this channel is not stated');
  const capacity = satField(item, 'capacity');
  // On a local force close LND writes the local balance into both fields and adds outgoing
  // HTLCs to the time-locked one, so that field alone is the amount returned. Other close types
  // leave the time-locked balance at zero.
  const timeLocked = satField(item, 'time_locked_balance');
  const returned =
    closeType === 'LOCAL_FORCE_CLOSE' ? timeLocked : satField(item, 'settled_balance') + timeLocked;
  if (!Number.isSafeInteger(returned)) throw new LightningRowProblem('Amount not recognised');
  if (initiator === 'INITIATOR_REMOTE' && !returned)
    throw new LightningRowProblem('No funds of this node were in the channel', true);
  const entries: Entry[] = [];
  if (initiator === 'INITIATOR_LOCAL') {
    if (capacity <= 0) throw new LightningRowProblem('No amount');
    entries.push({
      id: 'lnd:channel-open:' + point,
      time: transactionTime(options, fundingTxid),
      msat: capacity,
      feeMsat: 0,
      kind: 'channel-open',
      txid: fundingTxid,
    });
  }
  if (returned)
    entries.push({
      id: 'lnd:channel-close:' + point,
      time: transactionTime(options, closingTxid),
      msat: -returned,
      feeMsat: 0,
      kind: 'channel-close',
      txid: closingTxid,
    });
  return entries;
}

type Layout = 'payments' | 'invoices' | 'channels';

/** Invoices `lncli listinvoices` returns when no limit is given. */
const DEFAULT_INVOICE_PAGE = 100;

/** Why a payments or invoices file may hold only part of the node's list, if it may. Indexes
 * start at 1, so a list starting later leaves earlier items out. */
function incompleteList(layout: Layout, data: Item, count: number): string | undefined {
  if (layout === 'channels') return undefined;
  const first = parseInteger(data.first_index_offset);
  const cut =
    (first !== undefined && first > 1) || (layout === 'invoices' && count === DEFAULT_INVOICE_PAGE);
  if (!cut) return undefined;
  return layout === 'invoices'
    ? 'Earlier invoices may be missing: export again with lncli listinvoices --max_invoices set above the number of invoices'
    : 'Earlier payments may be missing: export again with lncli listpayments without --max_payments or with a value above the number of payments';
}

/** The list a file holds, from its top-level key. */
function layoutOf(data: unknown): Layout | undefined {
  if (!isItem(data)) return undefined;
  if (Array.isArray(data.payments)) return 'payments';
  if (Array.isArray(data.invoices)) return 'invoices';
  if (Array.isArray(data.channels)) return 'channels';
  return undefined;
}

export const lndJsonImporter: LightningImporter = {
  id: 'lnd-json',
  label: 'LND (lncli JSON)',
  detect: (input) =>
    /^\s*\{/.test(input) &&
    /"(?:payments|invoices|channels)"\s*:\s*\[/.test(input.slice(0, 65_536)),
  parse(input, options = {}) {
    const out = new LightningImportCollector('lnd-json');
    if (input.length > MAX_LIGHTNING_IMPORT_BYTES) {
      out.problem(0, 'The file is too large');
      return out.result();
    }
    let data: unknown;
    try {
      data = JSON.parse(input);
    } catch {
      out.problem(0, 'The file is not valid JSON');
      return out.result();
    }
    const layout = layoutOf(data);
    if (!layout) {
      out.problem(
        0,
        'Not the output of lncli listpayments, listinvoices, listchannels or closedchannels',
      );
      return out.result();
    }
    const items = (data as Record<Layout, unknown[]>)[layout];
    const incomplete = incompleteList(layout, data as Item, items.length);
    if (incomplete) out.problem(0, incomplete);
    items.forEach((item, index) => {
      const row = index + 1;
      out.row(row, () => {
        if (!isItem(item)) throw new LightningRowProblem('Row not recognised');
        // Every entry of an item is read before any is added, so an item counts whole or not.
        const entries =
          layout === 'payments'
            ? readPayment(item)
            : layout === 'invoices'
              ? readInvoice(item)
              : // closedchannels items name their closing transaction; listchannels items never do.
                'closing_tx_hash' in item || 'close_type' in item
                ? readClosedChannel(item, options)
                : readOpenChannel(item, options);
        for (const entry of entries) out.add(row, entry);
      });
    });
    return out.result();
  },
};
