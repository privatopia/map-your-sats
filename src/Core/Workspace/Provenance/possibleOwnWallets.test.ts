import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../Bitcoin';
import type { Transaction } from '../../ChainData';
import { createWorkspace } from '../createWorkspace';
import { saveCounterparty } from '../Counterparties/counterparties';
import { decideOwnWallet, removeOwnWalletDecision } from '../Annotations/ownWallets';
import type { Wallet } from '../Wallets/wallets';
import type { Workspace } from '../workspace';
import { provenancePerformanceWorkspace } from '../../../../tests/fixtures/provenance-performance';
import { findPossibleOwnWallets, OWN_WALLET_SCORE } from './possibleOwnWallets';
import { computeProvenance } from './provenance';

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
const tx = (n: number, vin: TxInput[], vout: TxOutput[], height: number): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: height },
});
function wallet(n: number, name: string, addresses: number[]): Wallet {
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

const W1 = wallet(1, 'Savings', [1, 2]);
const W2 = wallet(2, 'Spending', [3, 4]);
const W3 = wallet(3, 'Cold', [5]);
const EXCHANGE = uuid(101);
const X = 70;

function workspaceWith(transactions: Transaction[]): Workspace {
  const workspace = createWorkspace('Possible own wallets', 'mainnet');
  workspace.wallets.definitions = [W1, W2, W3];
  workspace.chainData.transactions = Object.fromEntries(transactions.map((t) => [t.txid, t]));
  return workspace;
}

/** T1 buys 1 BTC into Savings from an exchange. */
const T1 = tx(1, [attached(id(901), 61, 1.0001)], [output(0, 1, 1)], 100);

/** Savings pays an outside address X with change, X forwards everything to Spending. */
function oneHop(paid = 0.37123456, height = 102) {
  return [
    T1,
    tx(2, [spend(id(1), 0)], [output(0, X, paid), output(1, 2, 0.99 - paid)], 101),
    tx(3, [spend(id(2), 0)], [output(0, 3, paid - 0.0001)], height),
  ];
}

describe('findPossibleOwnWallets', () => {
  it('finds a transfer through one outside address and explains its score', () => {
    const result = findPossibleOwnWallets(workspaceWith(oneHop()));
    expect(result.clusters).toHaveLength(1);
    const [cluster] = result.clusters;
    expect(cluster.addresses).toEqual([addressOf(X)]);
    expect(cluster.id).toBe(addressOf(X));
    expect(cluster.paths).toEqual([
      expect.objectContaining({
        transactionIds: [id(2), id(3)],
        sourceWalletIds: [W1.id],
        destinationWalletIds: [W2.id],
        mixed: false,
      }),
    ]);
    expect(cluster.factors.map((factor) => factor.id)).toEqual([
      'traced-inputs',
      'forwarded',
      'same-script-type',
      'fast',
    ]);
    expect(cluster.logOdds).toBeCloseTo(OWN_WALLET_SCORE.prior + 2 + 1.5 + 0.5 + 0.5);
    expect(cluster.score).toBeGreaterThan(0.85);
    expect(result.byTransaction.get(id(2))).toBe(cluster);
    expect(result.byTransaction.get(id(3))).toBe(cluster);
    expect(result.byTransaction.has(id(1))).toBe(false);
  });

  it('follows up to three outside addresses and groups them into one cluster', () => {
    const chain = (hops: number) => {
      const transactions = [T1, tx(2, [spend(id(1), 0)], [output(0, X, 0.9)], 101)];
      for (let hop = 1; hop < hops; hop++)
        transactions.push(
          tx(2 + hop, [spend(id(1 + hop), 0)], [output(0, X + hop, 0.9 - hop * 0.001)], 101 + hop),
        );
      transactions.push(
        tx(2 + hops, [spend(id(1 + hops), 0)], [output(0, 5, 0.9 - hops * 0.001)], 101 + hops),
      );
      return transactions;
    };
    const three = findPossibleOwnWallets(workspaceWith(chain(3)));
    expect(three.clusters).toHaveLength(1);
    expect(three.clusters[0].addresses).toEqual(
      [addressOf(X), addressOf(X + 1), addressOf(X + 2)].sort(),
    );
    expect(three.clusters[0].paths[0].transactionIds).toEqual([id(2), id(3), id(4), id(5)]);
    expect(three.clusters[0].destinationWalletIds).toEqual([W3.id]);
    expect(findPossibleOwnWallets(workspaceWith(chain(4))).clusters).toEqual([]);
  });

  it('keeps a path joined by an outside input as a mixed, low-scoring suggestion', () => {
    const [t1, t2] = oneHop();
    const joined = tx(3, [spend(id(2), 0), attached(id(903), 62, 0.2)], [output(0, 3, 0.57)], 102);
    const [cluster] = findPossibleOwnWallets(workspaceWith([t1, t2, joined])).clusters;
    expect(cluster.mixed).toBe(true);
    expect(cluster.paths[0].mixed).toBe(true);
    expect(cluster.factors.map((factor) => factor.id)).toContain('outside-input');
    expect(cluster.factors.map((factor) => factor.id)).not.toContain('traced-inputs');
    expect(cluster.score).toBeLessThan(0.5);
  });

  it('stops at a CoinJoin and at transactions past the input and output limits', () => {
    const [t1, t2] = oneHop(0.25);
    const coinJoin = tx(
      3,
      [
        spend(id(2), 0),
        ...Array.from({ length: 5 }, (_, i) => attached(id(910 + i), 80 + i, 0.2501)),
      ],
      [
        output(0, 3, 0.2),
        ...Array.from({ length: 5 }, (_, i) => output(1 + i, 90 + i, 0.2)),
        output(6, 4, 0.0499),
      ],
      102,
    );
    expect(findPossibleOwnWallets(workspaceWith([t1, t2, coinJoin])).clusters).toEqual([]);
    const wide = tx(
      3,
      [spend(id(2), 0)],
      Array.from({ length: 11 }, (_, i) => output(i, i ? 100 + i : 3, 0.02)),
      102,
    );
    expect(findPossibleOwnWallets(workspaceWith([t1, t2, wide])).clusters).toEqual([]);
  });

  it('lowers the score when a round amount was paid to the outside address', () => {
    const [plain] = findPossibleOwnWallets(workspaceWith(oneHop(0.37123456))).clusters;
    const [round] = findPossibleOwnWallets(workspaceWith(oneHop(0.5))).clusters;
    expect(round.factors.map((factor) => factor.id)).toContain('round-amount');
    expect(round.logOdds).toBeCloseTo(plain.logOdds + OWN_WALLET_SCORE['round-amount']);
    // Forwarded in full, a round payment stays a moderate suggestion.
    expect(round.score).toBeGreaterThan(0.5);
    expect(round.score).toBeLessThan(0.8);
    // A slow forward loses the speed factor too.
    const [slow] = findPossibleOwnWallets(workspaceWith(oneHop(0.37123456, 500))).clusters;
    expect(slow.factors.map((factor) => factor.id)).not.toContain('fast');
  });

  it('groups co-spent outside addresses and keeps a rejected cluster rejected', () => {
    const transactions = [
      T1,
      tx(2, [spend(id(1), 0)], [output(0, X, 0.3), output(1, X + 1, 0.3), output(2, 2, 0.39)], 101),
      tx(3, [spend(id(2), 0), spend(id(2), 1)], [output(0, 3, 0.5999)], 102),
    ];
    const workspace = workspaceWith(transactions);
    const [cluster] = findPossibleOwnWallets(workspace).clusters;
    expect(cluster.addresses).toEqual([addressOf(X), addressOf(X + 1)].sort());
    const rejected = decideOwnWallet(workspace, {
      addresses: cluster.addresses,
      status: 'rejected',
    });
    expect(findPossibleOwnWallets(rejected).clusters).toEqual([]);
    // Re-detection after more history is loaded still honours the rejection.
    rejected.chainData.transactions[id(4)] = tx(
      4,
      [spend(id(3), 0)],
      [output(0, X + 1, 0.2), output(1, 4, 0.3998)],
      103,
    );
    rejected.chainData.transactions[id(5)] = tx(5, [spend(id(4), 0)], [output(0, 5, 0.1999)], 104);
    expect(findPossibleOwnWallets(rejected).clusters).toEqual([]);
    expect(
      findPossibleOwnWallets(removeOwnWalletDecision(rejected, cluster.id)).clusters,
    ).toHaveLength(1);
  });

  it('rates an exchange batch payout from a deposit address low', () => {
    // Savings deposits to an exchange address, which pays Cold among four other customers.
    const deposit = tx(2, [spend(id(1), 0)], [output(0, X, 0.4321), output(1, 2, 0.5)], 101);
    const payouts = [
      output(0, 5, 0.2),
      ...[0.04, 0.05, 0.06, 0.07].map((btc, i) => output(1 + i, 81 + i, btc)),
      output(5, 61, 0.0121),
    ];
    const [cluster] = findPossibleOwnWallets(
      workspaceWith([T1, deposit, tx(3, [spend(id(2), 0)], payouts, 103)]),
    ).clusters;
    const ids = cluster.factors.map((factor) => factor.id);
    expect(ids).toContain('outside-output');
    expect(ids).not.toContain('traced-inputs');
    expect(ids).not.toContain('forwarded');
    expect(cluster.score).toBeLessThan(0.1);
    // Other customers' inputs that are not loaded lower it a little more.
    const [unknown] = findPossibleOwnWallets(
      workspaceWith([
        T1,
        deposit,
        tx(3, [spend(id(2), 0), spend(id(950), 3), spend(id(951), 1)], payouts, 103),
      ]),
    ).clusters;
    expect(unknown.factors.map((factor) => factor.id)).toContain('unknown-input');
    expect(unknown.logOdds).toBeCloseTo(cluster.logOdds + OWN_WALLET_SCORE['unknown-input']);
  });

  it('rates a payjoin and a partial refund low', () => {
    const payment = tx(2, [spend(id(1), 0)], [output(0, X, 0.3123), output(1, 2, 0.68)], 101);
    // The merchant spends the coin it was paid together with the wallet's change.
    const payjoin = tx(
      3,
      [spend(id(2), 1), spend(id(2), 0)],
      [output(0, X + 1, 0.5123), output(1, 3, 0.47)],
      102,
    );
    const [joined] = findPossibleOwnWallets(workspaceWith([T1, payment, payjoin])).clusters;
    expect(joined.factors.map((factor) => factor.id)).toContain('payjoin-like');
    expect(joined.score).toBeLessThan(0.1);
    // The merchant refunds part of the payment and keeps the rest.
    const refund = tx(3, [spend(id(2), 0)], [output(0, 3, 0.1), output(1, X + 1, 0.2113)], 102);
    const [refunded] = findPossibleOwnWallets(workspaceWith([T1, payment, refund])).clusters;
    expect(refunded.factors.map((factor) => factor.id)).toContain('outside-output');
    expect(refunded.score).toBeLessThan(0.1);
  });

  it('does not merge unrelated recipients through a shared downstream address', () => {
    const transactions = [
      T1,
      tx(2, [spend(id(1), 0)], [output(0, 65, 0.3123), output(1, 2, 0.68)], 101), // pays Alice
      tx(3, [spend(id(2), 1)], [output(0, 75, 0.2234), output(1, 4, 0.45)], 102), // pays Bob
      tx(4, [spend(id(2), 0)], [output(0, 90, 0.3113)], 103), // Alice pays a service
      tx(5, [spend(id(3), 0)], [output(0, 90, 0.2224)], 103), // Bob pays the same address
      tx(6, [spend(id(4), 0), spend(id(5), 0)], [output(0, 5, 0.5)], 104), // service pays Cold
    ];
    const workspace = workspaceWith(transactions);
    const { clusters } = findPossibleOwnWallets(workspace);
    expect(clusters.map((cluster) => cluster.addresses)).toEqual(
      expect.arrayContaining([[addressOf(65)], [addressOf(75)]]),
    );
    expect(clusters).toHaveLength(2);
    for (const cluster of clusters) {
      expect(cluster.paths[0].hops.map((hop) => hop.address)).toContain(addressOf(90));
      expect(cluster.mixed).toBe(true);
      expect(cluster.score).toBeLessThan(0.5);
    }
    // A decision recorded over the former merged cluster still covers both suggestions.
    const merged = [addressOf(65), addressOf(75), addressOf(90)];
    for (const status of ['rejected', 'confirmed'] as const)
      expect(
        findPossibleOwnWallets(decideOwnWallet(workspace, { addresses: merged, status })).clusters,
      ).toEqual([]);
    // Rejecting one suggestion leaves the other; rejecting both keeps two decisions apart.
    const once = decideOwnWallet(workspace, {
      addresses: clusters[0].addresses,
      status: 'rejected',
    });
    expect(findPossibleOwnWallets(once).clusters.map((cluster) => cluster.id)).toEqual([
      clusters[1].id,
    ]);
    const twice = decideOwnWallet(once, { addresses: clusters[1].addresses, status: 'rejected' });
    expect(twice.annotations.ownWallets?.map((decision) => decision.id).sort()).toEqual(
      [addressOf(65), addressOf(75)].sort(),
    );
    // Co-spent recipients still form one cluster through their shared address.
    const coSpent = workspaceWith([
      ...transactions.slice(0, 3),
      tx(4, [spend(id(2), 0), spend(id(3), 0)], [output(0, 90, 0.5347)], 103),
      tx(5, [spend(id(4), 0)], [output(0, 5, 0.5346)], 104),
    ]);
    expect(findPossibleOwnWallets(coSpent).clusters.map((cluster) => cluster.addresses)).toEqual([
      [addressOf(65), addressOf(75), addressOf(90)].sort(),
    ]);
  });

  it('ignores outside addresses that never lead back to a wallet', () => {
    const transactions = [
      T1,
      tx(2, [spend(id(1), 0)], [output(0, X, 0.3), output(1, 2, 0.69)], 101),
      tx(3, [spend(id(2), 0)], [output(0, X + 5, 0.2999)], 102),
    ];
    expect(findPossibleOwnWallets(workspaceWith(transactions)).clusters).toEqual([]);
  });
});

describe('provenance with a confirmed possible own wallet', () => {
  function labelled(transactions: Transaction[]) {
    return saveCounterparty(
      workspaceWith(transactions),
      { id: EXCHANGE, name: 'Exchange' },
      {
        kind: 'wallet-transaction',
        walletId: W1.id,
        transactionId: id(1),
        direction: 'received',
        walletOutputIds: [`out:${id(1)}:0`],
      },
    );
  }

  it('turns the transfer internal, clears its worklist rows and carries the labels', () => {
    const workspace = labelled(oneHop());
    const before = computeProvenance(workspace);
    expect(before.transactions.get(id(2))?.kind).toBe('outflow');
    expect(before.worklists.outflows.map((row) => row.transactionId)).toEqual([id(2)]);
    expect(before.worklists.inflows.map((row) => row.transactionId)).toContain(id(3));
    expect(before.outputs.get(`out:${id(3)}:0`)?.sourceIds).toEqual([`unlabeled:${id(3)}:0`]);

    // An unconfirmed suggestion changes nothing.
    const [cluster] = findPossibleOwnWallets(workspace).clusters;
    expect(computeProvenance(workspace).worklists).toEqual(before.worklists);

    const confirmed = decideOwnWallet(workspace, {
      addresses: cluster.addresses,
      status: 'confirmed',
      name: 'Old phone',
    });
    const after = computeProvenance(confirmed);
    expect(after.transactions.get(id(2))?.kind).toBe('internal');
    expect(after.transactions.get(id(3))?.kind).toBe('internal');
    expect(after.worklists.outflows).toEqual([]);
    // The purchase itself still lacks a KYC classification; the transfer no longer asks for a sender.
    expect(after.worklists.inflows.map((row) => row.transactionId)).toEqual([id(1)]);
    expect(after.outputs.get(`out:${id(3)}:0`)?.sourceIds).toEqual([`party:${EXCHANGE}`]);
    expect(after.outputs.get(`out:${id(2)}:0`)?.walletIds).toEqual([`unknown:${cluster.id}`]);
    // The confirmed addresses count as own, so the cluster is no longer a suggestion.
    expect(findPossibleOwnWallets(confirmed).clusters).toEqual([]);
  });

  it('never offers a confirmed unknown wallet as a counterparty subject', () => {
    const [t1, t2, t3] = oneHop();
    const inbound = tx(4, [attached(id(904), 63, 0.11)], [output(0, X, 0.1)], 103);
    const workspace = decideOwnWallet(labelled([t1, t2, t3, inbound]), {
      addresses: [addressOf(X)],
      status: 'confirmed',
    });
    const row = computeProvenance(workspace).worklists.inflows.find(
      (item) => item.transactionId === id(4),
    );
    expect(row?.walletIds).toEqual([`unknown:${addressOf(X)}`]);
    expect(row?.subjects).toEqual([]);
  });
});

describe('findPossibleOwnWallets performance', () => {
  it('scans 30 wallets and 5,000 transactions within an interactive budget', () => {
    const workspace = provenancePerformanceWorkspace(5000);
    // Forward some of the fixture's payments back into a wallet through one or two hops.
    const transactions = { ...workspace.chainData.transactions };
    let next = 200_000;
    let added = 0;
    for (const transaction of Object.values(workspace.chainData.transactions)) {
      const payment = transaction.vout[1];
      if (!payment || added >= 200) continue;
      const first = id(next++);
      const value = Number((payment.value - 0.0001).toFixed(8));
      transactions[first] = {
        txid: first,
        vin: [{ txid: transaction.txid, vout: 1 }],
        vout: [{ n: 0, value, scriptPubKey: { hex: scriptOf(added % 2 ? 1000 + added : 70_000) } }],
        status: transaction.status,
      };
      if (added % 2 === 0) {
        const second = id(next++);
        transactions[second] = {
          txid: second,
          vin: [{ txid: first, vout: 0 }],
          vout: [
            {
              n: 0,
              value: Number((value - 0.0001).toFixed(8)),
              scriptPubKey: { hex: scriptOf(1001) },
            },
          ],
          status: transaction.status,
        };
      }
      added++;
    }
    const extended = { ...workspace, chainData: { ...workspace.chainData, transactions } };
    findPossibleOwnWallets(extended); // warm up the JIT
    const started = performance.now();
    const result = findPossibleOwnWallets(extended);
    const elapsed = performance.now() - started;
    console.info(
      `findPossibleOwnWallets: ${Object.keys(transactions).length} transactions, ${result.clusters.length} clusters in ${elapsed.toFixed(0)} ms`,
    );
    expect(result.clusters.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1000);
  });
});
