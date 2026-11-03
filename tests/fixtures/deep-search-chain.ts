import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../src/Core/Bitcoin';
import type { Transaction } from '../../src/Core/ChainData';
import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import type { Wallet } from '../../src/Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../src/Core/Workspace/workspace';

/**
 * A synthetic chain for the possible own wallets deep search. Transaction IDs, addresses and
 * amounts are made up; nothing here is real blockchain data.
 */

export const id = (n: number) => n.toString(16).padStart(64, '0');
const uuid = (n: number) => `20000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
export const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[1] = (n >> 8) & 0xff;
  bytes[2] = 11;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const scriptOf = (n: number) => bytesToHex(bitcoinAddress.toOutputScript(addressOf(n)));
export const output = (n: number, address: number, btc: number): TxOutput => ({
  n,
  value: btc,
  scriptPubKey: { hex: scriptOf(address) },
});
/** Spends `txid:vout`, with the previous output attached as Core verbosity 2 does. */
export const input = (txid: string, vout: number, address: number, btc: number): TxInput => ({
  txid,
  vout,
  prevout: { value: btc, scriptPubKey: { hex: scriptOf(address) } },
});
export const tx = (
  n: number,
  vin: TxInput[],
  vout: TxOutput[],
  height: number,
  confirmations = 1_000,
): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: height, confirmations },
});

export function wallet(n: number, name: string, addresses: number[]): Wallet {
  return {
    id: uuid(n),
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

export const WALLET_1 = wallet(1, 'Wallet 1', [1, 2]);
export const WALLET_3 = wallet(3, 'Wallet 3', [5, 6]);
/** The forgotten wallet's addresses, X and Y. */
export const X = 70;
export const Y = 71;

/**
 * Wallet 1 pays X (A), X forwards to Y (B), Y pays wallet 3 (C). Only wallets 1 and 3 are
 * imported and B is not loaded.
 */
export function hiddenTransfer() {
  // Mined straight into wallet 1, so the search has nothing to follow behind it.
  const funding: Transaction = {
    ...tx(1, [], [output(0, 1, 1)], 100),
    vin: [{ coinbase: '03a0' }],
  };
  const a = tx(2, [input(id(1), 0, 1, 1)], [output(0, X, 0.6), output(1, 2, 0.3999)], 101);
  const b = tx(3, [input(id(2), 0, X, 0.6)], [output(0, Y, 0.5999)], 102);
  const c = tx(4, [input(id(3), 0, Y, 0.5999)], [output(0, 5, 0.5998)], 103);
  return { funding, a, b, c, loaded: [funding, a, c], hidden: [b] };
}

export function workspaceWith(transactions: Transaction[], wallets = [WALLET_1, WALLET_3]) {
  const workspace: Workspace = createWorkspace('Deep search', 'mainnet');
  workspace.wallets.definitions = wallets;
  workspace.chainData.transactions = Object.fromEntries(transactions.map((t) => [t.txid, t]));
  return workspace;
}

/** The transaction as Core's verbose `getrawtransaction` returns it. */
export function coreReply(transaction: Transaction) {
  return {
    txid: transaction.txid,
    vin: transaction.vin,
    vout: transaction.vout,
    confirmations: transaction.status?.confirmations ?? 1_000,
    blockhash: blockHash(transaction.status?.blockHeight ?? 0),
  };
}
export const blockHash = (height: number) => (0xb000000 + height).toString(16).padStart(64, '0');
