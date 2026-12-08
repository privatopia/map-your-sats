import { expect, it } from 'vitest';
import type { CompactRecords, VenueSection } from './explorerContract';
import { compactTransfers } from './compactTransfers';
import { compactRecordPositions } from './vendor/components/viz/graph/compactRecordLayout';

it('keeps transfers on their own side of each venue, including a shared address and a missing amount', () => {
  const booking = (id: string, venue: string, section: VenueSection, sats?: number) => ({
    id,
    kind: 'booking' as const,
    label: 'Custom label',
    detail: '',
    venue: { id: venue, section },
    sats,
  });
  const records: CompactRecords = {
    nodes: [
      ...['A', 'B'].map((id) => ({ id, kind: 'account' as const, label: id, detail: '' })),
      booking('1', 'A', 'in', 8),
      booking('2', 'A', 'out', 5),
      booking('3', 'B', 'in', 8),
      booking('4', 'A', 'activity', 2),
      booking('5', 'B', 'in'),
      { id: 'shared', kind: 'address', label: 'Shared', detail: '' },
      { id: 'wallet', kind: 'wallet', label: 'Wallet', detail: '' },
    ],
    links: [
      ['A', '1'],
      ['A', '2'],
      ['B', '3'],
      ['A', '4'],
      ['B', '5'],
      ['1', 'shared'],
      ['2', 'shared'],
      ['shared', 'wallet'],
      ['1', 'wallet'],
      ['5', 'wallet'],
      ['1', 'tx'],
    ].map(([from, to]) => ({ from, to, label: '' })),
  };
  records.links.push({ from: '2', to: '3', label: 'Observed test path', path: 'chain' });
  const board = compactTransfers(records, new Map());
  expect(board.nodes.filter((n) => n.endpointName).map((n) => n.id)).toEqual(['1', '2', '3', '5']);
  expect(board.nodes.filter((n) => n.kind === 'address')).toHaveLength(2);
  const observed = records.links.at(-1)!;
  observed.steps = [
    { txid: 'a', outpoint: 'out:a:0' },
    { txid: 'b', outpoint: 'out:b:1' },
  ];
  const detailed = compactTransfers(records, new Map());
  const steps = detailed.nodes.filter((n) => n.kind === 'transaction');
  expect(steps.map((n) => n.reference)).toEqual(['tx:a', 'tx:b']);
  const layout = compactRecordPositions(detailed);
  const line = ['2', ...steps.map((n) => n.id), '3'].map((id) => layout.get(id)!);
  expect(new Set(line.map((p) => p.y)).size).toBe(1);
  expect(line.map((p) => p.x)).toEqual(line.map((p) => p.x).sort((a, b) => a - b));
  const p = compactRecordPositions(board);
  expect(new Set([...p.values()].map((b) => b.x + ',' + b.y)).size).toEqual(p.size);
  for (const booking of ['1', '2']) {
    expect(p.get(booking)!.y).toEqual(p.get(booking + '|shared')!.y);
    expect(p.has(booking + '|wallet')).toBe(false);
  }
  expect(p.get('5|wallet')!.y).toBe(p.get('5')!.y);
  expect(p.get('2')!.y).toEqual(p.get('3')!.y);
  expect(p.get('2')!.x).toBeLessThan(p.get('3')!.x);
  expect(p.get('1')!.x).toBeGreaterThan(p.get('1|shared')!.x);
  expect(p.get('2')!.x).toBeLessThan(p.get('2|shared')!.x);
});
