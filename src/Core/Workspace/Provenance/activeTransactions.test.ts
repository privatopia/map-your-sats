import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../Bitcoin';
import type { Transaction, TransactionStatus } from '../../ChainData';
import { createWorkspace } from '../createWorkspace';
import type { Wallet } from '../Wallets/wallets';
import type { Workspace } from '../workspace';
import { activeTransactions } from './activeTransactions';
import { findPossibleOwnWallets } from './possibleOwnWallets';

const id = (n: number) => n.toString(16).padStart(64, '0');
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[1] = (n >> 8) & 0xff;
  bytes[2] = 9;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const scriptOf = (n: number) => bytesToHex(bitcoinAddress.toOutputScript(addressOf(n)));
const output = (n: number, address: number, btc: number): TxOutput => ({
  n,
  value: btc,
  scriptPubKey: { hex: scriptOf(address) },
});
const attached = (txid: string, address: number, btc: number): TxInput => ({
  txid,
  vout: 0,
  prevout: { value: btc, scriptPubKey: { hex: scriptOf(address) } },
});
const spend = (txid: string, vout: number): TxInput => ({ txid, vout });
const CONFIRMED = (height: number): TransactionStatus => ({
  kind: 'confirmed',
  blockHeight: height,
});
const MEMPOOL: TransactionStatus = { kind: 'mempool', confirmations: 0 };
const INACTIVE: TransactionStatus = { kind: 'inactive', confirmations: -1 };
const tx = (n: number, vin: TxInput[], vout: TxOutput[], status: TransactionStatus) => ({
  txid: id(n),
  vin,
  vout,
  status,
});

function wallet(n: number, name: string, addresses: number[]): Wallet {
  return {
    id: `10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`,
    name,
    key: '',
    color: '#336699',
    scriptType: 'p2wpkh',
    addresses: addresses.map((address, index) => ({
      address: addressOf(address),
      scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
      path: `account/0/${index}`,
      branch: 0,
      index,
    })),
  };
}

const SAVINGS = wallet(1, 'Savings', [1, 2]);
const SPENDING = wallet(2, 'Spending', [3, 4]);
const X = 70;
const Y = 71;

function workspaceWith(transactions: Transaction[]): Workspace {
  const workspace = createWorkspace('Active transactions', 'mainnet');
  workspace.wallets.definitions = [SAVINGS, SPENDING];
  workspace.chainData.transactions = Object.fromEntries(transactions.map((t) => [t.txid, t]));
  return workspace;
}

const T1 = tx(1, [attached(id(901), 61, 1.0001)], [output(0, 1, 1)], CONFIRMED(100));

describe('activeTransactions', () => {
  it('leaves out replaced transactions, conflict losers and their descendants', () => {
    const replaced = tx(2, [spend(id(1), 0)], [output(0, X, 0.5)], INACTIVE);
    const loser = tx(3, [spend(id(1), 0)], [output(0, Y, 0.5)], MEMPOOL);
    const winner = tx(4, [spend(id(1), 0)], [output(0, 2, 0.9)], CONFIRMED(101));
    const child = tx(5, [spend(id(3), 0)], [output(0, 3, 0.4)], MEMPOOL);
    const stored = [child, loser, replaced, winner, T1];
    expect([...activeTransactions(workspaceWith(stored)).keys()].sort()).toEqual([id(1), id(4)]);
    expect([...activeTransactions(workspaceWith(stored.reverse())).keys()].sort()).toEqual([
      id(1),
      id(4),
    ]);
  });
});

describe('findPossibleOwnWallets with replaced and conflicting spends', () => {
  it('finds no path through a replaced spend', () => {
    const forward = tx(3, [spend(id(2), 0)], [output(0, 3, 0.37)], CONFIRMED(102));
    const confirmed = tx(
      2,
      [spend(id(1), 0)],
      [output(0, X, 0.38), output(1, 2, 0.6)],
      CONFIRMED(101),
    );
    expect(findPossibleOwnWallets(workspaceWith([T1, confirmed, forward])).clusters).toHaveLength(
      1,
    );
    const replaced = { ...confirmed, status: INACTIVE };
    const replacement = tx(4, [spend(id(1), 0)], [output(0, 2, 0.99)], CONFIRMED(101));
    const result = findPossibleOwnWallets(workspaceWith([T1, replaced, replacement, forward]));
    expect(result.clusters).toEqual([]);
  });

  it('follows only the winning one of two conflicting mempool spends, in any stored order', () => {
    const toX = tx(2, [spend(id(1), 0)], [output(0, X, 0.38), output(1, 2, 0.6)], MEMPOOL);
    const toY = tx(3, [spend(id(1), 0)], [output(0, Y, 0.38), output(1, 2, 0.6)], MEMPOOL);
    const fromX = tx(4, [spend(id(2), 0)], [output(0, 3, 0.37)], MEMPOOL);
    const fromY = tx(5, [spend(id(3), 0)], [output(0, 4, 0.37)], MEMPOOL);
    const stored = [T1, toX, toY, fromX, fromY];
    const forward = findPossibleOwnWallets(workspaceWith(stored));
    const backward = findPossibleOwnWallets(workspaceWith([...stored].reverse()));
    expect(forward.clusters.map((cluster) => cluster.addresses)).toEqual([[addressOf(X)]]);
    expect(JSON.stringify(backward.clusters)).toBe(JSON.stringify(forward.clusters));
  });
});
