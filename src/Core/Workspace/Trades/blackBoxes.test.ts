import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { formatBitcoinAmount } from '../../Formatting';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../Bitcoin';
import type { Transaction } from '../../ChainData';
import { linkInflowToOutflows, setBridgeVia } from '../Annotations/bridges';
import { createWorkspace } from '../createWorkspace';
import { outpointReference } from '../entityReferences';
import {
  removeCounterparty,
  saveCounterparty,
  setCounterpartySelection,
} from '../Counterparties/counterparties';
import {
  assignOwnAccountTransaction,
  recordBalanceCheck,
  removeBalanceCheck,
  unassignOwnAccountTransaction,
} from '../Counterparties/ownAccounts';
import {
  createCounterpartyFromTemplate,
  RAMP_TEMPLATES,
  setCounterpartyRamp,
} from '../Counterparties/rampProfiles';
import { walletTransactionCounterpartySubject } from '../Counterparties/walletCounterpartySubjects';
import { importLightningEntries, lightningTransactionSuggestions } from '../Lightning/ledger';
import type { LightningEntry } from '../Lightning/lightningRecords';
import { computeProvenance } from '../Provenance/provenance';
import { setProvenanceClass } from '../Provenance/provenanceTags';
import type { Wallet } from '../Wallets/wallets';
import { validateWorkspace, type Workspace } from '../workspace';
import { blackBoxes, blackBoxLanes, type BlackBox } from './blackBoxes';
import { buildTradeLedger } from './ledger';
import { createVenueAccount, saveTrade } from './tradeEdits';

const txid = (n: number) => n.toString(16).padStart(64, '0');
const uuid = (n: number) => `20000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[2] = 17;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const output = (n: number, address: number, sats: number): TxOutput => ({
  n,
  value: sats / 1e8,
  scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(address))) },
});
const outside = (n: number, sats: number): TxInput => ({
  txid: txid(900 + n),
  vout: 0,
  prevout: { value: sats / 1e8, scriptPubKey: output(0, 200 + n, sats).scriptPubKey },
});
const spend = (n: number, vout = 0): TxInput => ({ txid: txid(n), vout });
const START = Date.parse('2026-07-01T12:00:00Z') / 1000;
/** A transaction confirmed at noon on 1 July 2026 plus `day` days. */
const tx = (n: number, vin: TxInput[], vout: TxOutput[], day: number): Transaction => ({
  txid: txid(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: 100 + day, blocktime: START + day * 86_400 },
});

const HOT: Wallet = {
  id: uuid(1),
  name: 'Hot',
  key: '',
  color: '#336699',
  scriptType: 'p2wpkh',
  addresses: [1, 2, 3, 4, 5, 6].map((address, index) => ({
    address: addressOf(address),
    scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
};
const COLORS = { kyc: '#5d83d4', noKyc: '#a4c977' };
const KIND_COLORS = {
  exchange: '#111111',
  lightning: '#222222',
  liquid: '#333333',
  ecash: '#444444',
  custodial: '#555555',
  'other-asset': '#666666',
};
const COINBASE = uuid(10);
const PARENTS = uuid(11);
const PHOENIX = uuid(12);
const AQUA = uuid(13);
const SATOSHI = uuid(14);
const NODE = 60;
const LOCKUP = 61;
const CHANNEL = 62;
const template = (name: string) => RAMP_TEMPLATES.find((entry) => entry.name === name)!;

/**
 * Coinbase (KYC) and Parents (noKYC) pay Hot. Hot tops up Phoenix with the KYC coin on day 2,
 * Phoenix pays back 0.05 BTC on day 5. Hot pegs the noKYC coin into Liquid on day 6 and a
 * peg-out comes back on day 8, linked through Aqua.
 */
function scenario(): Workspace {
  let workspace = createWorkspace('Black boxes', 'mainnet');
  workspace.wallets.definitions = [HOT];
  workspace.chainData.transactions = Object.fromEntries(
    [
      tx(1, [outside(1, 110_000_000)], [output(0, 1, 100_000_000)], 0),
      tx(2, [outside(2, 60_000_000)], [output(0, 2, 50_000_000)], 0),
      tx(3, [spend(1)], [output(0, NODE, 20_000_000), output(1, 3, 79_990_000)], 2),
      tx(4, [outside(4, 6_000_000)], [output(0, 4, 5_000_000)], 5),
      tx(5, [spend(2)], [output(0, LOCKUP, 30_000_000), output(1, 5, 19_990_000)], 6),
      tx(6, [outside(6, 30_000_000)], [output(0, 6, 29_900_000)], 8),
    ].map((entry) => [entry.txid, entry]),
  );
  const received = (current: Workspace, n: number) =>
    walletTransactionCounterpartySubject(current, HOT, txid(n), 'received')!;
  const sent = (current: Workspace, n: number) =>
    walletTransactionCounterpartySubject(current, HOT, txid(n), 'sent')!;
  workspace = saveCounterparty(
    workspace,
    { id: COINBASE, name: 'Coinbase' },
    received(workspace, 1),
  );
  workspace = setProvenanceClass(workspace, [`party:${COINBASE}`], 'kyc', COLORS);
  workspace = saveCounterparty(workspace, { id: PARENTS, name: 'Parents' }, received(workspace, 2));
  workspace = setProvenanceClass(workspace, [`tx:${txid(2)}`], 'noKyc', COLORS);
  workspace = createCounterpartyFromTemplate(workspace, template('Phoenix'), PHOENIX, COLORS);
  workspace = setCounterpartySelection(workspace, PHOENIX, sent(workspace, 3), 'all');
  workspace = setCounterpartySelection(workspace, PHOENIX, received(workspace, 4), 'all');
  workspace = createCounterpartyFromTemplate(workspace, template('Aqua'), AQUA, COLORS);
  workspace = linkInflowToOutflows(workspace, {
    id: uuid(30),
    inflowTransactionId: txid(6),
    outflowOutputIds: [outpointReference(txid(5), 0)],
    provider: 'peg',
  });
  return setBridgeVia(workspace, uuid(30), AQUA);
}

function boxes(workspace: Workspace): BlackBox[] {
  const provenance = computeProvenance(workspace);
  return blackBoxes(workspace, buildTradeLedger(workspace, provenance).rows, provenance);
}
const boxOf = (workspace: Workspace, id: string) =>
  boxes(workspace).find((box) => box.counterpartyId === id)!;
/** The test wallet has no real key; validation of the other records does not need it. */
const withoutWallets = (workspace: Workspace): Workspace => ({
  ...workspace,
  wallets: { definitions: [] },
});
const day = (n: number) => (START + n * 86_400) * 1000;
const endOf = (date: string) => Date.parse(`${date}T23:59:59.999Z`);

describe('black box kinds', () => {
  it('defaults the kind from the template a name starts with, or from a venue account', () => {
    let workspace = scenario();
    const ownAccount = (current: Workspace, n: number, name: string) =>
      setCounterpartyRamp(
        saveCounterparty(current, { id: uuid(n), name }),
        uuid(n),
        { rampKind: 'own-account' },
        COLORS,
      );
    workspace = ownAccount(workspace, 40, 'Wallet of Satoshi');
    workspace = ownAccount(workspace, 41, 'Bitpanda account');
    workspace = ownAccount(workspace, 42, 'Blockstream Green');
    workspace = ownAccount(workspace, 43, 'My other wallet');
    workspace = createVenueAccount(workspace, {
      id: uuid(50),
      counterpartyId: uuid(44),
      name: 'Local broker',
      colors: COLORS,
    });
    const kinds = Object.fromEntries(
      boxes(workspace).map((box) => [box.name, [box.kind, box.kindChosen]]),
    );
    expect(kinds).toEqual({
      Aqua: ['liquid', true],
      'Bitpanda account': ['exchange', false],
      'Blockstream Green': ['liquid', false],
      'Local broker': ['exchange', false],
      'My other wallet': ['custodial', false],
      Phoenix: ['lightning', true],
      'Wallet of Satoshi': ['lightning', false],
    });
  });

  it('loads documents without kinds and keeps kind and balances through ramp edits', () => {
    const workspace = scenario();
    // An older document: no kind, no balances.
    const older = structuredClone(workspace);
    older.counterparties!.definitions = older.counterparties!.definitions.map(
      ({ boxKind: _kind, ...rest }) => rest,
    );
    const loaded = validateWorkspace(withoutWallets(older), false);
    expect(boxOf({ ...workspace, counterparties: loaded.counterparties }, PHOENIX)).toMatchObject({
      kind: 'lightning',
      kindChosen: false,
    });
    let edited = recordBalanceCheck(workspace, PHOENIX, { date: '2026-07-04', sats: 100 });
    edited = setCounterpartyRamp(edited, PHOENIX, { rampKind: 'person' }, COLORS);
    expect(boxes(edited).map((box) => box.name)).toEqual(['Aqua']);
    edited = setCounterpartyRamp(edited, PHOENIX, { rampKind: 'own-account' }, COLORS);
    edited = saveCounterparty(edited, { id: PHOENIX, name: 'Phoenix wallet' });
    const party = edited.counterparties!.definitions.find((entry) => entry.id === PHOENIX);
    expect(party).toMatchObject({
      boxKind: 'lightning',
      balanceChecks: [{ date: '2026-07-04', sats: 100 }],
    });
    expect(validateWorkspace(withoutWallets(edited), false).counterparties).toEqual(
      edited.counterparties,
    );
  });

  it('rejects invalid balances and a link through an unknown account', () => {
    const workspace = scenario();
    expect(() => recordBalanceCheck(workspace, PHOENIX, { date: '2026-02-30', sats: 1 })).toThrow(
      'Enter a date',
    );
    expect(() => recordBalanceCheck(workspace, PHOENIX, { date: '2026-07-04', sats: -1 })).toThrow(
      'zero or more',
    );
    const broken = structuredClone(workspace);
    broken.annotations.bridges![0].viaCounterpartyId = uuid(99);
    expect(() => validateWorkspace(withoutWallets(broken), false)).toThrow('names an account');
    // Removing the account keeps the link, without the account.
    const removed = removeCounterparty(workspace, AQUA);
    expect(removed.annotations.bridges![0]).not.toHaveProperty('viaCounterpartyId');
    expect(validateWorkspace(withoutWallets(removed), false).annotations.bridges).toHaveLength(1);
  });
});

describe('black box derivation', () => {
  it('follows deposits and withdrawals into a running balance with in, out and net', () => {
    const phoenix = boxOf(scenario(), PHOENIX);
    expect(phoenix.movements.map((entry) => [entry.kind, entry.sats, entry.txid])).toEqual([
      ['deposit', 20_000_000, txid(3)],
      ['withdrawal', -5_000_000, txid(4)],
    ]);
    expect(phoenix.series).toEqual([
      { time: day(2), balanceSats: 20_000_000 },
      { time: day(5), balanceSats: 15_000_000 },
    ]);
    expect(phoenix).toMatchObject({
      inSats: 20_000_000,
      outSats: 5_000_000,
      netSats: 15_000_000,
      balanceSats: 15_000_000,
      status: 'kyc',
      incomplete: false,
      issues: [],
    });
  });

  it('counts a confidential deposit of unknown amount as unknown, not as zero', () => {
    const workspace = scenario();
    const provenance = computeProvenance(workspace);
    // Provenance reports a confidential Liquid payment it cannot see as value 0 with a marker.
    const deposit = provenance.transactions.get(txid(3))!;
    (provenance.transactions as Map<string, typeof deposit>).set(txid(3), {
      ...deposit,
      externalOutputs: deposit.externalOutputs.map((entry) =>
        entry.recipientIds.includes(PHOENIX)
          ? { ...entry, valueSats: 0, valueUnknown: true as const }
          : entry,
      ),
    });
    const phoenix = blackBoxes(
      workspace,
      buildTradeLedger(workspace, provenance).rows,
      provenance,
    ).find((box) => box.counterpartyId === PHOENIX)!;
    expect(phoenix.movements.map((entry) => [entry.kind, entry.sats, entry.txid])).toEqual([
      ['withdrawal', -5_000_000, txid(4)],
    ]);
    expect(phoenix).toMatchObject({ unknownAmounts: 1, incomplete: true });
    expect(phoenix.issues).toContain('unknown-amounts');
  });

  it('counts a linked peg-in and peg-out through a Liquid box, without changing provenance', () => {
    const workspace = scenario();
    const aqua = boxOf(workspace, AQUA);
    expect(aqua.movements).toMatchObject([
      { kind: 'deposit', sats: 30_000_000, txid: txid(5), bridgeId: uuid(30), provider: 'peg' },
      { kind: 'withdrawal', sats: -29_900_000, txid: txid(6), bridgeId: uuid(30) },
    ]);
    expect(aqua).toMatchObject({ kind: 'liquid', balanceSats: 100_000, status: 'nokyc' });
    // The peg-out still inherits the link exactly, not a pool.
    const provenance = computeProvenance(workspace);
    expect(provenance.bridges.get(txid(6))).toMatchObject({ kind: 'link', bridgeId: uuid(30) });
    const unlinked = computeProvenance(setBridgeVia(workspace, uuid(30), undefined));
    expect(unlinked.outputs).toEqual(provenance.outputs);
    expect(boxOf(setBridgeVia(workspace, uuid(30), undefined), AQUA).movements).toEqual([]);
  });

  it('turns recorded balances into spent and received inside, never below zero', () => {
    let workspace = scenario();
    // 0.2 deposited on day 2, the app showed 0.15 on day 3: 0.05 spent over Lightning.
    workspace = recordBalanceCheck(workspace, PHOENIX, {
      date: '2026-07-04',
      sats: 15_000_000,
      note: 'Phoenix app',
    });
    // After the 0.05 withdrawal on day 5 the derived balance is 0.1; the app showed 0.12.
    workspace = recordBalanceCheck(workspace, PHOENIX, { date: '2026-07-11', sats: 12_000_000 });
    const phoenix = boxOf(workspace, PHOENIX);
    expect(phoenix.checks).toEqual([
      {
        check: { date: '2026-07-04', sats: 15_000_000, note: 'Phoenix app' },
        time: endOf('2026-07-04'),
        derivedSats: 20_000_000,
        spentInsideSats: 5_000_000,
        receivedInsideSats: 0,
        overdrawnAfter: false,
      },
      {
        check: { date: '2026-07-11', sats: 12_000_000 },
        time: endOf('2026-07-11'),
        derivedSats: 10_000_000,
        spentInsideSats: 0,
        receivedInsideSats: 2_000_000,
        overdrawnAfter: false,
      },
    ]);
    // A receipt inside is placed at the start of its stretch, a payment inside at its end.
    expect(phoenix.movements.map((entry) => [entry.kind, entry.sats, entry.time])).toEqual([
      ['deposit', 20_000_000, day(2)],
      ['spent-inside', -5_000_000, endOf('2026-07-04')],
      ['received-inside', 2_000_000, endOf('2026-07-04')],
      ['withdrawal', -5_000_000, day(5)],
    ]);
    expect(phoenix.series.map((point) => point.balanceSats)).toEqual([
      20_000_000, 15_000_000, 17_000_000, 12_000_000,
    ]);
    expect(phoenix).toMatchObject({
      spentInsideSats: 5_000_000,
      receivedInsideSats: 2_000_000,
      netSats: 15_000_000,
      balanceSats: 12_000_000,
      incomplete: false,
    });
    // Removing a balance recomputes from the rest.
    const fewer = boxOf(removeBalanceCheck(workspace, PHOENIX, '2026-07-04'), PHOENIX);
    expect(fewer.checks.map((check) => check.derivedSats)).toEqual([15_000_000]);
  });

  it('flags a recorded balance that later withdrawals exceed', () => {
    // The app showed 0.01 on day 3, yet 0.05 left on day 5 with nothing deposited between.
    const workspace = recordBalanceCheck(scenario(), PHOENIX, {
      date: '2026-07-04',
      sats: 1_000_000,
    });
    const phoenix = boxOf(workspace, PHOENIX);
    expect(phoenix.checks[0]).toMatchObject({ spentInsideSats: 19_000_000, overdrawnAfter: true });
    expect(phoenix).toMatchObject({
      overdrawn: true,
      incomplete: true,
      issues: ['inconsistent-balance'],
      balanceSats: -4_000_000,
    });
  });

  it('marks a withdrawal before any deposit, unless a recorded balance covers it', () => {
    let workspace = scenario();
    workspace = createCounterpartyFromTemplate(
      workspace,
      template('Wallet of Satoshi'),
      SATOSHI,
      COLORS,
    );
    workspace = setCounterpartySelection(
      workspace,
      PHOENIX,
      walletTransactionCounterpartySubject(workspace, HOT, txid(4), 'received')!,
      'none',
    );
    workspace = assignOwnAccountTransaction(workspace, SATOSHI, txid(4), 'received');
    expect(boxOf(workspace, SATOSHI)).toMatchObject({
      kind: 'lightning',
      balanceSats: -5_000_000,
      status: 'unknown',
      incomplete: true,
      issues: ['withdrawal-before-deposit'],
    });
    const covered = recordBalanceCheck(workspace, SATOSHI, { date: '2026-07-06', sats: 0 });
    expect(boxOf(covered, SATOSHI)).toMatchObject({
      receivedInsideSats: 5_000_000,
      balanceSats: 0,
      incomplete: false,
      issues: [],
    });
  });

  it('carries the union of deposit classes, or the venue class for every withdrawal', () => {
    let workspace = scenario();
    // A second deposit with the noKYC change makes Phoenix mixed.
    workspace = assignOwnAccountTransaction(workspace, PHOENIX, txid(5), 'sent');
    expect(boxOf(workspace, PHOENIX).status).toBe('mixed');
    // A KYC venue with no deposits still makes what comes out KYC.
    workspace = createVenueAccount(workspace, {
      id: uuid(50),
      counterpartyId: uuid(45),
      name: 'Kraken account',
      kycClass: 'kyc',
      colors: COLORS,
    });
    workspace = saveTrade(workspace, {
      id: uuid(60),
      kind: 'buy',
      occurredAt: '2026-07-02',
      sats: 1_000_000,
      accountId: uuid(50),
    });
    workspace = saveTrade(workspace, {
      id: uuid(61),
      kind: 'sell',
      occurredAt: '2026-07-03',
      accountId: uuid(50),
    });
    expect(boxOf(workspace, uuid(45))).toMatchObject({
      kind: 'exchange',
      status: 'kyc',
      boughtSats: 1_000_000,
      inSats: 1_000_000,
      unknownAmounts: 1,
      issues: ['unknown-amounts'],
      incomplete: true,
    });
  });

  it('assigns a channel open and a cooperative close to a Lightning box and back', () => {
    let workspace = scenario();
    workspace.chainData.transactions[txid(7)] = tx(
      7,
      [spend(3, 1)],
      [output(0, CHANNEL, 40_000_000), output(1, 3, 39_980_000)],
      9,
    );
    workspace.chainData.transactions[txid(8)] = tx(
      8,
      [outside(8, 40_000_000)],
      [output(0, 4, 39_990_000)],
      12,
    );
    workspace = assignOwnAccountTransaction(workspace, PHOENIX, txid(7), 'sent');
    workspace = assignOwnAccountTransaction(workspace, PHOENIX, txid(8), 'received');
    const phoenix = boxOf(workspace, PHOENIX);
    expect(phoenix.movements.slice(-2).map((entry) => [entry.kind, entry.sats])).toEqual([
      ['deposit', 40_000_000],
      ['withdrawal', -39_990_000],
    ]);
    // The close inherits the pool like any withdrawal from the account.
    expect(computeProvenance(workspace).bridges.get(txid(8))?.counterpartyIds).toEqual([PHOENIX]);
    workspace = unassignOwnAccountTransaction(workspace, PHOENIX, txid(8), 'received');
    expect(boxOf(workspace, PHOENIX).movements.at(-1)).toMatchObject({ txid: txid(7) });
  });
});

describe('black box lanes', () => {
  it('exports lanes with placed events, balances and a summary for the Flow graph', () => {
    const workspace = recordBalanceCheck(scenario(), PHOENIX, {
      date: '2026-07-04',
      sats: 15_000_000,
    });
    const lanes = blackBoxLanes(boxes(workspace), KIND_COLORS);
    expect(lanes.map((lane) => [lane.id, lane.label, lane.kind, lane.colour])).toEqual([
      [`box:${AQUA}`, 'Aqua', 'liquid', '#333333'],
      [`box:${PHOENIX}`, 'Phoenix', 'lightning', '#222222'],
    ]);
    expect(lanes[1].events).toEqual([
      {
        id: `tx:${txid(3)}`,
        time: day(2),
        direction: 'in',
        kind: 'deposit',
        sats: 20_000_000,
        balanceSats: 20_000_000,
        txid: txid(3),
      },
      {
        id: 'check:2026-07-04',
        time: endOf('2026-07-04'),
        direction: 'inside',
        kind: 'spent-inside',
        sats: -5_000_000,
        balanceSats: 15_000_000,
      },
      {
        id: `tx:${txid(4)}`,
        time: day(5),
        direction: 'out',
        kind: 'withdrawal',
        sats: -5_000_000,
        balanceSats: 10_000_000,
        txid: txid(4),
      },
    ]);
    const btc = formatBitcoinAmount;
    expect(lanes[1].summary).toBe(
      `Phoenix, lightning wallet: ${btc(20_000_000)} in, ${btc(5_000_000)} out, ${btc(5_000_000)} spent inside, balance ${btc(10_000_000)}`,
    );
  });
});

const lightning = (
  id: string,
  time: string,
  msat: number,
  extra: Partial<LightningEntry> = {},
): LightningEntry => ({
  id,
  time,
  msat,
  feeMsat: 0,
  kind: msat < 0 ? 'payment' : 'receipt',
  ...extra,
});
const withLedger = (workspace: Workspace, id: string, entries: LightningEntry[]) =>
  importLightningEntries(workspace, id, entries).workspace;
/** Between the day 2 deposit (3 July) and the day 5 withdrawal (6 July). */
const INSIDE = [
  lightning('phoenix:1', '2026-07-04T10:00:00Z', 1_000_000_000, { paymentHash: 'aa'.repeat(32) }),
  lightning('phoenix:2', '2026-07-05T09:00:00Z', -3_000_000_000, { feeMsat: 1_500 }),
];
const LANE_EVENT_FIELDS = [
  'id',
  'time',
  'direction',
  'kind',
  'sats',
  'balanceSats',
  'txid',
  'bridgeId',
];

describe('Lightning ledgers in black boxes', () => {
  it('places ledger entries inside the account, with fees, and keeps the lane shape', () => {
    const workspace = withLedger(scenario(), PHOENIX, INSIDE);
    const phoenix = boxOf(workspace, PHOENIX);
    expect(phoenix.movements.map((entry) => [entry.id, entry.kind, entry.sats])).toEqual([
      [`tx:${txid(3)}`, 'deposit', 20_000_000],
      ['lightning:phoenix:1', 'received-inside', 1_000_000],
      ['lightning:phoenix:2', 'spent-inside', -3_000_002],
      [`tx:${txid(4)}`, 'withdrawal', -5_000_000],
    ]);
    expect(phoenix.movements[2]).toMatchObject({
      feeSats: 2,
      lightningEntryIds: ['phoenix:2'],
      lightningKind: 'payment',
      time: Date.parse('2026-07-05T09:00:00Z'),
    });
    expect(phoenix.series.map((point) => point.balanceSats)).toEqual([
      20_000_000, 21_000_000, 17_999_998, 12_999_998,
    ]);
    expect(phoenix).toMatchObject({
      receivedInsideSats: 1_000_000,
      spentInsideSats: 3_000_002,
      feeSats: 2,
      // In, out and net stay what crossed the chain; the pool rule and its class are unchanged.
      netSats: 15_000_000,
      balanceSats: 12_999_998,
      status: 'kyc',
      issues: [],
    });
    expect(computeProvenance(workspace).outputs).toEqual(computeProvenance(scenario()).outputs);
    const lane = blackBoxLanes(boxes(workspace), KIND_COLORS).find(
      (entry) => entry.counterpartyId === PHOENIX,
    )!;
    expect(lane.events.map((event) => [event.direction, event.balanceSats])).toEqual([
      ['in', 20_000_000],
      ['inside', 21_000_000],
      ['inside', 17_999_998],
      ['out', 12_999_998],
    ]);
    for (const event of lane.events)
      expect(Object.keys(event).every((key) => LANE_EVENT_FIELDS.includes(key))).toBe(true);
  });

  it('adds only what the ledger shows beyond an assigned on-chain movement', () => {
    // The ledger counts the 0.2 BTC channel open, then a 10,000 sat fee on the same transaction.
    const workspace = withLedger(scenario(), PHOENIX, [
      lightning('open', '2026-07-03T12:00:00Z', 20_000_000_000, {
        kind: 'channel-open',
        txid: txid(3),
      }),
      lightning('open-fee', '2026-07-03T12:00:01Z', 0, {
        kind: 'fee',
        feeMsat: 10_000_000,
        txid: txid(3),
      }),
    ]);
    const phoenix = boxOf(workspace, PHOENIX);
    expect(phoenix.movements.map((entry) => [entry.id, entry.kind, entry.sats])).toEqual([
      [`tx:${txid(3)}`, 'deposit', 20_000_000],
      [`lightning-tx:${txid(3)}`, 'spent-inside', -10_000],
      [`tx:${txid(4)}`, 'withdrawal', -5_000_000],
    ]);
    expect(phoenix.movements[1]).toMatchObject({
      feeSats: 10_000,
      lightningEntryIds: ['open', 'open-fee'],
      lightningKind: 'channel-open',
    });
    expect(phoenix).toMatchObject({ depositedSats: 20_000_000, balanceSats: 14_990_000 });
    // Nothing to suggest: the transaction is already assigned in that direction.
    expect(lightningTransactionSuggestions(workspace)).toEqual([]);
  });

  it('books a fee-only entry on an assigned open or close as the fee alone', () => {
    // Core Lightning's income file has only the on-chain fee of an open or close, never the
    // open or close itself; the transactions are assigned by hand.
    const workspace = withLedger(scenario(), PHOENIX, [
      lightning('cln:onchain_fee:open', '2026-07-03T12:00:01Z', 0, {
        kind: 'fee',
        feeMsat: 10_000_000,
        txid: txid(3),
      }),
      lightning('cln:onchain_fee:close', '2026-07-06T12:00:01Z', 0, {
        kind: 'fee',
        feeMsat: 180_000,
        txid: txid(4),
      }),
    ]);
    const phoenix = boxOf(workspace, PHOENIX);
    expect(phoenix.movements.map((entry) => [entry.id, entry.kind, entry.sats])).toEqual([
      [`tx:${txid(3)}`, 'deposit', 20_000_000],
      [`lightning-tx:${txid(3)}`, 'spent-inside', -10_000],
      [`tx:${txid(4)}`, 'withdrawal', -5_000_000],
      [`lightning-tx:${txid(4)}`, 'spent-inside', -180],
    ]);
    expect(phoenix).toMatchObject({
      depositedSats: 20_000_000,
      feeSats: 10_180,
      balanceSats: 14_989_820,
      issues: [],
    });
  });

  it('suggests assigning a named transaction and never applies it by itself', () => {
    let workspace = scenario();
    workspace.chainData.transactions[txid(7)] = tx(
      7,
      [spend(3, 1)],
      [output(0, CHANNEL, 40_000_000), output(1, 3, 39_980_000)],
      9,
    );
    workspace = withLedger(workspace, PHOENIX, [
      lightning('open-2', '2026-07-10T12:00:00Z', 40_000_000_000, {
        kind: 'channel-open',
        txid: txid(7),
      }),
      // Names a transaction no wallet took part in: nothing to assign.
      lightning('swap', '2026-07-11T12:00:00Z', -1_000_000_000, {
        kind: 'swap-out',
        txid: txid(77),
      }),
    ]);
    const before = structuredClone(workspace);
    const suggestions = lightningTransactionSuggestions(workspace);
    expect(suggestions).toEqual([
      {
        counterpartyId: PHOENIX,
        txid: txid(7),
        direction: 'sent',
        entryIds: ['open-2'],
        kind: 'channel-open',
        time: Date.parse('2026-07-10T12:00:00Z'),
      },
    ]);
    const unassigned = boxOf(workspace, PHOENIX);
    // Deriving boxes and suggestions changes nothing: no link, same provenance.
    expect(workspace).toEqual(before);
    expect(unassigned.movements.find((entry) => entry.txid === txid(7))).toBeUndefined();
    expect(unassigned.movements.at(-2)).toMatchObject({
      id: 'lightning:open-2',
      kind: 'received-inside',
      sats: 40_000_000,
    });
    // Accepting it is the existing assignment; the balance stays and the open crosses the chain.
    const { counterpartyId, txid: chosen, direction } = suggestions[0];
    const assigned = assignOwnAccountTransaction(workspace, counterpartyId, chosen, direction);
    const phoenix = boxOf(assigned, PHOENIX);
    expect(phoenix.movements.find((entry) => entry.txid === txid(7))).toMatchObject({
      kind: 'deposit',
      sats: 40_000_000,
    });
    expect(phoenix.movements.some((entry) => entry.id === 'lightning:open-2')).toBe(false);
    expect(phoenix.balanceSats).toBe(unassigned.balanceSats);
    expect(lightningTransactionSuggestions(assigned)).toEqual([]);
  });

  it('suggests a funding transaction once, as sent, when the open also pushed an amount', () => {
    // LND lists a push at opening as a payment on the funding transaction, next to the open.
    let workspace = scenario();
    workspace.chainData.transactions[txid(7)] = tx(
      7,
      [spend(3, 1)],
      [output(0, CHANNEL, 40_000_000), output(1, 3, 39_980_000)],
      9,
    );
    const point = `${txid(7)}:0`;
    workspace = withLedger(workspace, PHOENIX, [
      lightning(`lnd:channel-open:${point}`, '2026-07-10T12:00:00Z', 40_000_000_000, {
        kind: 'channel-open',
        txid: txid(7),
      }),
      lightning(`lnd:push:${point}`, '2026-07-10T12:00:00Z', -1_000_000_000, {
        kind: 'payment',
        txid: txid(7),
      }),
    ]);
    // The wallet's change output is in the funding transaction too, so a received suggestion
    // would pass the wallet check; the channel open decides the direction.
    expect(walletTransactionCounterpartySubject(workspace, HOT, txid(7), 'received')).toBeTruthy();
    const suggestions = lightningTransactionSuggestions(workspace);
    expect(suggestions).toEqual([
      {
        counterpartyId: PHOENIX,
        txid: txid(7),
        direction: 'sent',
        entryIds: [`lnd:channel-open:${point}`, `lnd:push:${point}`],
        kind: 'channel-open',
        time: Date.parse('2026-07-10T12:00:00Z'),
      },
    ]);
    const assigned = assignOwnAccountTransaction(workspace, PHOENIX, txid(7), 'sent');
    expect(lightningTransactionSuggestions(assigned)).toEqual([]);
    const phoenix = boxOf(assigned, PHOENIX);
    expect(phoenix.movements.find((entry) => entry.id === `lightning-tx:${txid(7)}`)).toMatchObject(
      { kind: 'spent-inside', sats: -1_000_000, lightningKind: 'channel-open' },
    );
    // Without a channel or swap entry the sign still decides.
    let alone = scenario();
    alone.chainData.transactions[txid(80)] = tx(
      80,
      [outside(80, 2_000_000)],
      [output(0, 4, 1_990_000)],
      10,
    );
    alone = withLedger(alone, PHOENIX, [
      lightning('payout', '2026-07-11T12:00:00Z', -1_990_000_000, { txid: txid(80) }),
    ]);
    expect(lightningTransactionSuggestions(alone)).toMatchObject([
      { txid: txid(80), direction: 'received', entryIds: ['payout'], kind: 'payment' },
    ]);
  });

  it('adds only the channel output of a funding transaction that also pays someone else', () => {
    let workspace = scenario();
    // Hot funds a 0.01 BTC channel and pays 0.002 BTC to someone else in one transaction.
    workspace.chainData.transactions[txid(8)] = tx(
      8,
      [spend(3, 1)],
      [output(0, 150, 200_000), output(1, CHANNEL, 1_000_000), output(2, 3, 78_780_000)],
      9,
    );
    workspace = withLedger(workspace, PHOENIX, [
      lightning('open', '2026-07-10T12:00:00Z', 1_000_000_000, {
        kind: 'channel-open',
        txid: txid(8),
      }),
    ]);
    const [suggestion] = lightningTransactionSuggestions(workspace);
    expect(suggestion).toMatchObject({ txid: txid(8), outputIds: [`out:${txid(8)}:1`] });
    expect(suggestion.ambiguous).toBeUndefined();
    const assigned = assignOwnAccountTransaction(
      workspace,
      PHOENIX,
      suggestion.txid,
      suggestion.direction,
      suggestion.outputIds,
    );
    const phoenix = boxOf(assigned, PHOENIX);
    expect(phoenix.movements.find((entry) => entry.txid === txid(8))).toMatchObject({
      kind: 'deposit',
      sats: 1_000_000,
    });
    // The other payment stays a payment to someone else.
    const outputs = computeProvenance(assigned).transactions.get(txid(8))!.externalOutputs;
    expect(outputs.find((entry) => entry.outputId === `out:${txid(8)}:0`)!.recipientIds).toEqual(
      [],
    );
    expect(phoenix.balanceSats).toBe(boxOf(workspace, PHOENIX).balanceSats);

    // Without a channel output of the open's capacity the ledger cannot tell which output is
    // the account's: no one-click assignment.
    workspace.lightning!.ledgers[0].entries[0].msat = 900_000_000;
    expect(lightningTransactionSuggestions(workspace)).toMatchObject([
      { txid: txid(8), ambiguous: true },
    ]);
    expect(lightningTransactionSuggestions(workspace)[0].outputIds).toBeUndefined();
  });

  it('offers the second channel of a batch open imported later, keeping the first', () => {
    // One funding transaction opens two LND channels (0.01 and 0.02 BTC) and keeps change.
    let workspace = scenario();
    workspace.chainData.transactions[txid(9)] = tx(
      9,
      [spend(3, 1)],
      [output(0, 3, 76_980_000), output(1, CHANNEL, 1_000_000), output(2, 63, 2_000_000)],
      9,
    );
    const open = (n: number, msat: number) =>
      lightning(`lnd:channel-open:${txid(9)}:${n}`, '2026-07-10T12:00:00Z', msat, {
        kind: 'channel-open',
        txid: txid(9),
      });
    // `listchannels` first: only the channel still open.
    workspace = withLedger(workspace, PHOENIX, [open(1, 1_000_000_000)]);
    const [first] = lightningTransactionSuggestions(workspace);
    expect(first).toMatchObject({ txid: txid(9), outputIds: [`out:${txid(9)}:1`] });
    workspace = assignOwnAccountTransaction(
      workspace,
      PHOENIX,
      first.txid,
      first.direction,
      first.outputIds,
    );
    expect(lightningTransactionSuggestions(workspace)).toEqual([]);
    // `closedchannels` later adds the second channel of the same funding transaction.
    workspace = withLedger(workspace, PHOENIX, [open(2, 2_000_000_000)]);
    const partly = boxOf(workspace, PHOENIX);
    expect(partly.movements.find((entry) => entry.id === `lightning-tx:${txid(9)}`)).toMatchObject({
      kind: 'received-inside',
      sats: 2_000_000,
    });
    const suggestions = lightningTransactionSuggestions(workspace);
    expect(suggestions).toEqual([
      {
        counterpartyId: PHOENIX,
        txid: txid(9),
        direction: 'sent',
        entryIds: [`lnd:channel-open:${txid(9)}:2`],
        kind: 'channel-open',
        time: Date.parse('2026-07-10T12:00:00Z'),
        outputIds: [`out:${txid(9)}:2`],
        additional: true,
      },
    ]);
    const [second] = suggestions;
    const assigned = assignOwnAccountTransaction(
      workspace,
      PHOENIX,
      second.txid,
      second.direction,
      second.outputIds,
    );
    // The first output stays assigned; both now cross the chain into the account.
    const links = assigned.counterparties!.links.filter(
      (link) => link.kind === 'wallet-transaction' && link.transactionId === txid(9),
    );
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      counterpartyId: PHOENIX,
      outputIds: [`out:${txid(9)}:1`, `out:${txid(9)}:2`],
    });
    const phoenix = boxOf(assigned, PHOENIX);
    expect(phoenix.movements.find((entry) => entry.txid === txid(9))).toMatchObject({
      kind: 'deposit',
      sats: 3_000_000,
    });
    expect(phoenix.movements.some((entry) => entry.id === `lightning-tx:${txid(9)}`)).toBe(false);
    expect(phoenix.balanceSats).toBe(partly.balanceSats);
    expect(lightningTransactionSuggestions(assigned)).toEqual([]);
    // A deposit assigned whole stays whole: nothing more to offer.
    const whole = assignOwnAccountTransaction(
      unassignOwnAccountTransaction(workspace, PHOENIX, txid(9), 'sent'),
      PHOENIX,
      txid(9),
      'sent',
    );
    expect(lightningTransactionSuggestions(whole)).toEqual([]);
    expect(assignOwnAccountTransaction(whole, PHOENIX, txid(9), 'sent', second.outputIds)).toEqual(
      whole,
    );

    // Two channels of equal capacity: the channel point tells which output each one is.
    let equal = scenario();
    equal.chainData.transactions[txid(9)] = tx(
      9,
      [spend(3, 1)],
      [output(0, 3, 77_980_000), output(1, CHANNEL, 1_000_000), output(2, 63, 1_000_000)],
      9,
    );
    equal = withLedger(equal, PHOENIX, [open(2, 1_000_000_000)]);
    expect(lightningTransactionSuggestions(equal)).toMatchObject([
      { txid: txid(9), outputIds: [`out:${txid(9)}:2`] },
    ]);
  });

  it('adds only the mining fee for a channel opened from coins already in the account', () => {
    // The 0.2 BTC deposit of day 2 went to the node; the node opens a channel from it.
    let workspace = scenario();
    workspace.chainData.transactions[txid(70)] = tx(
      70,
      [spend(3, 0)],
      [output(0, CHANNEL, 15_000_000), output(1, NODE, 4_990_000)],
      3,
    );
    // A second channel from the first one's change, with an amount pushed at opening.
    workspace.chainData.transactions[txid(71)] = tx(
      71,
      [spend(70, 1)],
      [output(0, CHANNEL, 4_980_000)],
      3,
    );
    workspace = withLedger(workspace, PHOENIX, [
      lightning('open-a', '2026-07-04T12:00:00Z', 15_000_000_000, {
        kind: 'channel-open',
        txid: txid(70),
      }),
      lightning('open-b', '2026-07-04T13:00:00Z', 4_980_000_000, {
        kind: 'channel-open',
        txid: txid(71),
      }),
      lightning('push-b', '2026-07-04T13:00:00Z', -80_000_000, { txid: txid(71) }),
    ]);
    const phoenix = boxOf(workspace, PHOENIX);
    expect(phoenix.movements.map((entry) => [entry.id, entry.kind, entry.sats])).toEqual([
      [`tx:${txid(3)}`, 'deposit', 20_000_000],
      ['lightning:open-a', 'spent-inside', -10_000],
      ['lightning:open-b', 'spent-inside', -10_000],
      ['lightning:push-b', 'spent-inside', -80_000],
      [`tx:${txid(4)}`, 'withdrawal', -5_000_000],
    ]);
    expect(phoenix.movements[1]).toMatchObject({ feeSats: 10_000, lightningKind: 'channel-open' });
    expect(phoenix).toMatchObject({ balanceSats: 14_900_000, issues: [] });
    // The first open's change went into the second channel: no node-wallet change is left.
    expect(phoenix.nodeWalletChangeSats).toBeUndefined();
    // Neither funding transaction is a wallet's, so there is nothing to assign.
    expect(lightningTransactionSuggestions(workspace)).toEqual([]);
  });

  it("names the change a channel open keeps in the account when the node's wallet is not added", () => {
    let workspace = scenario();
    workspace.chainData.transactions[txid(70)] = tx(
      70,
      [spend(3, 0)],
      [output(0, CHANNEL, 15_000_000), output(1, NODE, 4_990_000)],
      3,
    );
    workspace = withLedger(workspace, PHOENIX, [
      lightning('open-a', '2026-07-04T12:00:00Z', 15_000_000_000, {
        kind: 'channel-open',
        txid: txid(70),
      }),
    ]);
    const phoenix = boxOf(workspace, PHOENIX);
    // The change stays in the account (the balance keeps it) and is named for the hint.
    expect(phoenix).toMatchObject({
      balanceSats: 14_990_000,
      nodeWalletChangeSats: 4_990_000,
      issues: [],
    });
    // Change to an address of a workspace wallet is that wallet's, not the node's.
    const tracked = structuredClone(workspace);
    tracked.chainData.transactions[txid(70)].vout[1] = output(1, 6, 4_990_000);
    expect(boxOf(tracked, PHOENIX).nodeWalletChangeSats).toBeUndefined();
  });

  it('checks recorded balances against the ledger instead of inventing movements', () => {
    let workspace = withLedger(scenario(), PHOENIX, INSIDE);
    // The ledger gives 0.17999998 at the end of 5 July; the app was read as 0.17.
    workspace = recordBalanceCheck(workspace, PHOENIX, { date: '2026-07-05', sats: 17_000_000 });
    const phoenix = boxOf(workspace, PHOENIX);
    expect(phoenix.checks[0]).toMatchObject({
      derivedSats: 17_999_998,
      spentInsideSats: 0,
      receivedInsideSats: 0,
      ledgerCovered: true,
      mismatchSats: -999_998,
    });
    expect(phoenix.movements.some((entry) => entry.checkDate)).toBe(false);
    expect(phoenix).toMatchObject({
      balanceSats: 12_999_998,
      issues: ['inconsistent-balance'],
      incomplete: true,
    });
    // A reading that differs only by rounding matches.
    const rounded = boxOf(
      recordBalanceCheck(workspace, PHOENIX, { date: '2026-07-05', sats: 17_999_999 }),
      PHOENIX,
    );
    expect(rounded.checks[0]).not.toHaveProperty('mismatchSats');
    expect(rounded).toMatchObject({ issues: [], incomplete: false });
    // Outside the ledger's period a recorded balance still explains the rest as before.
    const later = boxOf(
      recordBalanceCheck(workspace, PHOENIX, { date: '2026-07-11', sats: 12_000_000 }),
      PHOENIX,
    );
    expect(later.checks[1]).toMatchObject({ spentInsideSats: 999_998 });
    expect(later.checks[1]).not.toHaveProperty('ledgerCovered');
    expect(later.balanceSats).toBe(12_000_000);
  });

  it('leaves boxes without a ledger as they were', () => {
    const plain = scenario();
    const withOther = withLedger(plain, AQUA, INSIDE);
    expect(boxOf(withOther, PHOENIX)).toEqual(boxOf(plain, PHOENIX));
    const checked = recordBalanceCheck(plain, PHOENIX, { date: '2026-07-04', sats: 15_000_000 });
    expect(boxOf(withLedger(checked, AQUA, INSIDE), PHOENIX)).toEqual(boxOf(checked, PHOENIX));
  });

  it('drops the ledger with its account, so the workspace still saves', () => {
    const workspace = withLedger(withLedger(scenario(), PHOENIX, INSIDE), AQUA, INSIDE);
    const removed = removeCounterparty(workspace, PHOENIX);
    expect(removed.lightning?.ledgers.map((ledger) => ledger.counterpartyId)).toEqual([AQUA]);
    expect(validateWorkspace(withoutWallets(removed), false).lightning).toEqual(removed.lightning);
    const both = removeCounterparty(removed, AQUA);
    expect(both).not.toHaveProperty('lightning');
    expect(() => validateWorkspace(withoutWallets(both), false)).not.toThrow();
    // Removing an account without a ledger keeps the others untouched.
    const other = removeCounterparty(workspace, COINBASE);
    expect(other.lightning).toBe(workspace.lightning);
  });
});
