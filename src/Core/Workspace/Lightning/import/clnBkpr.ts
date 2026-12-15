// Core Lightning bookkeeper income statement: `lightning-cli bkpr-dumpincomecsv harmony` or
// `... koinly`. Layouts and meanings come from Core Lightning's own documentation and its
// writer (`doc/schemas/bkpr-dumpincomecsv.json`, `plugins/bkpr/incomestmt.c`); see VENDOR.md.
// The `cointracker` and `quickbooks` layouts carry no payment hashes or transaction IDs and are
// not read.
//
// A Lightning ledger holds the node's channel balances only. The node's on-chain wallet is a
// Bitcoin wallet of its own, so its rows (account `wallet`, harmony type `transfer:...`) are
// skipped. The income statement has no channel-open or channel-close rows: moves between the
// wallet and the channels are not in it. Rows map to entries as follows:
// - invoice: a receipt (credit) or a payment (debit). A payment's routing fee is on the same
//   row (koinly) or a separate `invoice_fee` row with the same payment hash (harmony); parts of
//   a multi-part payment are merged by payment hash and direction.
// - routed: routing fees earned, a receipt. rebalance_fee: a fee.
// - withdrawal from a channel account: channel funds paid out on chain to an outside address,
//   booked as a channel close with the transaction ID. A deposit is always the wallet's.
// - onchain_fee of a channel account and anchor: fees, by transaction. htlc_fulfill, pushed,
//   penalty, penalty_adj, journal_entry: receipt or payment by sign. lease_fee: a fee when paid,
//   a receipt when earned.
// The koinly layout has no account column, so its deposit, withdrawal and onchain_fee rows cannot
// be told apart from the wallet's and are reported. Anything else is reported too. The account
// column is read only to recognise the wallet; channel IDs are not kept.

import type { Network } from '../../../Bitcoin/network';
import type { LightningEntryKind } from '../lightningRecords';
import {
  headerCandidates,
  readCsvTable,
  type CsvRow,
  type CsvTable,
} from '../../Trades/import/csv';
import {
  hex32,
  isoTime,
  LIGHTNING_CSV_LIMITS,
  LightningImportCollector,
  LightningRowProblem,
  MAX_LIGHTNING_IMPORT_BYTES,
  noteOf,
  outpointTxid,
  parseBtcMsat,
  TOO_MANY_ROWS,
  type LightningImporter,
  type LightningImportOptions,
} from './importer';

const HARMONY = [
  'timestamp',
  'venue',
  'type',
  'amount',
  'asset',
  'transaction id',
  'order id',
  'account',
  'network id',
  'note',
];
const KOINLY = [
  'date',
  'sent amount',
  'sent currency',
  'received amount',
  'received currency',
  'fee amount',
  'fee currency',
  'label',
  'description',
  'txhash',
];

/** Tags whose 64-character reference is a payment hash: channel events carry no transaction. */
const PAYMENT_TAGS = new Set([
  'invoice',
  'invoice_fee',
  'routed',
  'rebalance_fee',
  'pushed',
  'lease_fee',
  'journal_entry',
  'penalty_adj',
  'penalty',
]);
/** On-chain tags whose 64-character reference is a transaction ID. */
const CHAIN_TAGS = new Set(['deposit', 'withdrawal', 'onchain_fee', 'anchor']);
/** Tags whose amount is a fee: booked as `fee` with the amount in `feeMsat`. */
const FEE_TAGS = new Set(['rebalance_fee', 'onchain_fee', 'anchor', 'invoice_fee']);
const SIGNED_TAGS = new Set(['htlc_fulfill', 'pushed', 'penalty', 'penalty_adj', 'journal_entry']);
const KNOWN_TAGS = new Set([
  ...PAYMENT_TAGS,
  ...CHAIN_TAGS,
  ...FEE_TAGS,
  ...SIGNED_TAGS,
  'lease_fee',
]);

/** The bookkeeper's account for the node's on-chain wallet. */
const WALLET_ACCOUNT = 'wallet';
const WALLET_ROW =
  "The node's on-chain wallet: add it as a Bitcoin wallet, not to the Lightning ledger";
/** Tags whose koinly rows may belong to the wallet or to a channel. */
const WALLET_OR_CHANNEL_TAGS = new Set(['deposit', 'withdrawal', 'onchain_fee']);

/** The asset column: the network's Lightning invoice prefix, `btc` on mainnet. */
const ASSETS: Record<string, Network> = { btc: 'mainnet', tb: 'testnet4' };

/** One row of either layout. `msat` is signed: credit positive, debit negative. */
interface IncomeRow {
  row: number;
  time: string;
  tag: string;
  msat: number;
  /** Routing fee of a paid invoice (koinly puts it on the invoice row). */
  feeMsat: number;
  paymentHash?: string;
  txid?: string;
  /** The row's reference as written, used only to name entries that have no hash. */
  reference: string;
  note?: string;
}

/** A description written by the bookkeeper: quoted, inner quotes turned into `'`, JSON-escaped. */
function description(raw: string): string | undefined {
  if (!raw) return undefined;
  try {
    const value: unknown = JSON.parse(`"${raw}"`);
    return noteOf(typeof value === 'string' ? value : raw);
  } catch {
    return noteOf(raw);
  }
}

function checkAsset(asset: string, options: LightningImportOptions) {
  const network = Object.hasOwn(ASSETS, asset.toLowerCase())
    ? ASSETS[asset.toLowerCase()]
    : undefined;
  if (!network) throw new LightningRowProblem('Not bitcoin on mainnet or testnet');
  if (options.network && options.network !== network)
    throw new LightningRowProblem('The file is from another network than this workspace');
}

function amount(text: string): number {
  const msat = parseBtcMsat(text);
  if (msat === undefined) throw new LightningRowProblem('Amount not recognised');
  return msat;
}

function tagOf(raw: string): string {
  const tag = raw.trim().toLowerCase();
  if (!KNOWN_TAGS.has(tag)) throw new LightningRowProblem('Bookkeeper event not supported');
  return tag;
}

/** Harmony: `Type` is `income:<tag>`, `expense:<tag>`, `transfer:<tag>`, `loss:penalty` or
 * `fee:network`; `Amount` is signed; `Order ID` is the payment hash; `Network ID` the outpoint. */
function harmonyRow(row: CsvRow, options: LightningImportOptions): IncomeRow {
  const time = isoTime(row.get('timestamp'));
  if (!time) throw new LightningRowProblem('Date not recognised');
  checkAsset(row.get('asset'), options);
  const type = row.get('type').toLowerCase();
  const tag = tagOf(type === 'fee:network' ? 'onchain_fee' : type.slice(type.indexOf(':') + 1));
  if (type.startsWith('transfer:') || row.get('account').toLowerCase() === WALLET_ACCOUNT)
    throw new LightningRowProblem(WALLET_ROW, true);
  const reference = row.get('transaction id');
  const paymentHash = hex32(row.get('order id'));
  if (row.get('order id') && !paymentHash)
    throw new LightningRowProblem('Payment hash not recognised');
  const direct = hex32(reference);
  const txid =
    (direct && direct !== paymentHash ? direct : undefined) ?? outpointTxid(row.get('network id'));
  const msat = amount(row.get('amount'));
  // An invoice's routing fee is a row of its own here; it joins the payment as its fee.
  if (tag === 'invoice_fee' && msat >= 0) throw new LightningRowProblem('A fee must be paid');
  return {
    row: row.line,
    time,
    tag,
    msat: tag === 'invoice_fee' ? 0 : msat,
    feeMsat: tag === 'invoice_fee' ? -msat : 0,
    paymentHash,
    txid,
    reference: reference || row.get('network id'),
    note: description(row.get('note')),
  };
}

/** Koinly: `Date` to the minute in UTC; sent and received amounts; `TxHash` is a transaction ID,
 * a payment hash or an outpoint, told apart by the label. */
function koinlyRow(row: CsvRow, options: LightningImportOptions): IncomeRow {
  const date = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC$/.exec(row.get('date'));
  const time = date ? isoTime(`${date[1]}T${date[2]}Z`) : undefined;
  if (!time) throw new LightningRowProblem('Date not recognised');
  const sent = row.get('sent amount');
  const received = row.get('received amount');
  if (!sent === !received) throw new LightningRowProblem('Amount not recognised');
  checkAsset(row.get(sent ? 'sent currency' : 'received currency'), options);
  const fee = row.get('fee amount');
  if (fee) checkAsset(row.get('fee currency'), options);
  const tag = tagOf(row.get('label'));
  if (WALLET_OR_CHANNEL_TAGS.has(tag))
    throw new LightningRowProblem(
      "This layout does not say whether the row is the node's wallet or a channel; export the harmony layout",
    );
  const reference = row.get('txhash');
  const hash = hex32(reference);
  return {
    row: row.line,
    time,
    tag,
    msat: sent ? -amount(sent) : amount(received),
    feeMsat: fee ? amount(fee) : 0,
    // htlc_fulfill writes its spending transaction if any, else its payment hash: not told apart.
    paymentHash: hash && PAYMENT_TAGS.has(tag) ? hash : undefined,
    txid: (hash && CHAIN_TAGS.has(tag) ? hash : undefined) ?? outpointTxid(reference),
    reference,
    note: description(row.get('description')),
  };
}

/** Merged rows of one entry. `tag` is `invoice_fee` only while no invoice row has joined. */
type Group = IncomeRow;

/** Rows that form one entry share a key: an invoice's parts and its fee by hash and direction,
 * routing and rebalance fees by hash, on-chain fees by transaction; other rows stand alone. */
function groupKey(event: IncomeRow, seen: Map<string, number>): string {
  const { tag, paymentHash, txid } = event;
  if ((tag === 'invoice' || tag === 'invoice_fee') && paymentHash)
    return `invoice-${tag === 'invoice_fee' || event.msat < 0 ? 'out' : 'in'}:${paymentHash}`;
  if ((tag === 'routed' || tag === 'rebalance_fee') && paymentHash) return `${tag}:${paymentHash}`;
  if (tag === 'onchain_fee' && txid) return `onchain_fee:${txid}`;
  const base = `${tag}:${event.reference || event.time}:${event.msat}`;
  const count = (seen.get(base) ?? 0) + 1;
  seen.set(base, count);
  return count > 1 ? `${base}:${count}` : base;
}

function kindOf(group: Group): { kind: LightningEntryKind; msat: number; feeMsat: number } {
  const { tag, msat, feeMsat } = group;
  if (tag === 'invoice_fee') return { kind: 'fee', msat: 0, feeMsat };
  if (tag === 'invoice') {
    if (msat > 0 && !feeMsat) return { kind: 'receipt', msat, feeMsat: 0 };
    if (msat < 0) return { kind: 'payment', msat, feeMsat };
    throw new LightningRowProblem('Amount not recognised');
  }
  if (FEE_TAGS.has(tag) || (tag === 'lease_fee' && msat < 0)) {
    // Fees are debits; a merged on-chain fee may include corrections, but must stay a debit.
    if (msat >= 0) throw new LightningRowProblem('A fee must be paid, not received');
    return { kind: 'fee', msat: 0, feeMsat: -msat };
  }
  if (!msat) throw new LightningRowProblem('No amount');
  if (tag === 'routed' || tag === 'lease_fee') {
    if (msat < 0) throw new LightningRowProblem('Routing income must be received');
    return { kind: 'receipt', msat, feeMsat: 0 };
  }
  // Wallet deposits were skipped already; the income statement books no other kind.
  if (tag === 'deposit') throw new LightningRowProblem('Bookkeeper event not supported');
  if (tag === 'withdrawal') {
    if (msat > 0) throw new LightningRowProblem('A withdrawal must be sent');
    return { kind: 'channel-close', msat, feeMsat: 0 };
  }
  return { kind: msat > 0 ? 'receipt' : 'payment', msat, feeMsat: 0 };
}

export const clnBkprImporter: LightningImporter = {
  id: 'cln-bkpr',
  label: 'Core Lightning (bookkeeper income CSV)',
  hint: 'The Core Lightning income CSV has no channel opens or closes, so this history leaves out what funded the channels and what closing them returned.',
  detect(text) {
    const records = headerCandidates(text);
    const harmony =
      records.some((cells) => cells[0] === 'provenance' && cells[1] === 'cln-bookkeeper') &&
      records.some((cells) => HARMONY.every((name) => cells.includes(name)));
    const koinly = records.some(
      (cells) => cells.length === KOINLY.length && KOINLY.every((name, i) => cells[i] === name),
    );
    return harmony || koinly;
  },
  parse(text, options = {}) {
    const out = new LightningImportCollector('cln-bkpr');
    if (text.length > MAX_LIGHTNING_IMPORT_BYTES) {
      out.problem(0, 'The file is too large');
      return out.result();
    }
    let harmony: CsvTable | undefined;
    let table: CsvTable | undefined;
    try {
      harmony = readCsvTable(text, HARMONY, ',', LIGHTNING_CSV_LIMITS);
      table = harmony ?? readCsvTable(text, KOINLY, ',', LIGHTNING_CSV_LIMITS);
    } catch {
      out.problem(0, TOO_MANY_ROWS);
      return out.result();
    }
    if (!table) {
      out.problem(0, 'Not a Core Lightning income CSV in the harmony or koinly layout');
      return out.result();
    }
    const groups = new Map<string, Group>();
    const seen = new Map<string, number>();
    for (const row of table.rows)
      out.row(row.line, () => {
        const event = harmony ? harmonyRow(row, options) : koinlyRow(row, options);
        const key = groupKey(event, seen);
        const group = groups.get(key);
        if (!group) {
          groups.set(key, { ...event });
          return;
        }
        const msat = group.msat + event.msat;
        const feeMsat = group.feeMsat + event.feeMsat;
        if (!Number.isSafeInteger(msat) || !Number.isSafeInteger(feeMsat))
          throw new LightningRowProblem('Amount not recognised');
        group.msat = msat;
        group.feeMsat = feeMsat;
        if (event.time < group.time) group.time = event.time;
        group.note ??= event.note;
        group.txid ??= event.txid;
        if (event.tag !== 'invoice_fee') group.tag = event.tag;
      });
    for (const [key, group] of groups)
      out.row(group.row, () => {
        const { kind, msat, feeMsat } = kindOf(group);
        out.add(group.row, {
          id: 'cln:' + key,
          time: group.time,
          msat,
          feeMsat,
          kind,
          paymentHash: group.paymentHash,
          txid: group.txid,
          // The bookkeeper's tag says more than the kind for anything but an invoice.
          note: group.note ?? (group.tag === 'invoice' ? undefined : group.tag),
        });
      });
    return out.result();
  },
};
