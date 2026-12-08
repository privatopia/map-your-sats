import { addressToScriptHash, type Network } from '../../Bitcoin';
import { canonicalAddress } from '../entityReferences';
import { isUnknownWalletId } from '../Annotations/ownWallets';
import { knownWalletScripts } from '../Provenance/possibleOwnWallets';
import type { Workspace } from '../workspace';
import { compatibleVenueTransfers, venueTransferAmounts, type Trade } from './tradeRecords';

const windowMs = 72 * 60 * 60 * 1000;
type TransferWorkspace = Pick<Workspace, 'network' | 'annotations' | 'trades' | 'wallets'>;
type Destination = { walletId?: string; owner: 'confirmed' | 'rejected' | 'unknown' };

function statementScript(entry: Trade, network: Network) {
  if (!entry.address) return;
  try {
    return addressToScriptHash(entry.address, network);
  } catch {
    return false;
  }
}

/** Recompute statement matches on every ledger rebuild, including after an import, edit or undo.
 * References assigned by an exchange are not Bitcoin transaction IDs. */
export function automaticVenueTransfers(
  entries: readonly Trade[],
  network: Network,
  excluded: ReadonlySet<string> = new Set(),
) {
  const groups = new Map<string, Trade[]>();
  const endpoints = new Map<string, string>();
  for (const entry of entries) {
    // A withdrawal the user marked as sent to someone else is never an own transfer, nor a
    // rival candidate that makes another pair ambiguous.
    if (
      !entry.source ||
      !entry.accountId ||
      !entry.sats ||
      (entry.kind !== 'withdrawal' && entry.kind !== 'deposit') ||
      entry.sentToSomeoneElse === true
    )
      continue;
    const keys: string[] = [];
    const script = statementScript(entry, network);
    if (script === false) continue;
    if (script) {
      endpoints.set(entry.id, script);
      keys.push('address:' + script);
    }
    if (entry.reportedTxid) keys.push('tx:' + entry.reportedTxid);
    for (const key of keys) {
      for (const sats of venueTransferAmounts(entry)) {
        const bucket = key + ':' + sats;
        const group = groups.get(bucket);
        if (group) group.push(entry);
        else groups.set(bucket, [entry]);
      }
    }
  }

  // More than one possible counterpart on either side requires an explicit choice.
  const peers = new Map<string, string | null>();
  const remember = (id: string, peer: string) => {
    if (!peers.has(id)) peers.set(id, peer);
    else if (peers.get(id) !== peer) peers.set(id, null);
  };
  const matchWindow = (bookings: DatedBooking[]) => {
    if (bookings.length < 2) return;
    const [first, second] = bookings;
    // Date-only bookings can match on the same day if no other booking could intervene.
    if (
      bookings.some((b) => b.trade.occurredAt!.length === 10) &&
      !(bookings.length === 2 && first.trade.occurredAt === second.trade.occurredAt)
    ) {
      for (const b of bookings) peers.set(b.trade.id, null);
      return;
    }
    const outgoing = bookings.filter((b) => b.trade.kind === 'withdrawal');
    const deposits = bookings.filter((b) => b.trade.kind === 'deposit');
    for (const { trade, time } of bookings) {
      const out = trade.kind === 'withdrawal';
      const others = out ? deposits : outgoing;
      const from = out ? time : time - windowMs;
      const until = out ? time + windowMs : time;
      for (
        let i = firstBookingSince(others, from);
        i < others.length && others[i].time <= until;
        i++
      ) {
        if (peers.get(trade.id) === null) break;
        const other = others[i].trade;
        if (
          compatibleVenueTransfers(trade, other) &&
          !(trade.address && other.address && endpoints.get(trade.id) !== endpoints.get(other.id))
        )
          remember(trade.id, other.id);
      }
    }
  };
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    if (group.some((entry) => !entry.occurredAt)) {
      for (const entry of group) peers.set(entry.id, null);
      continue;
    }
    const sorted = group
      .map((trade) => ({ trade, time: Date.parse(trade.occurredAt!) }))
      .sort((a, b) => a.time - b.time);
    let start = 0;
    for (let i = 1; i <= sorted.length; i++) {
      // Reuse of an address months later does not make two earlier day-only bookings ambiguous.
      // Allow a full day's uncertainty before separating the neighbouring time windows.
      if (i === sorted.length || sorted[i].time - sorted[i - 1].time > windowMs + 86400000) {
        matchWindow(sorted.slice(start, i));
        start = i;
      }
    }
  }
  const available = new Set(
    entries
      .filter(
        (e) =>
          !e.pairedTransferId &&
          !e.skipAutomaticTransfer &&
          e.sentToSomeoneElse !== true &&
          !excluded.has(e.id),
      )
      .map((e) => e.id),
  );
  const result = new Map<string, string>();
  for (const [id, peer] of peers)
    if (peer && available.has(id) && available.has(peer) && peers.get(peer) === id)
      result.set(id, peer);
  return result;
}

/** Resolve destinations already identified as wallets before considering a direct venue route. */
export function venueStatementMatches(workspace: TransferWorkspace) {
  const entries = workspace.trades?.entries ?? [];
  const withdrawals = entries.filter(
    (e) =>
      e.source &&
      e.address &&
      e.kind === 'withdrawal' &&
      !e.walletId &&
      !e.txid &&
      !e.pairedTransferId,
  );
  const destinations = new Map<string, Destination>();
  const excluded = new Set<string>();
  if (withdrawals.length) {
    const scripts = knownWalletScripts(workspace);
    const decisions = new Map(
      (workspace.annotations.ownWallets ?? []).flatMap((d) =>
        d.addresses.map((a) => [canonicalAddress(a), d.status] as const),
      ),
    );
    for (const trade of withdrawals) {
      const script = statementScript(trade, workspace.network);
      if (!script) continue;
      const ids = scripts.get(script);
      const owner = ids?.length
        ? 'confirmed'
        : (decisions.get(canonicalAddress(trade.address!)) ?? 'unknown');
      const destination: Destination = { owner };
      if (ids?.length === 1 && !isUnknownWalletId(ids[0])) destination.walletId = ids[0];
      destinations.set(trade.id, destination);
      // An exchange can control a deposit address for the user's own account.
      if (destination.owner === 'confirmed') excluded.add(trade.id);
    }
  }
  return { automatic: automaticVenueTransfers(entries, workspace.network, excluded), destinations };
}

function reviewContext(workspace: TransferWorkspace) {
  const { automatic, destinations } = venueStatementMatches(workspace);
  const scripts = new Map<string, ReturnType<typeof statementScript>>();
  const scriptOf = (entry: Trade) => {
    if (!entry.address) return;
    if (!scripts.has(entry.address))
      scripts.set(entry.address, statementScript(entry, workspace.network));
    return scripts.get(entry.address);
  };
  const available = (entry: Trade) =>
    !!entry.accountId &&
    !!entry.sats &&
    !!entry.occurredAt &&
    (entry.kind === 'withdrawal' || entry.kind === 'deposit') &&
    !entry.txid &&
    !entry.walletId &&
    !entry.pairedTransferId &&
    entry.sentToSomeoneElse !== true &&
    !automatic.has(entry.id) &&
    destinations.get(entry.id)?.owner !== 'confirmed' &&
    scriptOf(entry) !== false;
  const compatible = (left: Trade, right: Trade) => {
    const a = scriptOf(left),
      b = scriptOf(right);
    return compatibleVenueTransfers(left, right) && !(a && b && a !== b);
  };
  return { available, compatible };
}

const intervalBetween = (a: Trade, b: Trade) =>
  Math.abs(Date.parse(a.occurredAt!) - Date.parse(b.occurredAt!));

/** Available direct counterbookings for one open editor. A short time interval is a
 * suggestion only. A later settlement remains available for explicit reconciliation. */
export function venueTransferChoices(workspace: TransferWorkspace, trade: Trade) {
  if (
    !trade.accountId ||
    trade.pairedTransferId ||
    (trade.kind !== 'withdrawal' && trade.kind !== 'deposit')
  )
    return [];
  const { available, compatible } = reviewContext(workspace);
  if (!available(trade)) return [];
  return (workspace.trades?.entries ?? [])
    .flatMap((entry) => {
      if (!available(entry) || !compatible(trade, entry)) return [];
      const interval = intervalBetween(trade, entry);
      return [
        {
          entry,
          nearby:
            !trade.skipAutomaticTransfer && !entry.skipAutomaticTransfer && interval <= windowMs,
          interval,
        },
      ];
    })
    .sort((a, b) => a.interval - b.interval || a.entry.id.localeCompare(b.entry.id));
}

interface DatedBooking {
  trade: Trade;
  time: number;
}

function firstBookingSince(bookings: DatedBooking[], since: number) {
  let start = 0,
    end = bookings.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (bookings[middle].time < since) start = middle + 1;
    else end = middle;
  }
  return start;
}

/** Nearby statement candidates for Questions. Show a withdrawal only once and flag
 * ambiguity in either direction. No pair or ownership decision is written. */
export function suggestedVenueTransfers(workspace: TransferWorkspace, limit = 12) {
  const { available, compatible } = reviewContext(workspace);
  const deposits = new Map<number, DatedBooking[]>();
  const withdrawals = new Map<number, DatedBooking[]>();
  const outgoing: DatedBooking[] = [];
  for (const trade of workspace.trades?.entries ?? []) {
    if (!trade.source || trade.skipAutomaticTransfer || !available(trade)) continue;
    const booking = { trade, time: Date.parse(trade.occurredAt!) };
    const index = trade.kind === 'withdrawal' ? withdrawals : deposits;
    if (trade.kind === 'withdrawal') outgoing.push(booking);
    for (const sats of venueTransferAmounts(trade)) {
      const bucket = index.get(sats);
      if (bucket) bucket.push(booking);
      else index.set(sats, [booking]);
    }
  }
  const chronological = (a: DatedBooking, b: DatedBooking) =>
    a.time - b.time || a.trade.id.localeCompare(b.trade.id);
  for (const index of [withdrawals, deposits])
    for (const group of index.values()) group.sort(chronological);
  outgoing.sort(chronological);

  const nearby = (booking: DatedBooking) => {
    const out = booking.trade.kind === 'withdrawal';
    const index = out ? deposits : withdrawals;
    const start = out ? booking.time : booking.time - windowMs;
    const end = out ? booking.time + windowMs : booking.time;
    const peers: DatedBooking[] = [];
    for (const sats of venueTransferAmounts(booking.trade)) {
      const bucket = index.get(sats);
      if (!bucket) continue;
      // At most two eligible peers per amount are needed to detect ambiguity.
      let found = 0;
      for (
        let i = firstBookingSince(bucket, start);
        i < bucket.length && bucket[i].time <= end;
        i++
      ) {
        if (!compatible(booking.trade, bucket[i].trade)) continue;
        peers.push(bucket[i]);
        if (++found === 2) break;
      }
    }
    return peers.sort(chronological);
  };
  const result: { withdrawal: Trade; deposit: Trade; ambiguous: boolean }[] = [];
  for (const withdrawal of outgoing) {
    if (result.length >= limit) break;
    const peers = nearby(withdrawal);
    if (peers.length)
      result.push({
        withdrawal: withdrawal.trade,
        deposit: peers[0].trade,
        ambiguous: peers.length > 1 || nearby(peers[0]).length > 1,
      });
  }
  return result;
}
