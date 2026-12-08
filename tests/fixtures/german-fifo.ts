import { addressToScript } from '../../src/Core/Bitcoin';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { TxInput } from '../../src/Core/Bitcoin';
import type { Transaction } from '../../src/Core/ChainData';
import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import { buildTestWorkspace } from './test-workspace';

/** Two unrelated purchases, a transfer with change, and a sale across the Berlin leap-day boundary. */
export function germanFifoFixture() {
  const workspace = createWorkspace('German FIFO example', 'testnet4');
  const [a, b, c] = buildTestWorkspace().workspace.wallets.definitions.filter(
    (w) => w.addresses.length,
  );
  workspace.wallets.definitions = [a, b].map((w, i) => ({
    ...w,
    name: i ? 'Spending' : 'Savings',
  }));
  const [addrA, addrB, outside] = [a, b, c].map((w) => w.addresses[0].address);
  const script = (addr: string) => ({
    address: addr,
    hex: bytesToHex(addressToScript(addr, 'testnet4')),
  });
  const id = (n: number) => n.toString(16).padStart(64, '0');
  const input = (n: number): TxInput => ({ txid: id(n), vout: 0 });
  const external = (n: number): TxInput => ({
    ...input(n),
    prevout: { value: 1, scriptPubKey: script(outside) },
  });
  function record(n: number, date: string, vin: TxInput[], outputs: [string, number][]) {
    const tx: Transaction = {
      txid: id(n),
      vin,
      vout: outputs.map(([addr, value], i) => ({ n: i, value, scriptPubKey: script(addr) })),
      status: { kind: 'confirmed', blockHeight: 100 + n, blocktime: Date.parse(date) / 1000 },
    };
    workspace.chainData.transactions[tx.txid] = tx;
  }
  record(1, '2024-02-29T12:00Z', [external(101)], [[addrA, 1]]);
  record(2, '2025-02-01T12:00Z', [external(102)], [[addrB, 1]]);
  record(
    3,
    '2025-02-15T12:00Z',
    [input(1)],
    [
      [addrB, 0.4],
      [addrA, 0.6],
    ],
  );
  record(
    4,
    '2025-02-28T23:30Z',
    [input(2)],
    [
      [outside, 0.6],
      [addrB, 0.4],
    ],
  );
  const trades = [10000, 30000, 30000].map((fiatAmount, i) => ({
    id: '20000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
    kind: i === 2 ? ('sell' as const) : ('buy' as const),
    txid: id([1, 2, 4][i]),
    fiatAmount,
    fiatCurrency: 'EUR' as const,
  }));
  workspace.trades = { entries: trades, settings: { costBasis: 'fifo' } };
  return workspace;
}
