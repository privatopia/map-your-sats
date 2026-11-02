import { HDKey } from '@scure/bip32';
import { bytesToHex } from '@noble/hashes/utils.js';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import type { Transaction } from '../../src/Core/ChainData';
import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import { deriveAddresses } from '../../src/Core/Workspace/Wallets/walletDerivation';
import type { Wallet } from '../../src/Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../src/Core/Workspace/workspace';

const id = (n: number) => n.toString(16).padStart(64, '0');
const uuid = (n: number) => `10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const externalAddress = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[1] = (n >> 8) & 0xff;
  bytes[2] = (n >> 16) & 0xff;
  bytes[3] = 9;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const scriptOf = (address: string) => bytesToHex(bitcoinAddress.toOutputScript(address));

/**
 * Synthetic multi-wallet workspace shaped like a large personal import: `walletCount` wallets
 * from distinct synthetic seeds with gap-20 address sets (`receive` and `change` addresses per
 * branch, all but the last 20 used), `transactionCount` transactions with matching address
 * histories, current coin observations, 50 counterparties and a KYC tag. Deterministic; the
 * seeds are synthetic and hold no funds.
 */
export function multiWalletWorkspace(
  walletCount: number,
  transactionCount: number,
  receive = 60,
  change = 40,
): Workspace {
  let seed = 7;
  const random = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31), seed / 2 ** 31);
  const wallets: Wallet[] = [];
  const own: { address: string; hex: string }[] = [];
  for (let w = 0; w < walletCount; w++) {
    const bytes = new Uint8Array(32);
    bytes[0] = w + 1;
    bytes[1] = 99;
    const key = HDKey.fromMasterSeed(bytes).derive("m/84'/0'/0'").publicExtendedKey;
    const addresses = [
      ...deriveAddresses(key, 'mainnet', 'p2wpkh', 0, 0, receive),
      ...deriveAddresses(key, 'mainnet', 'p2wpkh', 1, 0, change),
    ];
    wallets.push({
      id: uuid(w + 1),
      name: `Wallet ${w + 1}`,
      key,
      color: '#336699',
      scriptType: 'p2wpkh',
      addresses: addresses.map((address) => ({ ...address, history: [] })),
      scannedAt: '2026-10-01T00:00:00.000Z',
      scanComplete: true,
      scanGap: 20,
      scanLimit: 200,
    });
    for (const address of addresses)
      if (address.index < (address.branch === 0 ? receive : change) - 20)
        own.push({ address: address.address, hex: scriptOf(address.address) });
  }
  const histories = new Map<string, { tx_hash: string; height: number }[]>();
  const record = (address: string, txid: string, height: number) =>
    histories.set(address, [...(histories.get(address) ?? []), { tx_hash: txid, height }]);
  const pick = () => own[Math.floor(random() * own.length)];
  const transactions: Transaction[] = [];
  const unspent: { txid: string; vout: number; value: number; address: string }[] = [];
  const inflows = Math.floor(transactionCount * 0.3);
  for (let n = 1; n <= transactionCount; n++) {
    const txid = id(n);
    const height = 800_000 + n;
    const status = {
      kind: 'confirmed' as const,
      blockHeight: height,
      confirmations: 1000,
      blocktime: 1_700_000_000 + n * 600,
    };
    if (n <= inflows || unspent.length < 3) {
      const value = Number((0.01 + random()).toFixed(8));
      const target = pick();
      const source = externalAddress(50_000 + n);
      transactions.push({
        txid,
        vsize: 141,
        status,
        vin: [
          {
            txid: id(1_000_000 + n),
            vout: 0,
            prevout: {
              value: value + 0.001,
              scriptPubKey: { hex: scriptOf(source), address: source },
            },
          },
        ],
        vout: [{ n: 0, value, scriptPubKey: { hex: target.hex, address: target.address } }],
      });
      record(target.address, txid, height);
      unspent.push({ txid, vout: 0, value, address: target.address });
      continue;
    }
    const inputs = unspent.splice(
      Math.floor(random() * (unspent.length - 3)),
      1 + Math.floor(random() * 3),
    );
    const total = inputs.reduce((sum, input) => sum + input.value, 0);
    const changeTarget = pick();
    const vout = [
      {
        n: 0,
        value: Number((total * 0.6).toFixed(8)),
        scriptPubKey: { hex: changeTarget.hex, address: changeTarget.address },
      },
    ];
    if (random() < 0.6) {
      const external = externalAddress(200_000 + n);
      vout.push({
        n: 1,
        value: Number((total * 0.39).toFixed(8)),
        scriptPubKey: { hex: scriptOf(external), address: external },
      });
    }
    transactions.push({
      txid,
      vsize: 200,
      status,
      vin: inputs.map((input) => ({ txid: input.txid, vout: input.vout })),
      vout,
    });
    for (const input of inputs) record(input.address, txid, height);
    record(changeTarget.address, txid, height);
    unspent.push({ txid, vout: 0, value: vout[0].value, address: changeTarget.address });
  }
  for (const wallet of wallets)
    for (const address of wallet.addresses) address.history = histories.get(address.address) ?? [];
  const workspace = createWorkspace('Public multi-wallet performance fixture', 'mainnet');
  workspace.wallets.definitions = wallets;
  workspace.chainData.transactions = Object.fromEntries(transactions.map((tx) => [tx.txid, tx]));
  const unspentByAddress = new Map<string, typeof unspent>();
  for (const output of unspent)
    unspentByAddress.set(output.address, [...(unspentByAddress.get(output.address) ?? []), output]);
  workspace.chainData.addressUtxos = {};
  for (const wallet of wallets)
    for (const address of wallet.addresses)
      if (address.history?.length)
        workspace.chainData.addressUtxos[address.address] = {
          network: 'mainnet',
          checkedAt: '2026-10-01T00:00:00.000Z',
          utxos: (unspentByAddress.get(address.address) ?? []).map((output) => ({
            txid: output.txid,
            vout: output.vout,
            valueSats: Math.round(output.value * 1e8),
            height: 800_000 + Number.parseInt(output.txid, 16),
          })),
        };
  const definitions = Array.from({ length: 50 }, (_, index) => ({ id: uuid(5000 + index) }));
  const links: NonNullable<Workspace['counterparties']>['links'] = [];
  const kyc: string[] = [];
  const walletOf = new Map(
    wallets.flatMap((wallet) => wallet.addresses.map((address) => [address.address, wallet.id])),
  );
  transactions.slice(0, inflows).forEach((transaction, index) => {
    const walletId = walletOf.get(transaction.vout[0].scriptPubKey.address!)!;
    if (index % 2 === 0)
      links.push({
        kind: 'wallet-transaction',
        walletId,
        transactionId: transaction.txid,
        direction: 'received',
        walletOutputIds: [`out:${transaction.txid}:0`],
        counterpartyId: definitions[index % 50].id,
      });
    if (index % 3 === 0) kyc.push(`tx:${transaction.txid}`);
  });
  workspace.counterparties = { definitions, links };
  for (const party of definitions)
    workspace.annotations.entities[`party:${party.id}`] = {
      label: `Party ${party.id.slice(-4)}`,
      note: '',
      icon: '',
      bookmarked: false,
    };
  workspace.annotations.tags = [{ id: uuid(9000), name: 'KYC', color: '#22aa66', nodeIds: kyc }];
  return workspace;
}
