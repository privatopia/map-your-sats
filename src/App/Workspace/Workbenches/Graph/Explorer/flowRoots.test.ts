import { expect, it } from 'vitest';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { Transaction } from '../../../../../Core/ChainData';
import { explorerNetwork } from './explorerNetwork';
import { flowRoots, type FlowRootInputs } from './flowRoots';

const id = (n: number) => n.toString(16).padStart(64, '0');
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const script = (n: number) => ({
  hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(n))),
});
const tx = (n: number, inputs: [number, number][], payees: number[], height?: number) =>
  ({
    txid: id(n),
    vin: inputs.map(([txid, vout]) => ({ txid: id(txid), vout })),
    vout: payees.map((payee, index) => ({ n: index, value: 0.1, scriptPubKey: script(payee) })),
    status: height ? { kind: 'confirmed', blockHeight: height } : { kind: 'mempool' },
  }) satisfies Transaction;

const transactions = Object.fromEntries(
  [
    tx(1, [[900, 0]], [7], 100),
    tx(2, [[1, 0]], [8], 101),
    tx(3, [[901, 0]], [7], 102),
    tx(4, [[3, 0]], [9]),
  ].map((transaction) => [transaction.txid, transaction]),
);
const inputs = (overrides: Partial<FlowRootInputs>): FlowRootInputs => ({
  network: 'mainnet',
  selected: undefined,
  transactions,
  entityIds: [],
  walletMatches: new Map(),
  ...overrides,
});

it('roots an address on the transactions paying and spending it, newest first', () => {
  const selected = { id: `addr:${addressOf(7)}`, kind: 'address' as const, address: addressOf(7) };
  expect(flowRoots(inputs({ selected }))).toEqual({
    txids: [id(4), id(3), id(2), id(1)],
    total: 4,
    source: 'selection',
  });
});

it('falls back to listed entity transactions, wallet transactions first, and is empty without them', () => {
  const walletMatches = new Map([
    [`tx:${id(1)}`, { walletIds: ['w'], kind: 'transaction' as const }],
  ]);
  const entityIds = [`tx:${id(1)}`, `out:${id(2)}:0`, `tx:${id(3)}`];
  expect(flowRoots(inputs({ entityIds, walletMatches }))).toEqual({
    txids: [id(1), id(3)],
    total: 2,
    source: 'entities',
  });
  expect(flowRoots(inputs({})).txids).toEqual([]);
});

it('prefers explicitly requested roots over the selection, newest first', () => {
  const selected = { id: `tx:${id(1)}`, kind: 'transaction' as const };
  expect(flowRoots(inputs({ selected, requested: [id(2), id(4), id(2)] }))).toEqual({
    txids: [id(4), id(2)],
    total: 2,
    source: 'request',
  });
});

it('maps only supported networks', () => {
  expect(explorerNetwork('mainnet')).toBe('mainnet');
  expect(explorerNetwork('testnet4')).toBe('testnet4');
  expect(explorerNetwork('regtest')).toBeUndefined();
  expect(explorerNetwork(undefined)).toBeUndefined();
});
