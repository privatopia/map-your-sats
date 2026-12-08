import { expect, it, vi } from 'vitest';
import type { Transaction } from '../../ChainData';
import { scanAddressNeighborhoods } from './addressNeighborhoods';
const id = (i: number) => i.toString(16).padStart(64, '0');
const chain = Array.from({ length: 10 }, (_, i): Transaction => ({
  txid: id(i + 1),
  vin: i ? [{ txid: id(i), vout: 0 }] : [{ coinbase: '00' }],
  vout: [{ n: 0, value: 0.01, scriptPubKey: {} }],
}));
function reader() {
  return {
    addressHistory: vi.fn(async (a: string) => {
      if (a === 'unavailable') throw new Error();
      return { truncated: false, history: [{ tx_hash: id(a === 'first' ? 3 : 9), height: 30 }] };
    }),
    transaction: vi.fn(async (key: string) => chain.find((tx) => tx.txid === key)!),
    spending: vi.fn(async (parent: Transaction) => ({
      transactions: chain.filter((tx) => tx.vin.some((i) => i.txid === parent.txid)),
      truncated: false,
      provenance: { exact: 'complete' as const },
    })),
  };
}
it('finds a shared intermediate three hops from both addresses and bounds each directional neighborhood', async () => {
  const read = reader();
  const data = await scanAddressNeighborhoods(
    ['first', 'second', 'first', 'unavailable'],
    3,
    read,
    new AbortController().signal,
    () => {},
  );
  expect(read.addressHistory).toHaveBeenCalledTimes(3);
  expect(data.connections).toEqual([{ left: 'first', right: 'second', meeting: id(6) }]);
  expect(data.neighborhoods.get('first')).toEqual(
    new Map([
      [id(3), 0],
      [id(2), -1],
      [id(1), -2],
      [id(4), 1],
      [id(5), 2],
      [id(6), 3],
    ]),
  );
  expect(data.partial).toBe(true);
  const shorter = await scanAddressNeighborhoods(
    ['first', 'second'],
    2,
    reader(),
    new AbortController().signal,
    () => {},
  );
  expect(shorter.connections).toEqual([]);
  expect(shorter.partial).toBe(false);
});
it('cancels pending work before reading other transactions', async () => {
  const read = reader(),
    abort = new AbortController();
  read.addressHistory.mockImplementationOnce(async () => {
    abort.abort();
    return { truncated: false, history: [] };
  });
  await expect(
    scanAddressNeighborhoods(['first', 'second'], 3, read, abort.signal, () => {}),
  ).rejects.toThrow();
  expect(read.transaction).not.toHaveBeenCalled();
});
