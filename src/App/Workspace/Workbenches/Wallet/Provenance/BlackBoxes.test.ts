import { describe, expect, it } from 'vitest';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash, type TxOutput } from '../../../../../Core/Bitcoin';
import type { Transaction } from '../../../../../Core/ChainData';
import { createWorkspace } from '../../../../../Core/Workspace/createWorkspace';
import { computeProvenance } from '../../../../../Core/Workspace/Provenance/provenance';
import type { Wallet } from '../../../../../Core/Workspace/Wallets/wallets';
import { saveCounterparty } from '../../../../../Core/Workspace/Counterparties/counterparties';
import { assignableTransactions, assignedTransaction } from './BlackBoxes';

const id = (n: number) => n.toString(16).padStart(64, '0');
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n;
  bytes[2] = 11;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const out = (n: number, address: number, btc: number): TxOutput => ({
  n,
  value: btc,
  scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(address))) },
});
const tx = (n: number, vin: Transaction['vin'], vout: TxOutput[]): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: 800_000 + n, blocktime: 1_700_000_000 + n * 600 },
});
const HOT: Wallet = {
  id: '10000000-0000-4000-8000-000000000002',
  name: 'Hot',
  key: '',
  color: '#336699',
  scriptType: 'p2wpkh',
  addresses: [1, 2].map((address, index) => ({
    address: addressOf(address),
    scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
};
const ACCOUNT = '20000000-0000-4000-8000-000000000003';

describe('transactions to assign to an account', () => {
  it('shows a payment with a confidential output of unknown amount as unknown, not as zero', () => {
    const workspace = createWorkspace('Assign', 'mainnet');
    workspace.wallets.definitions = [HOT];
    workspace.chainData.transactions = Object.fromEntries(
      [
        tx(
          1,
          [
            {
              txid: id(900),
              vout: 0,
              prevout: { value: 1.1, scriptPubKey: out(0, 90, 1).scriptPubKey },
            },
          ],
          [out(0, 1, 1)],
        ),
        tx(2, [{ txid: id(1), vout: 0 }], [out(0, 60, 0.4), out(1, 2, 0.5999)]),
      ].map((transaction) => [transaction.txid, transaction]),
    );
    const result = computeProvenance(workspace);
    const known = assignableTransactions({ workspace, result }, ACCOUNT, 'sent');
    expect(known).toEqual([expect.objectContaining({ txid: id(2), sats: 40_000_000 })]);

    // Provenance reports a confidential Liquid payment it cannot see as value 0 with a marker.
    const payment = result.transactions.get(id(2))!;
    (result.transactions as Map<string, typeof payment>).set(id(2), {
      ...payment,
      externalOutputs: payment.externalOutputs.map((entry) => ({
        ...entry,
        valueSats: 0,
        valueUnknown: true as const,
      })),
    });
    const hidden = assignableTransactions({ workspace, result }, ACCOUNT, 'sent');
    expect(hidden).toEqual([expect.objectContaining({ txid: id(2) })]);
    expect(hidden[0].sats).toBeUndefined();
  });
  it('offers no Liquid transaction and never reports an assignment that changed nothing', () => {
    let workspace = createWorkspace('Assign', 'mainnet');
    workspace.wallets.definitions = [HOT];
    workspace.chainData.transactions = Object.fromEntries(
      [
        tx(
          1,
          [
            {
              txid: id(900),
              vout: 0,
              prevout: { value: 1.1, scriptPubKey: out(0, 90, 1).scriptPubKey },
            },
          ],
          [out(0, 1, 1)],
        ),
        tx(2, [{ txid: id(1), vout: 0 }], [out(0, 60, 0.4), out(1, 2, 0.5999)]),
      ].map((transaction) => [transaction.txid, transaction]),
    );
    workspace = saveCounterparty(workspace, { id: ACCOUNT, name: 'Node' });
    const result = computeProvenance(workspace);
    const payment = result.transactions.get(id(2))!;
    // The same payment as a Liquid transaction: assigning it would change nothing.
    (result.transactions as Map<string, typeof payment>).set(id(3), {
      ...payment,
      transactionId: id(3),
      chain: 'liquid',
    });
    expect(
      assignableTransactions({ workspace, result }, ACCOUNT, 'sent').map((row) => row.txid),
    ).toEqual([id(2)]);
    expect(assignedTransaction(workspace, ACCOUNT, id(3), 'sent')).toBeUndefined();
    const assigned = assignedTransaction(workspace, ACCOUNT, id(2), 'sent');
    expect(assigned?.counterparties?.links).toHaveLength(1);
    // Assigning it again changes nothing either.
    expect(assignedTransaction(assigned!, ACCOUNT, id(2), 'sent')).toBeUndefined();
  });
});
