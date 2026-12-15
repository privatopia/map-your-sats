import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it, vi } from 'vitest';
import { addressToScriptHash, type TxOutput } from '../../Bitcoin';
import * as chainData from '../../ChainData';
import type { Transaction } from '../../ChainData';
import { createWorkspace } from '../createWorkspace';
import { saveCounterparty } from '../Counterparties/counterparties';
import type { Wallet } from '../Wallets/wallets';
import { importLightningEntries, lightningTransactionSuggestions } from './ledger';

vi.mock('../../ChainData', async (original) => {
  const actual = await original<typeof import('../../ChainData')>();
  return { ...actual, indexPreviousOutputs: vi.fn(actual.indexPreviousOutputs) };
});

const txid = (n: number) => n.toString(16).padStart(64, '0');
const ACCOUNT = '40000000-0000-4000-8000-000000000001';
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[1] = n >> 8;
  bytes[2] = 23;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const output = (n: number, address: number, sats: number): TxOutput => ({
  n,
  value: sats / 1e8,
  scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(address))) },
});
const WALLET: Wallet = {
  id: '40000000-0000-4000-8000-000000000002',
  name: 'Hot',
  key: '',
  color: '#336699',
  scriptType: 'p2wpkh',
  addresses: [{ address: addressOf(1), index: 0 }].map(({ address, index }) => ({
    address,
    scripthash: addressToScriptHash(address, 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
};

describe('Lightning transaction suggestions on a node with many channels', () => {
  it('indexes the loaded transactions once, not once per channel', () => {
    const CHANNELS = 20;
    let workspace = createWorkspace('Node', 'mainnet');
    workspace.wallets.definitions = [WALLET];
    const funding: Transaction = {
      txid: txid(1),
      vin: [
        {
          txid: txid(999),
          vout: 0,
          prevout: { value: 1, scriptPubKey: output(0, 900, 1e8).scriptPubKey },
        },
      ],
      vout: [output(0, 1, 50_000_000)],
      status: { kind: 'confirmed', blockHeight: 100, blocktime: 1_780_000_000 },
    };
    const opens: Transaction[] = Array.from({ length: CHANNELS }, (_, index) => ({
      txid: txid(10 + index),
      vin: [{ txid: txid(1), vout: 0 }],
      vout: [output(0, 500 + index, 1_000_000)],
      status: { kind: 'confirmed', blockHeight: 101 + index, blocktime: 1_780_000_600 + index },
    }));
    workspace.chainData.transactions = Object.fromEntries(
      [funding, ...opens].map((transaction) => [transaction.txid, transaction]),
    );
    workspace = saveCounterparty(workspace, { id: ACCOUNT, name: 'Node' });
    workspace = importLightningEntries(
      workspace,
      ACCOUNT,
      opens.map((transaction, index) => ({
        id: `open-${index}`,
        time: new Date((1_780_000_600 + index) * 1000).toISOString(),
        msat: 1_000_000_000,
        feeMsat: 0,
        kind: 'channel-open' as const,
        txid: transaction.txid,
      })),
    ).workspace;
    vi.mocked(chainData.indexPreviousOutputs).mockClear();
    const suggestions = lightningTransactionSuggestions(workspace);
    expect(suggestions).toHaveLength(CHANNELS);
    expect(chainData.indexPreviousOutputs).toHaveBeenCalledTimes(1);
  });
});
