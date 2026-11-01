import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash } from '../../src/Core/Bitcoin';
import type { Transaction } from '../../src/Core/ChainData';
import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import type { Wallet } from '../../src/Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../src/Core/Workspace/workspace';

const id = (n: number) => n.toString(16).padStart(64, '0');
const uuid = (n: number) => `10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[1] = (n >> 8) & 0xff;
  bytes[2] = 7;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const scriptOf = (n: number) => bytesToHex(bitcoinAddress.toOutputScript(addressOf(n)));

/**
 * Synthetic multi-wallet history: 30 wallets of 20 addresses, 1,000 inflows (half with a
 * sender, a third classified) followed by consolidations and payments up to `count`
 * transactions. Deterministic; addresses are synthetic and hold no real funds.
 */
export function provenancePerformanceWorkspace(count = 5000): Workspace {
  let seed = 42;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const wallets: Wallet[] = Array.from({ length: 30 }, (_, w) => ({
    id: uuid(w + 1),
    name: `Wallet ${w + 1}`,
    key: '',
    color: '#336699',
    scriptType: 'p2wpkh',
    addresses: Array.from({ length: 20 }, (_, a) => {
      const address = addressOf(1000 + w * 20 + a);
      return {
        address,
        scripthash: addressToScriptHash(address, 'mainnet'),
        path: `account/0/${a}`,
        branch: 0 as const,
        index: a,
      };
    }),
  }));
  const ownAddress = () => 1000 + Math.floor(random() * 600);
  const transactions: Transaction[] = [];
  const unspent: { txid: string; vout: number; value: number }[] = [];
  const links: NonNullable<Workspace['counterparties']>['links'] = [];
  const definitions = Array.from({ length: 50 }, (_, i) => ({ id: uuid(5000 + i) }));
  const tags: { name: string; ids: string[] }[] = [
    { name: 'KYC', ids: [] },
    { name: 'noKYC', ids: [] },
  ];
  const status = (n: number) => ({
    kind: 'confirmed' as const,
    blockHeight: 100_000 + n,
    blocktime: 1_600_000_000 + n * 600,
  });
  for (let n = 1; n <= count; n++) {
    const txid = id(n);
    if (n <= 1000 || unspent.length < 3) {
      const value = Number((0.01 + random()).toFixed(8));
      const address = ownAddress();
      transactions.push({
        txid,
        vin: [
          {
            txid: id(100_000 + n),
            vout: 0,
            prevout: { value: value + 0.001, scriptPubKey: { hex: scriptOf(50_000 + n) } },
          },
        ],
        vout: [{ n: 0, value, scriptPubKey: { hex: scriptOf(address) } }],
        status: status(n),
      });
      unspent.push({ txid, vout: 0, value });
      if (n % 2 === 0)
        links.push({
          kind: 'wallet-transaction',
          walletId: wallets[Math.floor((address - 1000) / 20)].id,
          transactionId: txid,
          direction: 'received',
          walletOutputIds: [`out:${txid}:0`],
          counterpartyId: definitions[n % definitions.length].id,
        });
      if (n % 3 === 0) tags[n % 2].ids.push(`tx:${txid}`);
      continue;
    }
    const inputs = unspent.splice(
      Math.floor(random() * (unspent.length - 3)),
      1 + Math.floor(random() * 3),
    );
    const total = inputs.reduce((sum, input) => sum + input.value, 0);
    const change = Number((total * 0.6).toFixed(8));
    const vout = [{ n: 0, value: change, scriptPubKey: { hex: scriptOf(ownAddress()) } }];
    if (random() < 0.5)
      vout.push({
        n: 1,
        value: Number((total * 0.39).toFixed(8)),
        scriptPubKey: { hex: scriptOf(90_000 + n) },
      });
    transactions.push({
      txid,
      vin: inputs.map((input) => ({ txid: input.txid, vout: input.vout })),
      vout,
      status: status(n),
    });
    unspent.push({ txid, vout: 0, value: change });
  }
  const workspace = createWorkspace('Synthetic provenance performance fixture', 'mainnet');
  workspace.wallets.definitions = wallets;
  workspace.chainData.transactions = Object.fromEntries(transactions.map((t) => [t.txid, t]));
  workspace.counterparties = { definitions, links };
  for (const party of definitions)
    workspace.annotations.entities[`party:${party.id}`] = {
      label: `Party ${party.id.slice(-4)}`,
      note: '',
      icon: '',
      bookmarked: false,
    };
  workspace.annotations.tags = tags.map((entry, i) => ({
    id: uuid(9000 + i),
    name: entry.name,
    color: '#22aa66',
    nodeIds: entry.ids,
  }));
  return workspace;
}
