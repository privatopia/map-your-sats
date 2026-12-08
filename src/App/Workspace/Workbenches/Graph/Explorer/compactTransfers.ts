import type { CompactRecords, GraphStyleProvider } from './explorerContract';
import type { GraphNode } from './vendor/components/viz/graph/types';

type RecordNode = CompactRecords['nodes'][number];

/** Repeat an address or wallet on each transfer row while preserving its single editable reference. */
export function compactTransfers(
  records: CompactRecords,
  transactions: ReadonlyMap<string, GraphNode>,
  provider?: GraphStyleProvider,
): CompactRecords {
  if (records.focusRecord) return records;
  const nodes: RecordNode[] = [];
  const links: CompactRecords['links'] = [];
  const byId = new Map(records.nodes.map((n) => [n.id, n]));
  const outgoing = new Map<string, CompactRecords['links']>();
  for (const link of records.links) {
    const group = outgoing.get(link.from) ?? [];
    group.push(link);
    outgoing.set(link.from, group);
  }
  const booked = new Set<string>();
  for (const booking of records.nodes) {
    if (booking.kind !== 'booking' || booking.venue?.section === 'activity') continue;
    const account = byId.get(booking.venue?.id ?? '');
    const incoming = booking.venue?.section === 'in';
    nodes.push({
      ...booking,
      endpointName: account?.label ?? booking.label,
      color: account?.color,
      movementId: booking.id,
      column: incoming ? 2 : 0,
    });
    const copies = new Set<string>();
    function copy(original: RecordNode, column: number) {
      const id = booking.id + '|' + original.id;
      if (!copies.has(id)) nodes.push({ ...original, id, movementId: booking.id, column });
      copies.add(id);
      return id;
    }
    const bookingLinks = outgoing.get(booking.id) ?? [];
    const hasAddress = bookingLinks.some((link) => byId.get(link.to)?.kind === 'address');
    for (const link of bookingLinks) {
      if (link.steps?.length) {
        let previous = booking.id;
        const key = [booking.id, link.to, ...link.steps.map((step) => step.outpoint)].join('|');
        for (const [i, step] of link.steps.entries()) {
          const id = key + '|' + i;
          nodes.push({
            id,
            kind: 'transaction',
            movementId: booking.id,
            column: 3 + i,
            label: step.txid,
            reference: 'tx:' + step.txid,
            detail: 'On-chain output {n}',
            detailValues: { n: step.outpoint.split(':')[2]! },
            sats: step.sats,
          });
          links.push({
            from: previous,
            to: id,
            label: i ? 'Observed spend' : 'Matched withdrawal output',
            path: i ? 'chain' : 'anchor',
          });
          previous = id;
        }
        links.push({
          from: previous,
          to: link.to,
          label: 'Matched deposit output',
          path: 'anchor',
        });
        continue;
      }
      if (link.path) {
        links.push(link);
        continue;
      }
      const target = byId.get(link.to);
      if (!target) {
        if (transactions.has(link.to)) {
          links.push(link);
          booked.add([link.to, booking.venue?.id, booking.venue?.section].join('|'));
        }
        continue;
      }
      if (target.kind !== 'address' && (target.kind !== 'wallet' || hasAddress)) continue;
      const id = copy(target, target.kind === 'address' ? 1 : incoming ? 0 : 2);
      links.push({ ...link, to: id });
    }
  }
  function endpoint(
    txid: string,
    id: string,
    name: string,
    source: boolean,
    sats: number,
    color: string,
    detail: string,
    reference: string,
    translateLabel?: boolean,
    copyLabel?: boolean,
  ) {
    const nodeId = 'endpoint:' + txid + ':' + (source ? 'out:' : 'in:') + id;
    nodes.push({
      id: nodeId,
      kind: 'endpoint',
      chainTxid: txid,
      endpointName: name,
      label: name,
      translateLabel,
      ...(copyLabel ? { copyLabel } : {}),
      detail,
      sats,
      color,
      reference,
      column: source ? 0 : 2,
    });
    links.push({ from: nodeId, to: txid, label: detail, bookingFlow: source ? 'out' : 'in' });
  }
  for (const lane of provider?.lanes ?? []) {
    if (!lane.box) continue;
    const account = byId.get('record:' + lane.id);
    for (const [i, event] of lane.box.events.entries()) {
      if (
        !event.txid ||
        !transactions.has(event.txid) ||
        event.direction === 'inside' ||
        booked.has([event.txid, 'record:' + lane.id, event.direction].join('|'))
      )
        continue;
      endpoint(
        event.txid,
        lane.id + ':' + i,
        lane.label,
        event.direction === 'out',
        Math.abs(event.sats),
        account?.color ?? lane.color,
        lane.box.kindName + ' · ' + event.direction.toUpperCase(),
        'tx:' + event.txid,
      );
    }
  }
  for (const tx of transactions.values()) {
    const ends = provider?.endpoints?.(tx);
    if (!ends) continue;
    for (const [side, items] of [
      ['source', ends.sources],
      ['recipient', ends.destinations],
    ] as const)
      for (const item of items) {
        const source = side === 'source';
        endpoint(
          tx.txid,
          item.id,
          item.label || (source ? 'Unknown sender' : 'Unknown recipient'),
          source,
          item.amountSats,
          item.color,
          source ? 'Payment source · OUT' : 'Payment recipient · IN',
          item.id.startsWith('out:') ? item.id : 'tx:' + tx.txid,
          !item.label,
          !!item.label && !item.named,
        );
      }
  }
  return { nodes, links };
}
