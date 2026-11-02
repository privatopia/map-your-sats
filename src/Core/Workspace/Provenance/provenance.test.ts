import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { addressToScriptHash } from '../../Bitcoin';
import type { Transaction } from '../../ChainData';
import type { TxInput, TxOutput } from '../../Bitcoin';
import { createWorkspace } from '../createWorkspace';
import { outpointReference } from '../entityReferences';
import { applyBatchLabel, createBatchTag } from '../Annotations/batchMetadata';
import {
  assignCounterparty,
  saveCounterparty,
  setCounterpartySelection,
} from '../Counterparties/counterparties';
import { setCounterpartyRamp } from '../Counterparties/rampProfiles';
import { linkInflowToOutflows } from '../Annotations/bridges';
import { exportInheritedLabels } from './provenanceLabels';
import { walletTransactionCounterpartySubject } from '../Counterparties/walletCounterpartySubjects';
import type { Wallet } from '../Wallets/wallets';
import type { Workspace } from '../workspace';
import {
  MISSING_SOURCE_ID,
  PROVENANCE_TAG_CLASSES,
  classifyProvenanceTag,
  computeProvenance,
  listOutflowsFundedBy,
  transactionProvenanceStatus,
} from './provenance';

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
/** An input from an unloaded transaction whose prevout was observed with the spend. */
const attached = (txid: string, address: number, btc: number): TxInput => ({
  txid,
  vout: 0,
  prevout: { value: btc, scriptPubKey: { hex: scriptOf(address) } },
});
const spend = (txid: string, vout: number): TxInput => ({ txid, vout });
const tx = (n: number, vin: TxInput[], vout: TxOutput[], height?: number): Transaction => ({
  txid: id(n),
  vin,
  vout,
  ...(height === undefined ? {} : { status: { kind: 'confirmed' as const, blockHeight: height } }),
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
const W2 = wallet(2, 'Gifts', [3, 4]);
const W3 = wallet(3, 'Cold', [5]);
const COINBASE = uuid(101);
const PARENTS = uuid(102);
const SHOP = uuid(103);
const JOE = uuid(104);
const EXT = 60;
const COLORS = { kyc: '#5d83d4', noKyc: '#a4c977' };

function workspaceWith(transactions: Transaction[], wallets: Wallet[] = [W1, W2, W3]): Workspace {
  const workspace = createWorkspace('Provenance', 'mainnet');
  workspace.wallets.definitions = wallets;
  workspace.chainData.transactions = Object.fromEntries(transactions.map((t) => [t.txid, t]));
  return workspace;
}

const tag = (workspace: Workspace, name: string, ids: string[]) =>
  createBatchTag(workspace, { name, color: '#22aa66' }, ids);

function sender(workspace: Workspace, party: string, name: string, w: Wallet, txid: string) {
  const subject = walletTransactionCounterpartySubject(workspace, w, txid, 'received');
  return saveCounterparty(workspace, { id: party, name }, subject);
}

function recipient(
  workspace: Workspace,
  party: string,
  name: string,
  w: Wallet,
  txid: string,
  outputs?: string[],
) {
  const subject = walletTransactionCounterpartySubject(workspace, w, txid, 'sent')!;
  const saved = saveCounterparty(workspace, { id: party, name });
  return setCounterpartySelection(saved, party, subject, outputs ?? 'all');
}

/** T1 Coinbase->W1 (KYC), T2 Parents->W2 (noKYC), T3 W1->W3, T4 W3+W2->W1, T5 W1->Shop + change. */
const T1 = tx(1, [attached(id(901), EXT + 1, 1.1)], [output(0, 1, 1)], 100);
const T2 = tx(2, [attached(id(902), EXT + 2, 0.6)], [output(0, 3, 0.5)], 101);
const T3 = tx(3, [spend(id(1), 0)], [output(0, 5, 0.9)], 102);
const T4 = tx(4, [spend(id(3), 0), spend(id(2), 0)], [output(0, 2, 1.39)], 103);
const T5 = tx(5, [spend(id(4), 0)], [output(0, EXT, 1), output(1, 1, 0.38)], 104);
const out = (n: number, vout: number) => outpointReference(id(n), vout);

function labelledScenario() {
  // Deliberately insert out of order: the engine orders by height and spend edges.
  let workspace = workspaceWith([T5, T4, T3, T2, T1]);
  workspace = sender(workspace, COINBASE, 'Coinbase', W1, id(1));
  workspace = tag(workspace, 'KYC', [`tx:${id(1)}`]);
  workspace = sender(workspace, PARENTS, 'Parents', W2, id(2));
  workspace = tag(workspace, 'noKYC', [out(2, 0)]);
  workspace = recipient(workspace, SHOP, 'Shop', W1, id(5));
  return workspace;
}

describe('provenance tag classes', () => {
  it('recognizes KYC and noKYC spellings through one exported matcher set', () => {
    expect(Object.keys(PROVENANCE_TAG_CLASSES).sort()).toEqual(['kyc', 'noKyc']);
    for (const name of ['noKYC', 'no-kyc', 'No_KYC', 'no kyc', 'nonKYC', 'non-kyc'])
      expect(classifyProvenanceTag(name)).toBe('noKyc');
    expect(classifyProvenanceTag('KYC')).toBe('kyc');
    expect(classifyProvenanceTag('kyc-ish')).toBeUndefined();
    expect(classifyProvenanceTag('parents')).toBeUndefined();
  });
});

describe('computeProvenance', () => {
  it('derives an inflow source and KYC status from the assigned sender and a transaction tag', () => {
    const result = computeProvenance(labelledScenario());
    const t1 = result.transactions.get(id(1))!;
    expect(t1.kind).toBe('inflow');
    expect(t1.assignedSenderIds).toEqual([COINBASE]);
    const coin = result.outputs.get(out(1, 0))!;
    expect(coin.sourceIds).toEqual([`party:${COINBASE}`]);
    expect(coin.tags).toEqual(['KYC']);
    expect(coin.status).toBe('kyc');
    expect(coin.walletIds).toEqual([W1.id]);
    expect(result.sources.get(`party:${COINBASE}`)?.name).toBe('Coinbase');
  });

  it('classifies a noKYC gift from a tagged received output', () => {
    const result = computeProvenance(labelledScenario());
    expect(result.outputs.get(out(2, 0))).toMatchObject({
      sourceIds: [`party:${PARENTS}`],
      status: 'nokyc',
      unclassified: false,
    });
  });

  it('lets a cross-wallet transfer inherit sources and tags without labels', () => {
    const result = computeProvenance(labelledScenario());
    const t3 = result.transactions.get(id(3))!;
    expect(t3.kind).toBe('internal');
    expect(t3.inputWalletIds).toEqual([W1.id]);
    expect(t3.outputWalletIds).toEqual([W3.id]);
    expect(t3.senderSourceIds).toEqual([`party:${COINBASE}`]);
    expect(result.outputs.get(out(3, 0))).toMatchObject({
      sourceIds: [`party:${COINBASE}`],
      tags: ['KYC'],
      status: 'kyc',
      incomplete: false,
    });
  });

  it('marks a consolidation MIXED and reports one contamination event at the first mixing', () => {
    const result = computeProvenance(labelledScenario());
    const mixed = result.outputs.get(out(4, 0))!;
    expect(mixed.status).toBe('mixed');
    expect(mixed.sourceIds).toEqual([`party:${COINBASE}`, `party:${PARENTS}`]);
    expect(result.contaminationEvents).toHaveLength(1);
    expect(result.contaminationEvents[0]).toMatchObject({
      transactionId: id(4),
      walletIds: [W1.id, W2.id, W3.id].sort(),
      kycSourceIds: [`party:${COINBASE}`],
      noKycSourceIds: [`party:${PARENTS}`],
      kycInputIds: [out(3, 0)],
      noKycInputIds: [out(2, 0)],
    });
    // The mixed coin moving again (T5) does not repeat the event.
    expect(result.outputs.get(out(5, 1))?.status).toBe('mixed');
  });

  it('states the class of the coins a transaction received or spent', () => {
    const result = computeProvenance(labelledScenario());
    expect(transactionProvenanceStatus(result, id(1), 'received')).toBe('kyc');
    expect(transactionProvenanceStatus(result, id(1), 'sent')).toBeUndefined();
    // T4 spends a KYC and a noKYC coin together.
    expect(transactionProvenanceStatus(result, id(4), 'sent')).toBe('mixed');
    expect(transactionProvenanceStatus(result, id(4), 'received')).toBe('mixed');
    // A spent coin the result does not know adds an unknown part.
    const withoutInput = { ...result, outputs: new Map(result.outputs) };
    withoutInput.outputs.delete(out(2, 0));
    expect(transactionProvenanceStatus(withoutInput, id(4), 'sent')).toBe('kyc+unknown');
  });

  it('carries the funding set to change outputs and closes recipients over each source', () => {
    const result = computeProvenance(labelledScenario());
    const t5 = result.transactions.get(id(5))!;
    expect(t5.kind).toBe('outflow');
    expect(t5.recipientIds).toEqual([SHOP]);
    expect(t5.outputWalletIds).toEqual([W1.id]);
    expect(t5.externalOutputs[0]).toMatchObject({ outputId: out(5, 0), recipientIds: [SHOP] });
    expect(result.outputs.get(out(5, 1))?.sourceIds).toEqual([
      `party:${COINBASE}`,
      `party:${PARENTS}`,
    ]);
    expect(result.sources.get(`party:${COINBASE}`)?.reachedRecipientIds).toEqual([SHOP]);
    expect(result.sources.get(`party:${PARENTS}`)?.reachedRecipientIds).toEqual([SHOP]);
    expect(result.recipients.get(SHOP)).toMatchObject({
      name: 'Shop',
      sourceIds: [`party:${COINBASE}`, `party:${PARENTS}`],
    });
  });

  it('orders transactions by height with parents before children, whatever the stored order', () => {
    const result = computeProvenance(labelledScenario());
    expect([...result.transactions.keys()]).toEqual([1, 2, 3, 4, 5].map(id));
    // A missing height falls back to spend order: children never precede parents.
    const unordered = computeProvenance(
      workspaceWith([{ ...T3, status: { kind: 'confirmed', blockHeight: 1 } }, T1]),
    );
    expect([...unordered.transactions.keys()]).toEqual([id(1), id(3)]);
  });

  it('lists inflows without sender or classification and outflows without recipient, never internal transfers', () => {
    const result = computeProvenance(workspaceWith([T1, T2, T3, T4, T5]));
    expect(result.worklists.inflows.map((item) => item.transactionId)).toEqual([id(1), id(2)]);
    expect(result.worklists.inflows[0]).toMatchObject({
      missingSender: true,
      missingClassification: true,
      outputsMissingSender: [out(1, 0)],
      walletIds: [W1.id],
      valueSats: 100_000_000,
    });
    expect(result.worklists.inflows[0].subjects).toEqual([
      walletTransactionCounterpartySubject(workspaceWith([T1]), W1, id(1), 'received'),
    ]);
    expect(result.worklists.outflows).toHaveLength(1);
    expect(result.worklists.outflows[0]).toMatchObject({
      transactionId: id(5),
      outputIds: [out(5, 0)],
      collaborative: false,
      valueSats: 100_000_000,
    });
    expect(result.worklists.outflows[0].subjects).toEqual([
      walletTransactionCounterpartySubject(workspaceWith([T1, T3, T4, T5]), W1, id(5), 'sent'),
    ]);

    const labelled = computeProvenance(labelledScenario());
    expect(labelled.worklists.inflows).toEqual([]);
    expect(labelled.worklists.outflows).toEqual([]);
  });

  it('keeps an inflow in the worklist while it lacks a KYC classification', () => {
    let workspace = workspaceWith([T1]);
    workspace = sender(workspace, JOE, 'Joe', W1, id(1));
    const result = computeProvenance(workspace);
    expect(result.worklists.inflows[0]).toMatchObject({
      missingSender: false,
      missingClassification: true,
    });
    expect(result.outputs.get(out(1, 0))?.status).toBe('unknown');
  });

  it('counts tags on the transaction, the received output and its address', () => {
    const a = tx(11, [attached(id(911), EXT + 1, 1)], [output(0, 1, 0.5)], 10);
    const b = tx(12, [attached(id(912), EXT + 1, 1)], [output(0, 3, 0.5)], 11);
    const c = tx(13, [attached(id(913), EXT + 1, 1)], [output(0, 5, 0.5)], 12);
    let workspace = workspaceWith([a, b, c]);
    workspace = tag(workspace, 'KYC', [`tx:${id(11)}`, out(12, 0), `addr:${addressOf(5)}`]);
    const result = computeProvenance(workspace);
    for (const n of [11, 12, 13]) expect(result.outputs.get(out(n, 0))?.status).toBe('kyc');
    // An address tag does not extend to transactions, only to that address's outputs.
    expect(result.outputs.get(out(11, 0))?.tags).toEqual(['KYC']);
  });

  it('inherits tags placed on the sender counterparty itself', () => {
    let workspace = workspaceWith([T1]);
    workspace = sender(workspace, COINBASE, 'Coinbase', W1, id(1));
    workspace = tag(workspace, 'KYC', [`party:${COINBASE}`]);
    const result = computeProvenance(workspace);
    expect(result.outputs.get(out(1, 0))?.status).toBe('kyc');
    expect(result.sources.get(`party:${COINBASE}`)?.tags).toEqual(['KYC']);
    expect(result.worklists.inflows).toEqual([]);
  });

  it('does not call equal outputs a CoinJoin when the change returns to an input address', () => {
    // Three equal outputs and two outside inputs, but the only other output pays back to the
    // wallet input's address: no participant arithmetic fits, so this is a collaborative spend.
    const batch = tx(
      32,
      [spend(id(1), 0), attached(id(933), EXT + 3, 1), attached(id(934), EXT + 4, 1)],
      [output(0, 2, 0.9), output(1, EXT + 5, 0.9), output(2, EXT + 6, 0.9), output(3, 1, 0.05)],
      200,
    );
    const result = computeProvenance(workspaceWith([T1, batch]));
    expect(result.transactions.get(id(32))).toMatchObject({ kind: 'mixed', likelyCoinJoin: false });
    expect(result.sources.get(`outside:${id(32)}`)?.likelyCoinJoin).toBe(false);
  });

  it('falls back to label text, then to an unlabeled inflow source', () => {
    const labelled = tx(21, [attached(id(921), EXT + 1, 1)], [output(0, 1, 0.5)], 10);
    const unlabeled = tx(22, [attached(id(922), EXT + 1, 1)], [output(0, 3, 0.5)], 11);
    let workspace = workspaceWith([labelled, unlabeled]);
    workspace = applyBatchLabel(workspace, [`tx:${id(21)}`], 'Salary');
    const result = computeProvenance(workspace);
    expect(result.outputs.get(out(21, 0))?.sourceIds).toEqual(['label:salary']);
    expect(result.sources.get('label:salary')).toMatchObject({ kind: 'label', name: 'Salary' });
    const fallback = result.outputs.get(out(22, 0))!;
    expect(fallback.sourceIds).toEqual([`unlabeled:${id(22)}:0`]);
    expect(result.sources.get(fallback.sourceIds[0])).toMatchObject({
      kind: 'unlabeled-inflow',
      transactionId: id(22),
      outputId: out(22, 0),
    });
    expect(fallback.status).toBe('unknown');
    // A label is not a sender: both remain in the worklist.
    expect(result.worklists.inflows.map((item) => item.transactionId)).toEqual([id(21), id(22)]);
  });

  it('adds an outside-inputs pseudo-source for collaborative spends and flags likely CoinJoins', () => {
    const coinjoin = tx(
      31,
      [spend(id(1), 0), attached(id(931), EXT + 3, 1), attached(id(932), EXT + 4, 1)],
      [output(0, 2, 0.9), output(1, EXT + 5, 0.9), output(2, EXT + 6, 0.9), output(3, 2, 0.05)],
      200,
    );
    let workspace = workspaceWith([T1, coinjoin]);
    workspace = sender(workspace, COINBASE, 'Coinbase', W1, id(1));
    workspace = tag(workspace, 'KYC', [`tx:${id(1)}`]);
    const result = computeProvenance(workspace);
    const record = result.transactions.get(id(31))!;
    expect(record.kind).toBe('mixed');
    expect(record.likelyCoinJoin).toBe(true);
    expect(record.coinJoinKind).toBe('joinmarket');
    const outsideId = `outside:${id(31)}`;
    expect(result.sources.get(outsideId)).toMatchObject({
      kind: 'outside-inputs',
      likelyCoinJoin: true,
    });
    const joined = result.outputs.get(out(31, 0))!;
    expect([...joined.sourceIds].sort()).toEqual([outsideId, `party:${COINBASE}`].sort());
    expect(joined.status).toBe('kyc+unknown');
    expect(result.worklists.outflows[0]).toMatchObject({
      transactionId: id(31),
      collaborative: true,
      outputIds: [out(31, 1), out(31, 2)],
    });
  });

  it('reports a missing funding transaction as an unknown source and marks results incomplete', () => {
    const orphan = tx(41, [attached(id(941), 1, 1)], [output(0, 3, 0.9)], 10);
    const result = computeProvenance(workspaceWith([orphan]));
    expect(result.transactions.get(id(41))?.kind).toBe('internal');
    expect(result.outputs.get(out(41, 0))).toMatchObject({
      sourceIds: [MISSING_SOURCE_ID],
      incomplete: true,
      status: 'unknown',
    });
    expect(result.sources.get(MISSING_SOURCE_ID)?.kind).toBe('missing-data');
    expect(result.incomplete).toBe(true);
    expect(result.worklists.inflows).toEqual([]);
  });

  it('applies a narrowed payment scope only to the chosen output', () => {
    const payout = tx(
      51,
      [spend(id(1), 0)],
      [output(0, EXT + 7, 0.4), output(1, EXT + 8, 0.4), output(2, 2, 0.1)],
      150,
    );
    let workspace = workspaceWith([T1, payout]);
    workspace = recipient(workspace, SHOP, 'Shop', W1, id(51), [out(51, 0)]);
    const result = computeProvenance(workspace);
    const record = result.transactions.get(id(51))!;
    expect(record.externalOutputs.map((entry) => entry.recipientIds)).toEqual([[SHOP], []]);
    expect(result.worklists.outflows[0].outputIds).toEqual([out(51, 1)]);
    const unlabeled = `unlabeled:${id(1)}:0`;
    expect(result.sources.get(unlabeled)).toMatchObject({
      reachedRecipientIds: [SHOP],
      unassignedOutflowCount: 1,
    });
    expect(
      listOutflowsFundedBy(result, unlabeled, { unassignedOnly: true }).map(
        (entry) => entry.output.outputId,
      ),
    ).toEqual([out(51, 1)]);
    expect(listOutflowsFundedBy(result, unlabeled)).toHaveLength(2);
  });

  it('ignores zero-value OP_RETURN outputs when asking for recipients', () => {
    const memo = tx(
      52,
      [spend(id(1), 0)],
      [output(0, 2, 0.9), { n: 1, value: 0, scriptPubKey: { hex: '6a0568656c6c6f' } }],
      150,
    );
    const result = computeProvenance(workspaceWith([T1, memo]));
    expect(result.transactions.get(id(52))?.kind).toBe('outflow');
    expect(result.worklists.outflows).toEqual([]);
  });

  it('lists current coins from saved coin checks, keeping unchecked outputs unknown', () => {
    let workspace = labelledScenario();
    workspace = {
      ...workspace,
      chainData: {
        ...workspace.chainData,
        addressUtxos: {
          [addressOf(1)]: {
            network: 'mainnet',
            checkedAt: '2026-01-01T00:00:00.000Z',
            utxos: [
              { txid: id(5), vout: 1, valueSats: 38_000_000, height: 104 },
              { txid: id(99), vout: 3, valueSats: 1_000, height: 50 },
            ],
          },
        },
      },
    };
    const result = computeProvenance(workspace);
    expect(result.coins.map((coin) => [coin.outputId, coin.spendState])).toEqual([
      [out(5, 1), 'unspent-at-check'],
      [out(99, 3), 'unspent-at-check'],
    ]);
    expect(result.coins[0]).toMatchObject({ status: 'mixed', walletIds: [W1.id] });
    expect(result.coins[1]).toMatchObject({ sourceIds: [MISSING_SOURCE_ID], incomplete: true });

    const unchecked = computeProvenance(labelledScenario());
    expect(unchecked.coins).toEqual([
      expect.objectContaining({ outputId: out(5, 1), spendState: 'unknown', status: 'mixed' }),
    ]);
  });

  it('handles a malformed spend cycle without throwing and marks it incomplete', () => {
    const a = tx(61, [spend(id(62), 0)], [output(0, 1, 1)], 10);
    const b = tx(62, [spend(id(61), 0)], [output(0, 3, 1)], 10);
    const result = computeProvenance(workspaceWith([a, b]));
    expect(result.transactions.size).toBe(2);
    expect(result.incomplete).toBe(true);
  });

  it('returns empty collections for a workspace without wallets', () => {
    const result = computeProvenance(workspaceWith([T1], []));
    expect(result.transactions.size).toBe(0);
    expect(result.coins).toEqual([]);
    expect(result.incomplete).toBe(false);
  });
});

const KRAKEN = uuid(105);
const ALICE = uuid(106);
const mempoolTx = (n: number, vin: TxInput[], vout: TxOutput[]): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'mempool', confirmations: 0 },
});
const inactiveTx = (n: number, vin: TxInput[], vout: TxOutput[]): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'inactive', confirmations: -1 },
});

/** T1 Coinbase (KYC) -> W1 and T2 Parents (noKYC) -> W2, plus `transactions`. */
function classifiedScenario(transactions: Transaction[], wallets?: Wallet[]) {
  let workspace = workspaceWith([T1, T2, ...transactions], wallets);
  workspace = sender(workspace, COINBASE, 'Coinbase', W1, id(1));
  workspace = tag(workspace, 'KYC', [`tx:${id(1)}`]);
  workspace = sender(workspace, PARENTS, 'Parents', W2, id(2));
  workspace = tag(workspace, 'noKYC', [out(2, 0)]);
  return workspace;
}

describe('replaced and conflicting spends', () => {
  it('leaves out a replaced transaction: it spends nothing and pays nothing', () => {
    const replaced = inactiveTx(10, [spend(id(1), 0)], [output(0, EXT, 0.5), output(1, 2, 0.49)]);
    const replacement = tx(11, [spend(id(1), 0)], [output(0, EXT, 0.5), output(1, 2, 0.48)], 120);
    let workspace = classifiedScenario([replaced, replacement]);
    workspace = recipient(workspace, SHOP, 'Shop', W1, id(11));
    const result = computeProvenance(workspace);
    expect(result.transactions.has(id(10))).toBe(false);
    expect(result.outputs.has(out(10, 1))).toBe(false);
    expect(result.outputs.get(out(1, 0))?.spentBy).toBe(id(11));
    expect(result.coins.map((coin) => coin.outputId)).toEqual([out(2, 0), out(11, 1)]);
    expect(result.worklists.outflows).toEqual([]);
  });

  it('keeps one of two conflicting spends, confirmed first, then the smaller txid', () => {
    // A noKYC coin paid to a KYC venue in one spend and moved to W2 in the other.
    const toVenue = (status: 'mempool' | 'confirmed') =>
      status === 'mempool'
        ? mempoolTx(12, [spend(id(2), 0)], [output(0, EXT, 0.49)])
        : tx(12, [spend(id(2), 0)], [output(0, EXT, 0.49)], 130);
    const toSelf = mempoolTx(13, [spend(id(2), 0)], [output(0, 4, 0.48)]);
    const child = mempoolTx(14, [spend(id(13), 0)], [output(0, EXT + 1, 0.47)]);
    const scenario = (transactions: Transaction[]) => {
      let workspace = classifiedScenario(transactions);
      workspace = recipient(workspace, SHOP, 'Venue', W2, id(12));
      return tag(workspace, 'KYC', [`party:${SHOP}`]);
    };

    for (const order of [
      [toVenue('mempool'), toSelf, child],
      [child, toSelf, toVenue('mempool')],
    ]) {
      const result = computeProvenance(scenario(order));
      expect(result.outputs.get(out(2, 0))?.spentBy).toBe(id(12));
      expect(result.transactions.has(id(13))).toBe(false);
      // A descendant of the losing spend is left out too.
      expect(result.transactions.has(id(14))).toBe(false);
      expect(result.disclosureEvents.map((event) => event.transactionId)).toEqual([id(12)]);
    }

    const confirmedSelf = tx(13, [spend(id(2), 0)], [output(0, 4, 0.48)], 140);
    const result = computeProvenance(scenario([toVenue('mempool'), confirmedSelf]));
    expect(result.outputs.get(out(2, 0))?.spentBy).toBe(id(13));
    expect(result.transactions.has(id(12))).toBe(false);
    expect(result.disclosureEvents).toEqual([]);
    expect(result.worklists.outflows).toEqual([]);
  });
});

describe('collaborative spends', () => {
  const coinjoin = tx(
    31,
    [spend(id(1), 0), attached(id(931), EXT + 3, 1), attached(id(932), EXT + 4, 1)],
    [output(0, 2, 0.9), output(1, EXT + 5, 0.9), output(2, EXT + 6, 0.9), output(3, 2, 0.05)],
    200,
  );
  const outsideId = `outside:${id(31)}`;

  it('keeps the unknown CoinJoin part when one outside input is linked to a counterparty', () => {
    let workspace = classifiedScenario([coinjoin]);
    workspace = saveCounterparty(workspace, { id: ALICE, name: 'Alice' });
    workspace = assignCounterparty(workspace, ALICE, {
      kind: 'entity',
      subjectId: `addr:${addressOf(EXT + 3)}`,
    });
    workspace = tag(workspace, 'KYC', [`party:${ALICE}`]);
    const result = computeProvenance(workspace);
    expect(result.transactions.get(id(31))?.assignedSenderIds).toEqual([ALICE]);
    const joined = result.outputs.get(out(31, 0))!;
    expect([...joined.sourceIds].sort()).toEqual(
      [outsideId, `party:${ALICE}`, `party:${COINBASE}`].sort(),
    );
    expect(joined).toMatchObject({ status: 'kyc+unknown', unclassified: true });

    // Once every outside input has an owner, nothing is unknown.
    const named = assignCounterparty(workspace, ALICE, {
      kind: 'entity',
      subjectId: `addr:${addressOf(EXT + 4)}`,
    });
    const complete = computeProvenance(named).outputs.get(out(31, 0))!;
    expect(complete.sourceIds).not.toContain(outsideId);
    expect(complete.status).toBe('kyc');
  });

  it('keeps the unknown CoinJoin part when the user names a sender for the wallet output', () => {
    let workspace = classifiedScenario([coinjoin]);
    workspace = sender(workspace, ALICE, 'Alice', W1, id(31));
    workspace = tag(workspace, 'KYC', [`party:${ALICE}`]);
    const joined = computeProvenance(workspace).outputs.get(out(31, 0))!;
    expect(joined.sourceIds).toContain(outsideId);
    expect(joined.sourceIds).toContain(`party:${ALICE}`);
    expect(joined.status).toBe('kyc+unknown');
  });

  it('lets a sender named for a payjoin cover its outside input', () => {
    const payjoin = tx(
      32,
      [spend(id(1), 0), attached(id(933), EXT + 3, 0.3)],
      [output(0, 2, 1.25), output(1, EXT + 5, 0.04)],
      200,
    );
    let workspace = classifiedScenario([payjoin]);
    workspace = sender(workspace, ALICE, 'Alice', W1, id(32));
    workspace = tag(workspace, 'KYC', [`party:${ALICE}`]);
    const result = computeProvenance(workspace);
    expect(result.transactions.get(id(32))?.likelyCoinJoin).toBe(false);
    expect(result.outputs.get(out(32, 0))).toMatchObject({
      sourceIds: [`party:${COINBASE}`, `party:${ALICE}`],
      status: 'kyc',
    });
  });
});

describe('disclosure to KYC venues', () => {
  it('treats a recipient as a KYC venue when an inflow it sent is classified KYC', () => {
    // Kraken sent T3, tagged KYC on the transaction; Kraken itself carries no tag.
    const withdrawal = tx(3, [attached(id(903), EXT + 7, 0.3)], [output(0, 4, 0.2)], 102);
    const deposit = tx(4, [spend(id(2), 0)], [output(0, EXT + 8, 0.49)], 103);
    let workspace = classifiedScenario([withdrawal, deposit]);
    workspace = sender(workspace, KRAKEN, 'Kraken', W2, id(3));
    workspace = tag(workspace, 'KYC', [`tx:${id(3)}`]);
    workspace = recipient(workspace, KRAKEN, 'Kraken', W2, id(4));
    const result = computeProvenance(workspace);
    expect(result.disclosureEvents).toEqual([
      expect.objectContaining({
        transactionId: id(4),
        counterpartyIds: [KRAKEN],
        noKycSourceIds: [`party:${PARENTS}`],
      }),
    ]);

    // As an own account, the venue's pooled value does not classify it; its own edge does.
    const pooled = setCounterpartyRamp(workspace, KRAKEN, { rampKind: 'own-account' }, COLORS);
    expect(computeProvenance(pooled).disclosureEvents).toHaveLength(1);
  });
});

describe('direct classification of moved coins', () => {
  it('reports a contamination event when a tag makes an internal output mixed', () => {
    const transfer = tx(3, [spend(id(2), 0)], [output(0, 5, 0.49)], 102);
    let workspace = classifiedScenario([transfer]);
    workspace = tag(workspace, 'KYC', [out(3, 0)]);
    const result = computeProvenance(workspace);
    expect(result.outputs.get(out(3, 0))?.status).toBe('mixed');
    expect(result.contaminationEvents).toEqual([
      expect.objectContaining({
        transactionId: id(3),
        kycSourceIds: [],
        noKycSourceIds: [`party:${PARENTS}`],
        noKycInputIds: [out(2, 0)],
        taggedOutputIds: [out(3, 0)],
      }),
    ]);
  });
});

describe('incomplete evidence', () => {
  it('marks exported labels of incomplete outputs as partly unknown', () => {
    // T13's first input comes from a transaction that is not loaded.
    const partial = tx(
      13,
      [spend(id(78), 1), attached(id(913), EXT + 9, 1)],
      [output(0, 4, 0.5)],
      131,
    );
    let workspace = classifiedScenario([partial]);
    workspace = sender(workspace, COINBASE, 'Coinbase', W2, id(13));
    workspace = tag(workspace, 'KYC', [`tx:${id(13)}`]);
    const result = computeProvenance(workspace);
    expect(result.outputs.get(out(13, 0))).toMatchObject({ status: 'kyc', incomplete: true });
    const labels = Object.fromEntries(
      exportInheritedLabels(result)
        .content.split('\n')
        .map((line) => JSON.parse(line) as { ref: string; label: string })
        .map((record) => [record.ref, record.label]),
    );
    expect(labels[`${id(13)}:0`]).toBe('[KYC +unknown] Coinbase, missing data');
    expect(labels[`${id(1)}:0`]).toBe('[KYC] Coinbase');
  });

  it('cannot tell a spend whose funding is not loaded from an inflow (known limitation)', () => {
    // T10 spends a wallet coin from an unloaded transaction without its previous output.
    const spendOfUnloaded = tx(
      10,
      [spend(id(77), 0)],
      [output(0, EXT, 0.5), output(1, 2, 0.3)],
      120,
    );
    const result = computeProvenance(workspaceWith([spendOfUnloaded]));
    expect(result.transactions.get(id(10))).toMatchObject({
      kind: 'inflow',
      unknownInputCount: 1,
      incomplete: true,
    });
    expect(result.outputs.get(out(10, 1))?.incomplete).toBe(true);
    expect(result.worklists.inflows.map((item) => item.transactionId)).toEqual([id(10)]);
  });
});

describe('computeProvenance determinism', () => {
  it('gives the same result whatever order transactions and wallets were stored in', () => {
    const W4 = wallet(4, 'Cold copy', [5]); // shares a script with W3
    const transactions = [
      tx(3, [spend(id(1), 0)], [output(0, 5, 0.99)], 102),
      tx(4, [spend(id(3), 0), spend(id(2), 0)], [output(0, EXT, 0.7), output(1, 2, 0.78)], 103),
      tx(5, [attached(id(905), EXT + 1, 0.5)], [output(0, 4, 0.4)], 104),
      inactiveTx(6, [spend(id(5), 0)], [output(0, EXT + 2, 0.39)]),
      mempoolTx(7, [spend(id(5), 0)], [output(0, EXT + 2, 0.2), output(1, 1, 0.19)]),
      mempoolTx(8, [spend(id(5), 0)], [output(0, EXT + 3, 0.2), output(1, 2, 0.18)]),
      mempoolTx(9, [spend(id(8), 1)], [output(0, 3, 0.17)]),
      tx(
        10,
        [spend(id(4), 1), attached(id(910), EXT + 4, 1)],
        [output(0, 5, 1), output(1, EXT + 5, 0.7)],
        105,
      ),
      tx(11, [attached(id(911), EXT + 6, 0.3)], [output(0, 3, 0.2)], 105),
    ];
    const build = (stored: Transaction[], wallets: Wallet[]) => {
      let workspace = classifiedScenario(stored, wallets);
      workspace = recipient(workspace, KRAKEN, 'Kraken', W3, id(4));
      workspace = setCounterpartyRamp(workspace, KRAKEN, { rampKind: 'own-account' }, COLORS);
      workspace = sender(workspace, KRAKEN, 'Kraken', W2, id(5));
      workspace = linkInflowToOutflows(workspace, {
        id: '20000000-0000-4000-8000-000000000001',
        inflowTransactionId: id(11),
        outflowOutputIds: [out(10, 1)],
        provider: 'boltz',
      });
      return workspace;
    };
    const serialize = (result: ReturnType<typeof computeProvenance>) =>
      JSON.stringify(result, (_key, value: unknown) =>
        value instanceof Map ? [...(value as Map<unknown, unknown>)] : value,
      );
    let seed = 7;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const shuffle = <T>(values: T[]) => {
      const copy = [...values];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    };
    const wallets = [W1, W2, W3, W4];
    const expected = computeProvenance(build(transactions, wallets));
    expect(expected.outputs.get(out(5, 0))?.spentBy).toBe(id(7));
    expect(expected.transactions.has(id(9))).toBe(false);
    expect(expected.contaminationEvents.length).toBeGreaterThan(0);
    expect(expected.bridges.size).toBe(2);
    const reference = serialize(expected);
    for (let round = 0; round < 12; round++) {
      const stored = shuffle([T1, T2, ...transactions]).filter((t) => t !== T1 && t !== T2);
      expect(serialize(computeProvenance(build(stored, shuffle(wallets))))).toBe(reference);
    }
  });
});

describe('computeProvenance performance', () => {
  it('derives ~5k transactions across 30 wallets, with confirmed own wallets, pools and links, well within an interactive budget', () => {
    let seed = 42;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const wallets = Array.from({ length: 30 }, (_, w) =>
      wallet(
        w + 1,
        `Wallet ${w}`,
        Array.from({ length: 20 }, (_, a) => 1000 + w * 20 + a),
      ),
    );
    const ownAddress = () => 1000 + Math.floor(random() * 600);
    const transactions: Transaction[] = [];
    const unspent: { txid: string; vout: number; value: number; address: number }[] = [];
    const links: NonNullable<Workspace['counterparties']>['links'] = [];
    // The first five counterparties are own accounts: deposits pool, withdrawals inherit.
    const definitions = Array.from({ length: 50 }, (_, i) => ({
      id: uuid(5000 + i),
      ...(i < 5 ? { rampKind: 'own-account' as const } : {}),
    }));
    const walletOf = (address: number) => wallets[Math.floor((address - 1000) / 20)];
    const ownWallets: NonNullable<Workspace['annotations']['ownWallets']> = [];
    const swapOutputs: string[] = [];
    const bridges: NonNullable<Workspace['annotations']['bridges']> = [];
    const tags: { name: string; ids: string[] }[] = [
      { name: 'KYC', ids: [] },
      { name: 'noKYC', ids: [] },
    ];
    for (let n = 1; n <= 5000; n++) {
      const txid = id(n);
      const height = 100_000 + n;
      // The last 100 are inflows again: 50 withdrawals from own accounts, 50 linked swap-ins.
      if (n <= 1000 || n > 4900 || unspent.length < 3) {
        const value = 0.01 + random();
        const address = ownAddress();
        transactions.push(
          tx(
            n,
            [attached(id(100_000 + n), 50_000 + n, value + 0.001)],
            [output(0, address, value)],
            height,
          ),
        );
        unspent.push({ txid, vout: 0, value, address });
        const swapIn = n > 4950 ? swapOutputs.pop() : undefined;
        if (swapIn)
          bridges.push({
            id: uuid(20_000 + n),
            kind: 'link',
            outflowOutputIds: [swapIn],
            inflowTransactionIds: [txid],
            provider: 'boltz',
          });
        else if (n % 2 === 0 || n > 4900)
          links.push({
            kind: 'wallet-transaction',
            walletId: walletOf(address).id,
            transactionId: txid,
            direction: 'received',
            walletOutputIds: [outpointReference(txid, 0)],
            counterpartyId: definitions[n > 4900 ? n % 5 : n % definitions.length].id,
          });
        if (n % 3 === 0) tags[n % 2].ids.push(`tx:${txid}`);
        continue;
      }
      const count = 1 + Math.floor(random() * 3);
      const inputs = unspent.splice(Math.floor(random() * (unspent.length - count)), count);
      const total = inputs.reduce((sum, input) => sum + input.value, 0);
      const change = ownAddress();
      const outputs = [output(0, change, total * 0.6)];
      if (random() < 0.5) {
        outputs.push(output(1, 90_000 + n, total * 0.39));
        const paid = outpointReference(txid, 1);
        // Every 11th payment goes to a confirmed unknown own wallet, every 7th to an own
        // account, and some others out to a swap.
        if (n % 11 === 0)
          ownWallets.push({
            id: addressOf(90_000 + n),
            status: 'confirmed',
            addresses: [addressOf(90_000 + n)],
          });
        else if (n % 7 === 0) {
          const from = walletOf(inputs[0].address);
          links.push({
            kind: 'wallet-transaction',
            walletId: from.id,
            transactionId: txid,
            direction: 'sent',
            walletOutputIds: inputs
              .filter((input) => walletOf(input.address) === from)
              .map((input) => outpointReference(input.txid, input.vout)),
            counterpartyId: definitions[n % 5].id,
          });
        } else if (n > 4000 && n % 3 === 0) swapOutputs.push(paid);
      }
      transactions.push(
        tx(
          n,
          inputs.map((input) => spend(input.txid, input.vout)),
          outputs,
          height,
        ),
      );
      unspent.push({ txid, vout: 0, value: total * 0.6, address: change });
    }
    const workspace = workspaceWith(transactions, wallets);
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
    workspace.annotations.ownWallets = ownWallets;
    workspace.annotations.bridges = bridges;

    computeProvenance(workspace); // warm up the JIT
    const started = performance.now();
    const result = computeProvenance(workspace);
    const elapsed = performance.now() - started;
    console.info(
      `computeProvenance: ${transactions.length} transactions in ${elapsed.toFixed(0)} ms`,
    );
    expect(result.transactions.size).toBe(5000);
    expect(result.contaminationEvents.length).toBeGreaterThan(0);
    // Both features took part: payments into unknown wallets became internal, and both
    // kinds of bridge explained inflows.
    expect(ownWallets.length).toBeGreaterThan(50);
    const internal = [...result.transactions.values()].filter((entry) =>
      entry.outputWalletIds.some((walletId) => walletId.startsWith('unknown:')),
    );
    expect(internal.length).toBe(ownWallets.length);
    const kinds = new Set([...result.bridges.values()].map((bridge) => bridge.kind));
    expect(kinds).toEqual(new Set(['own-account', 'link']));
    expect(bridges.length).toBe(50);
    expect(elapsed).toBeLessThan(1000);
  });
});
