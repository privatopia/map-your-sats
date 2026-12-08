import { mapLimit } from '../../ChainData/api';
import type { Transaction } from '../../ChainData';
import type { ChainDataAcquisition } from '../Session/chainDataAcquisition';

type Reader = Pick<ChainDataAcquisition['read'], 'addressHistory' | 'transaction' | 'spending'>;
export interface AddressNeighborhoods {
  transactions: Map<string, Transaction>;
  /** Minimum signed hop count from a transaction in this address's history. */
  neighborhoods: Map<string, Map<string, number>>;
  connections: { left: string; right: string; meeting: string }[];
  partial: boolean;
  moreConnections: boolean;
  hops: number;
}

/** Expand the union of the history roots once per direction. Reconstruct each address's
 * neighborhood locally, using only inputs which reference an actual loaded output. */
export async function scanAddressNeighborhoods(
  addresses: readonly string[],
  hops: number,
  read: Reader,
  signal: AbortSignal,
  /** English progress copy with `{name}` placeholders filled from `values`, for the caller to
   * translate. */
  progress: (message: string, values?: Readonly<Record<string, number>>) => void,
): Promise<AddressNeighborhoods> {
  if (!Number.isInteger(hops) || hops < 1 || hops > 5) throw new Error('Choose one to five hops.');
  const budget = 1200;
  let partial = false,
    done = 0;
  const seeds = [...new Set(addresses)];
  const histories = await mapLimit(seeds, 3, async (address) => {
    signal.throwIfAborted();
    try {
      const result = await read.addressHistory(address, signal);
      partial ||= result.truncated;
      return result.history;
    } catch {
      signal.throwIfAborted();
      partial = true;
      return [];
    } finally {
      progress('Address histories: {done} / {total}', { done: ++done, total: seeds.length });
    }
  });
  const transactions = new Map<string, Transaction>();
  const requests = new Map<string, Promise<Transaction | undefined>>();
  const roots = new Map<string, number>();
  // Give each address a turn before considering its next historical transaction.
  for (let i = 0; ; i++) {
    let found = false;
    for (const history of histories) {
      const entry = history[i];
      if (!entry) continue;
      found = true;
      if (roots.size >= budget && !roots.has(entry.tx_hash)) {
        partial = true;
        continue;
      }
      roots.set(entry.tx_hash, entry.height);
    }
    if (!found || (roots.size >= budget && partial)) break;
  }
  function get(id: string, height?: number) {
    signal.throwIfAborted();
    const cached = transactions.get(id);
    if (cached) return Promise.resolve(cached);
    let request = requests.get(id);
    if (!request) {
      if (requests.size >= budget || transactions.size >= budget) {
        partial = true;
        return Promise.resolve(undefined);
      }
      request = read
        .transaction(id, signal, 'background', height, true)
        .then((tx) => {
          if (transactions.size < budget && tx.txid === id && tx.status?.kind !== 'inactive') {
            transactions.set(id, tx);
            return tx;
          }
          partial = true;
          return undefined;
        })
        .catch(() => {
          signal.throwIfAborted();
          partial = true;
          return undefined;
        });
      requests.set(id, request);
    }
    return request;
  }
  progress('Loading transactions in address histories');
  await mapLimit([...roots], 4, ([id, height]) => get(id, height));
  const rootIds = [...transactions.keys()];
  let past = rootIds,
    future = rootIds;
  const seenPast = new Set(past),
    seenFuture = new Set(future);
  for (let depth = 1; depth <= hops && (past.length || future.length); depth++) {
    progress('Tracing hop {hop} / {hops}', { hop: depth, hops });
    const nextPast = new Set<string>(),
      nextFuture = new Set<string>();
    for (const id of past) {
      for (const input of transactions.get(id)!.vin)
        if (input.txid && input.vout !== undefined && !seenPast.has(input.txid))
          nextPast.add(input.txid);
    }
    await mapLimit([...nextPast], 4, (id) => get(id));
    await mapLimit(future, 2, async (id) => {
      signal.throwIfAborted();
      const parent = transactions.get(id)!;
      if (!parent.vout.length) return;
      if (parent.vout.length > 250) {
        partial = true;
        return;
      }
      try {
        const result = await read.spending(parent, undefined, signal);
        partial ||=
          result.truncated ||
          result.provenance.fallback === 'history-limit' ||
          result.provenance.fallback === 'partial';
        const points = new Set(parent.vout.map((o) => o.n));
        for (const tx of result.transactions) {
          if (
            tx.status?.kind === 'inactive' ||
            !tx.vin.some((i) => i.txid === id && points.has(i.vout!))
          )
            continue;
          if (!transactions.has(tx.txid) && transactions.size >= budget) {
            partial = true;
            continue;
          }
          transactions.set(tx.txid, tx);
          if (!seenFuture.has(tx.txid)) nextFuture.add(tx.txid);
        }
      } catch {
        signal.throwIfAborted();
        partial = true;
      }
    });
    past = [...nextPast].filter((id) => transactions.has(id));
    future = [...nextFuture];
    for (const id of past) seenPast.add(id);
    for (const id of future) seenFuture.add(id);
  }
  const parents = new Map<string, Set<string>>(),
    children = new Map<string, Set<string>>();
  const outputs = new Map(
    [...transactions].map(([id, tx]) => [id, new Set(tx.vout.map((o) => o.n))]),
  );
  for (const tx of transactions.values())
    for (const input of tx.vin) {
      if (!input.txid || !outputs.get(input.txid)?.has(input.vout!)) continue;
      const p = parents.get(tx.txid) ?? new Set<string>(),
        c = children.get(input.txid) ?? new Set<string>();
      p.add(input.txid);
      c.add(tx.txid);
      parents.set(tx.txid, p);
      children.set(input.txid, c);
    }
  const neighborhoods: AddressNeighborhoods['neighborhoods'] = new Map();
  const connections: AddressNeighborhoods['connections'] = [];
  const owners = new Map<string, string[]>();
  let moreConnections = false;
  for (const [i, address] of seeds.entries()) {
    signal.throwIfAborted();
    const anchors = histories[i].map((e) => e.tx_hash).filter((id) => transactions.has(id));
    const distances = new Map(anchors.map((id) => [id, 0]));
    for (const [direction, edges] of [
      [-1, parents],
      [1, children],
    ] as const) {
      let frontier = anchors;
      const visited = new Set(anchors);
      for (let h = 1; h <= hops && frontier.length; h++) {
        const next: string[] = [];
        for (const id of frontier)
          for (const near of edges.get(id) ?? []) {
            if (visited.has(near)) continue;
            visited.add(near);
            next.push(near);
            if (Math.abs(distances.get(near) ?? Infinity) > h) distances.set(near, direction * h);
          }
        frontier = next;
      }
    }
    neighborhoods.set(address, distances);
    const met = new Set<string>();
    for (const id of distances.keys()) {
      const prior = owners.get(id) ?? [];
      for (const left of prior) {
        if (met.has(left)) continue;
        if (connections.length >= 200) {
          moreConnections = true;
          break;
        }
        connections.push({ left, right: address, meeting: id });
        met.add(left);
      }
      prior.push(address);
      owners.set(id, prior);
    }
  }
  return { transactions, neighborhoods, connections, partial, moreConnections, hops };
}
