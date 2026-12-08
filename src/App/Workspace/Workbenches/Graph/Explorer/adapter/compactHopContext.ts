import { sats } from '../../../../../../Core/Bitcoin';
import { createWalletOutputEvidenceResolver } from '../../../../../../Core/Workspace/Wallets/walletOutputEvidence';
import { compactAddressOwnership } from './compactAddressOwnership';
import { statementAddresses } from '../../../../../../Core/Workspace/Trades/statementAddresses';
import type { AddressNeighborhoods } from '../../../../../../Core/Workspace/ConnectionScan/addressNeighborhoods';
import type { Workspace } from '../../../../../../Core/Workspace/workspace';
import type { CompactRecords } from '../explorerContract';

export interface HopContext {
  meeting?: string;
  report: AddressNeighborhoods;
  addresses: string[];
}

/** All scanned addresses, the whiteboard's default once a scan observed any hop. */
export function scannedHopContext(report: AddressNeighborhoods): HopContext | undefined {
  return [...report.neighborhoods.values()].some((hops) => hops.size)
    ? { report, addresses: [...report.neighborhoods.keys()] }
    : undefined;
}

/** Show only the requested neighborhoods. Arrange actual spends left to right,
 * including multiple outputs and multiple inputs without implying a sat allocation.
 * Context stays muted until the user confirms an address as theirs; a requested statement
 * address without observed transactions still gets its own box. */
export function compactHopContext(
  workspace: Workspace,
  { report, addresses, meeting }: HopContext,
): CompactRecords {
  const nodes: CompactRecords['nodes'] = [],
    links: CompactRecords['links'] = [];
  const distances = new Map<string, number>();
  for (const address of addresses)
    for (const [id, d] of report.neighborhoods.get(address) ?? []) {
      if (Math.abs(d) < Math.abs(distances.get(id) ?? Infinity)) distances.set(id, d);
    }
  const ownership = compactAddressOwnership(workspace);
  const decisions = new Map(
    workspace.annotations.ownWallets?.flatMap((w) => w.addresses.map((a) => [a, w.status])),
  );
  function ownershipFields(address: string, script: string) {
    const { imported, ...owned } = ownership(script);
    const status = decisions.get(address);
    return {
      ...owned,
      unconfirmed: !owned.mine || undefined,
      ownershipChoice: imported ? undefined : { address, status },
      detail: owned.mine ? '' : status === 'rejected' ? 'Not mine' : 'Ownership unknown',
    };
  }
  const evidence = createWalletOutputEvidenceResolver(workspace.network);
  const children = new Map<string, Set<string>>(),
    pending = new Map<string, number>();
  for (const id of distances.keys()) {
    const parents = new Set(
      report.transactions
        .get(id)!
        .vin.flatMap((i) => (i.txid && distances.has(i.txid) ? [i.txid] : [])),
    );
    pending.set(id, parents.size);
    for (const parent of parents) {
      const list = children.get(parent) ?? new Set<string>();
      list.add(id);
      children.set(parent, list);
    }
  }
  const queue = [...pending].filter(([, n]) => !n).map(([id]) => id);
  const level = new Map<string, number>(),
    nextRow = new Map<number, number>();
  const addressNodes = new Map<string, string>();
  for (const id of queue) {
    const col = level.get(id) ?? 0;
    const tx = report.transactions.get(id)!;
    const row = nextRow.get(col) ?? 0;
    const hop = distances.get(id)!;
    const detail =
      hop === 0
        ? 'Address history'
        : hop < 0
          ? Math.abs(hop) === 1
            ? '{count} hop upstream'
            : '{count} hops upstream'
          : hop === 1
            ? '{count} hop downstream'
            : '{count} hops downstream';
    const txNode = 'context:tx:' + id;
    nodes.push({
      id: txNode,
      reference: 'tx:' + id,
      kind: 'transaction',
      label: id,
      detail,
      detailValues: hop ? { count: Math.abs(hop) } : undefined,
      contextPosition: { col: col * 3 + 1, row },
    });
    let outputs = 0,
      inputs = 0;
    function addressBox(output: (typeof tx.vin)[number]['prevout'], key: string, input: boolean) {
      if (!output) return;
      const item = evidence({ ...output, n: 0 });
      if (!item.address || !item.scripthash) return;
      const index = input ? inputs++ : outputs++;
      const ref = 'addr:' + item.address;
      nodes.push({
        id: key,
        kind: 'address',
        reference: ref,
        label: workspace.annotations.entities[ref]?.label || item.address,
        ...ownershipFields(item.address, item.scripthash),
        contextPosition: { col: col * 3 + (input ? 0 : 2), row: row + index },
        sats: sats(output.value),
      });
      links.push({
        from: input ? key : txNode,
        to: input ? txNode : key,
        label: input ? 'Spent input' : 'Transaction output',
        flow: true,
      });
      return key;
    }
    for (const o of tx.vout) {
      const key = 'context:out:' + id + ':' + o.n;
      addressNodes.set(id + ':' + o.n, addressBox(o, key, false) ?? txNode);
    }
    for (const [i, input] of tx.vin.entries()) {
      const from = addressNodes.get(input.txid + ':' + input.vout);
      if (from) links.push({ from, to: txNode, label: 'Observed spend', flow: true });
      else addressBox(input.prevout, 'context:input:' + id + ':' + i, true);
    }
    nextRow.set(col, row + Math.max(1, inputs, outputs));
    for (const child of children.get(id) ?? []) {
      level.set(child, Math.max(level.get(child) ?? 0, col + 1));
      const n = pending.get(child)! - 1;
      pending.set(child, n);
      if (!n) queue.push(child);
    }
  }
  // A hop stays muted until one of its addresses is confirmed.
  const owned = new Set(nodes.flatMap((n) => (n.mine ? [n.id] : [])));
  const confirmedHops = new Set(
    links.flatMap((link) => {
      const mine = (id: string) => owned.has(id);
      return link.from.startsWith('context:tx:') && mine(link.to)
        ? [link.from]
        : link.to.startsWith('context:tx:') && mine(link.from)
          ? [link.to]
          : [];
    }),
  );
  for (const node of nodes)
    if (node.kind === 'transaction' && !confirmedHops.has(node.id)) node.unconfirmed = true;
  // Focus the first requested address with observed transactions, not a quiet one.
  const focusRecord = meeting
    ? 'context:tx:' + meeting
    : (addresses.map((a) => nodes.find((n) => n.reference === 'addr:' + a)?.id).find(Boolean) ??
      nodes.find((n) => n.detail === 'Address history')?.id);
  const shown = new Set(nodes.flatMap((n) => (n.reference ? [n.reference] : [])));
  const lastColumn = nodes.reduce((max, n) => Math.max(max, n.contextPosition?.col ?? -2), -2);
  const wanted = new Set(addresses);
  let quiet = 0;
  for (const item of statementAddresses(workspace).addresses) {
    if (!wanted.has(item.address) || shown.has('addr:' + item.address)) continue;
    const ref = 'addr:' + item.address;
    nodes.push({
      id: 'context:address:' + item.address,
      kind: 'address',
      reference: ref,
      label: workspace.annotations.entities[ref]?.label || item.address,
      ...ownershipFields(item.address, item.script),
      contextPosition: { col: lastColumn + 2 + Math.floor(quiet / 12), row: quiet % 12 },
    });
    quiet++;
  }
  return { nodes, links, focusRecord };
}
